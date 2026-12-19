import { CaretLeft, CaretRight, File, FileText, ImageBroken, MusicNote, VideoCamera } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { toSafeHref } from '@/shared/runtime';
import { IconButton } from '@/ui/CanvasPrimitives';
import { DialogCloseButton, DialogHeader } from '@/ui/DialogPrimitives';
import { MediaPlayer } from '@/ui/MediaPlayer';
import { ModalSurface } from '@/ui/ModalSurface';
import { VideoThumbnail } from '@/ui/VideoThumbnail';
import type { LibraryAsset } from '../lib/api/assets';
import { assetTypeLabels, fileSize, maxTextAssetSize } from './assetLibraryFields';

export function TextAssetPreview({ url, size }: { url: string; size: number }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const tooLarge = size > maxTextAssetSize;

  useEffect(() => {
    if (tooLarge) return;
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error('资产文件无法读取');
        const text = await response.text();
        if (!controller.signal.aborted) setContent(text);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }

    void load();
    return () => controller.abort();
  }, [url, tooLarge]);

  if (tooLarge) return <span>文件超过 2 MB，请下载查看</span>;
  if (error) return <span role="alert">无法读取文件，请重新选择资产后重试</span>;
  if (content === null) return <span role="status">正在读取文本…</span>;
  if (content === '') return <span>文件为空</span>;

  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: The scrollable preview needs keyboard focus.
    <pre className="asset-library__preview-text" aria-label="文本预览" role="region" tabIndex={0}>
      {content}
    </pre>
  );
}

export function AssetImage({ asset, thumbnail = false }: { asset: LibraryAsset; thumbnail?: boolean }) {
  const [src, setSrc] = useState((thumbnail && asset.thumbnailUrl) || asset.url);
  if (!src)
    return (
      <span className="asset-library__broken" title="图片加载失败">
        <ImageBroken size={23} /> <span>加载失败</span>
      </span>
    );
  return (
    <img
      loading={thumbnail ? 'lazy' : 'eager'}
      draggable={false}
      src={src}
      alt={asset.name}
      onError={() => setSrc(src !== asset.url ? asset.url : '')}
    />
  );
}

export function AssetThumbnail({ asset }: { asset: LibraryAsset }) {
  const Icon = { video: VideoCamera, audio: MusicNote, text: FileText, data: FileText, file: File, image: ImageBroken }[
    asset.type
  ];
  return (
    <div className="asset-library__thumbnail">
      {asset.type === 'image' ? (
        <AssetImage asset={asset} thumbnail />
      ) : asset.type === 'video' ? (
        <VideoThumbnail
          src={asset.url}
          fallback={
            <span className="asset-library__kind">
              <Icon size={30} weight="duotone" />
              <span>{assetTypeLabels[asset.type]}</span>
            </span>
          }
        />
      ) : (
        <span className="asset-library__kind">
          <Icon size={30} weight="duotone" />
          <span>{assetTypeLabels[asset.type]}</span>
        </span>
      )}
    </div>
  );
}

export function AssetMedia({ asset }: { asset: LibraryAsset }) {
  if (asset.type === 'video' || asset.type === 'audio') return <MediaPlayer kind={asset.type} src={asset.url} />;
  if (asset.type === 'text' || asset.type === 'data') return <TextAssetPreview url={asset.url} size={asset.size} />;
  if (asset.type === 'image') return <AssetImage asset={asset} />;
  return <span>此文件暂不支持预览，请下载查看</span>;
}

export type QuickLook = { items: LibraryAsset[]; index: number };

export function AssetQuickLook({
  preview,
  onClose,
  theme,
}: {
  preview: QuickLook;
  onClose: () => void;
  theme?: string;
}) {
  const [index, setIndex] = useState(preview.index);
  const asset = preview.items[index];
  const last = preview.items.length - 1;
  function move(step: number) {
    setIndex((current) => Math.max(0, Math.min(last, current + step)));
  }
  return (
    <ModalSurface
      ariaLabel="快速查看"
      size="workspace"
      isolateKeyboard
      onClose={onClose}
      backdropLabel="退出快速查看"
      rootClassName="asset-quick-look"
      panelClassName="asset-quick-look__panel"
      rootProps={{
        'data-workflow-modal-overlay': '',
        ...(theme ? { 'data-theme': theme } : {}),
        onKeyDown: (event) => {
          if (event.nativeEvent.isComposing || event.defaultPrevented || event.target instanceof HTMLMediaElement)
            return;
          if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
            if (asset.type === 'video' || asset.type === 'audio') {
              const media = event.currentTarget.querySelector<HTMLMediaElement>('video, audio');
              if (media) {
                event.preventDefault();
                if (!event.repeat) {
                  if (media.paused) void media.play();
                  else media.pause();
                }
                return;
              }
            }
            event.preventDefault();
            if (!event.repeat) onClose();
          } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            move(event.key === 'ArrowRight' ? 1 : -1);
          }
        },
      }}
    >
      <DialogHeader
        title={<span title={asset.name}>{asset.name}</span>}
        actions={
          <>
            <IconButton compact label="上一项" icon={<CaretLeft />} disabled={!index} onClick={() => move(-1)} />
            <span aria-live="polite">
              {index + 1} / {last + 1}
            </span>
            <IconButton
              compact
              label="下一项"
              icon={<CaretRight />}
              disabled={index === last}
              onClick={() => move(1)}
            />
            <DialogCloseButton label="关闭快速查看" onClick={onClose} />
          </>
        }
      />
      <div className="asset-quick-look__stage">
        <AssetMedia key={asset.id} asset={asset} />
      </div>
      <footer>
        {assetTypeLabels[asset.type]} · {fileSize(asset.size)}
        {toSafeHref(asset.url) && (
          <a href={toSafeHref(asset.url)} download={asset.originalName}>
            下载原文件
          </a>
        )}
      </footer>
    </ModalSurface>
  );
}
