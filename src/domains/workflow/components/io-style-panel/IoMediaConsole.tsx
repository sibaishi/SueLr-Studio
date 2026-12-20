import {
  CaretDown,
  FilmStrip,
  Image,
  PaintBrush,
  Paperclip,
  PencilSimple,
  Trash,
  Waveform,
} from '@phosphor-icons/react';
import { addIoFiles } from '@/domains/workflow/lib/addIoFiles';
import { OPEN_CANVAS_STUDIO_EVENT, type OpenCanvasStudioDetail } from '@/domains/workflow/lib/nodeExtensionActions';
import { NODE_MODALITY_VISUALS } from '@/domains/workflow/lib/nodeModality';
import FileSourceButton from '../FileSourceButton';

export function IoMediaConsole({
  nodeId,
  nodeLabel,
  kind,
  itemCount,
  primaryImageSrc,
  onPickLocal,
  onOpenSketch,
  onClearAll,
}: {
  nodeId: string;
  nodeLabel: string;
  kind: 'image' | 'video' | 'audio';
  itemCount: number;
  primaryImageSrc?: string;
  onPickLocal: () => void;
  onOpenSketch?: () => void;
  onClearAll: () => void;
}) {
  const visual = NODE_MODALITY_VISUALS[kind];
  const KindIcon = kind === 'image' ? Image : kind === 'video' ? FilmStrip : Waveform;
  const unit = kind === 'image' ? '张' : kind === 'video' ? '段' : '条';
  const addLabel = kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频';

  return (
    <div
      className="io-media-console__bar nodrag"
      data-kind={kind}
      aria-label={`${visual.ioLabel}节点工具`}
      role="group"
    >
      <span className="io-media-console__kind-tag" style={{ color: visual.color }}>
        <KindIcon size={14} aria-hidden="true" />
        <span>
          {visual.ioLabel}
          {itemCount > 0 ? ` · ${itemCount} ${unit}` : ''}
        </span>
      </span>

      <span className="io-media-console__sep" aria-hidden="true" />

      <FileSourceButton
        className="ui-menu-trigger io-header-action-btn nodrag"
        label={`添加${addLabel}`}
        onLocal={onPickLocal}
        assetLimit={kind === 'image' ? 48 : 12}
        onAssets={(assets) => addIoFiles(nodeId, assets)}
      >
        <span className="ui-menu-trigger-icon" aria-hidden="true">
          <Paperclip size={14} />
        </span>
        <span className="ui-menu-trigger-caption">
          <strong>{addLabel}</strong>
        </span>
        <CaretDown size={11} className="ui-menu-trigger-chevron" aria-hidden="true" />
      </FileSourceButton>

      {kind === 'image' && onOpenSketch && (
        <button
          type="button"
          className="ui-menu-trigger io-header-action-btn nodrag"
          title="绘制手绘草图并加入图片节点"
          onClick={onOpenSketch}
        >
          <span className="ui-menu-trigger-icon" aria-hidden="true">
            <PencilSimple size={14} />
          </span>
          <span className="ui-menu-trigger-caption">
            <strong>草图</strong>
          </span>
        </button>
      )}

      {kind === 'image' && primaryImageSrc && (
        <button
          type="button"
          className="ui-menu-trigger io-header-action-btn nodrag"
          title="在图像工作室打开进行调色、重绘或扩图"
          onClick={() => {
            const detail: OpenCanvasStudioDetail = {
              nodeId,
              src: primaryImageSrc,
              initialStudioTab: 'color',
              nodeLabel: nodeLabel || '图像工作室',
            };
            window.dispatchEvent(new CustomEvent<OpenCanvasStudioDetail>(OPEN_CANVAS_STUDIO_EVENT, { detail }));
          }}
        >
          <span className="ui-menu-trigger-icon" aria-hidden="true">
            <PaintBrush size={14} />
          </span>
          <span className="ui-menu-trigger-caption">
            <strong>画板</strong>
          </span>
        </button>
      )}

      <span className="ai-parameter-toolbar__spacer" aria-hidden="true" />

      {itemCount > 0 && (
        <button
          type="button"
          className="ui-menu-trigger io-header-action-btn nodrag"
          title={`清空全部${addLabel}并回到空白输入态`}
          onClick={onClearAll}
        >
          <span className="ui-menu-trigger-icon" aria-hidden="true">
            <Trash size={14} />
          </span>
          <span className="ui-menu-trigger-caption">
            <strong>清空</strong>
          </span>
        </button>
      )}
    </div>
  );
}
