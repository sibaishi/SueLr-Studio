import {
  ArrowsOutSimple,
  CaretLeft,
  CaretRight,
  DotsSixVertical,
  FilmSlate,
  Globe,
  Image,
  Palette,
  Robot,
  SpeakerHigh,
  Square,
  SquaresFour,
  Stack,
} from '@phosphor-icons/react';
import type { CSSProperties, DragEvent } from 'react';
import { useState } from 'react';
import { ImagePreviewModal } from '@/domains/workflow/components/ImagePreviewModal';
import { OPEN_CANVAS_STUDIO_EVENT, type OpenCanvasStudioDetail } from '@/domains/workflow/lib/nodeExtensionActions';
import { type NodeOutputVersion, useWorkflowStore } from '@/domains/workflow/lib/store';
import type { ParamDef } from '@/domains/workflow/lib/types';
import { endIoImageDrag, type IoDraggedMediaKind, startIoImageDrag } from '../../io/ioImageDrag';
import {
  NodeContentFrame,
  NodeContentSurface,
  NodeEmptyState,
  NodeImagePreview,
  NodeMediaPreview,
  NodeTextPreview,
} from '../../WorkflowContentPrimitives';
import '../../node-v2.css';

interface AiContentProps {
  params: ParamDef[];
  nodeId?: string;
  data: Record<string, unknown>;
  outerStyle: CSSProperties;
  onChange: (paramId: string, value: unknown) => void;
}

const EMPTY_VERSIONS: NodeOutputVersion[] = [];

function parseProgressPercent(message: string): number | null {
  const match = message.match(/(\d{1,3})%/);
  return match ? Math.min(100, Number(match[1])) : null;
}

/** 所有 AI 模式共用的执行进度：有百分比时画进度条，否则用不定进度。 */
function NodeRunProgress({ message }: { message: string }) {
  const percent = parseProgressPercent(message);
  return (
    <div className="node-run-progress" role="status" aria-live="polite">
      <span className="node-run-progress__pulse" aria-hidden="true" />
      <span className="node-run-progress__message">{message}</span>
      <span className="node-run-progress__track" aria-hidden="true">
        <span
          className="node-run-progress__bar"
          data-indeterminate={percent === null || undefined}
          style={percent === null ? undefined : { width: `${percent}%` }}
        />
      </span>
    </div>
  );
}

function AiVersionChips({
  nodeId,
  versions,
  activeOutputs,
  onSelect,
}: {
  nodeId?: string;
  versions: NodeOutputVersion[];
  activeOutputs?: Record<string, unknown>;
  onSelect: (nodeId: string, versionId: string) => void;
}) {
  if (!nodeId || versions.length <= 1) return null;
  const activeVersionId =
    versions.find((entry) => entry.outputs === activeOutputs)?.id ?? versions[versions.length - 1]?.id ?? null;

  return (
    <div className="ai-version-chips nodrag nopan" role="group" aria-label="切换生成版本">
      {versions.map((version, index) => {
        const isActive = version.id === activeVersionId;
        return (
          <button
            key={version.id}
            type="button"
            className="ai-version-chip"
            data-active={isActive || undefined}
            aria-pressed={isActive}
            title={`切换到版本 v${index + 1}`}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(nodeId, version.id);
            }}
          >
            v{index + 1}
          </button>
        );
      })}
    </div>
  );
}

export function AiContent({ params: _params, nodeId, data, outerStyle, onChange: _onChange }: AiContentProps) {
  const outputs = useWorkflowStore((s) => (nodeId ? s.nodeOutputs[nodeId] : undefined));
  const versions = useWorkflowStore((s) => (nodeId ? s.nodeOutputHistory[nodeId] : undefined) ?? EMPTY_VERSIONS);
  const selectNodeOutputVersion = useWorkflowStore((s) => s.selectNodeOutputVersion);
  const execStatus = useWorkflowStore((s) => (nodeId ? s.nodeExecStatus[nodeId] : undefined));
  const latestNodeLog = useWorkflowStore((s) => {
    if (!nodeId) return '';
    for (let index = s.executionLogs.length - 1; index >= 0; index -= 1) {
      const log = s.executionLogs[index];
      if (log.nodeId === nodeId && log.level === 'info') return log.message;
    }
    return '';
  });
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [imageViewMode, setImageViewMode] = useState<'single' | 'grid'>('single');
  const [fullscreenText, setFullscreenText] = useState<string | null>(null);
  const [fullscreenVideo, setFullscreenVideo] = useState<string | null>(null);
  const [draggingOutputKey, setDraggingOutputKey] = useState<string | null>(null);

  const startOutputDrag = (event: DragEvent<HTMLElement>, key: string, src: string, kind: IoDraggedMediaKind) => {
    if (!nodeId || !src) return;
    event.stopPropagation();
    startIoImageDrag(event.dataTransfer, {
      documentId: useWorkflowStore.getState().activeDocumentId,
      nodeId,
      type: 'upstream',
      src,
      kind,
    });
    setDraggingOutputKey(key);
  };

  const resetOutputDrag = () => {
    endIoImageDrag();
    setDraggingOutputKey(null);
  };

  const mode = (data.mode as string) || 'chat';
  const isRunning = execStatus === 'running';
  const progress = (fallback: string) => <NodeRunProgress message={latestNodeLog || fallback} />;
  const versionChips = (
    <AiVersionChips nodeId={nodeId} versions={versions} activeOutputs={outputs} onSelect={selectNodeOutputVersion} />
  );

  if (mode === 'image' || mode === 'midjourney') {
    const outputImages: string[] = [];
    if (outputs) {
      const v = (outputs as Record<string, unknown>).result || outputs.images;
      if (Array.isArray(v)) outputImages.push(...v.filter((x): x is string => typeof x === 'string'));
      else if (typeof v === 'string') outputImages.push(v);
    }
    const hasImage = outputImages.length > 0;
    const hasMultipleImages = outputImages.length > 1;
    const outputMeta =
      outputs?.meta && typeof outputs.meta === 'object' && !Array.isArray(outputs.meta)
        ? (outputs.meta as Record<string, unknown>)
        : undefined;
    const layerLabels = Array.isArray(outputMeta?.layerLabels)
      ? outputMeta.layerLabels.map((item) => String(item ?? '').trim()).filter(Boolean)
      : [];
    const isDecomposedLayers =
      outputMeta?.imageTaskMode === 'decompose' || data.imageTaskMode === 'decompose' || layerLabels.length >= 2;
    const safeImageIndex = hasImage ? Math.min(activeImageIndex, outputImages.length - 1) : 0;
    const EmptyIcon = mode === 'midjourney' ? Palette : Image;
    const activePreviewSrc = previewIndex !== null ? outputImages[previewIndex] : null;
    return (
      <NodeContentSurface className="ai-content-surface" style={{ ...outerStyle, overflow: 'hidden' }}>
        <NodeContentFrame>
          {hasImage ? (
            hasMultipleImages && imageViewMode === 'grid' ? (
              <div className="ai-image-grid nodrag nopan nowheel" role="list" aria-label="多图结果网格">
                {outputImages.map((src, index) => (
                  <button
                    key={`${src}-${index}`}
                    type="button"
                    draggable={Boolean(nodeId)}
                    data-dragging={draggingOutputKey === `img-${index}` || undefined}
                    className="ai-image-grid__item workflow-ai-output-item"
                    data-active={index === safeImageIndex || undefined}
                    title={`点击全屏查看第 ${index + 1} 张图片，或拖动到画布/IO 节点`}
                    aria-label={`全屏查看第 ${index + 1} 张生成图片`}
                    onDragStart={(event) => startOutputDrag(event, `img-${index}`, src, 'image')}
                    onDragEnd={resetOutputDrag}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActiveImageIndex(index);
                      setPreviewIndex(index);
                    }}
                  >
                    <img src={src} alt={`生成图片 ${index + 1}`} draggable={false} />
                    <span className="ai-image-grid__index">{index + 1}</span>
                  </button>
                ))}
              </div>
            ) : (
              // biome-ignore lint/a11y/noStaticElementInteractions: Draggable wrapper enables dragging generated images onto canvas or IO nodes.
              <div
                className="workflow-ai-output-item workflow-ai-output-item--fill nodrag nopan"
                draggable={Boolean(nodeId)}
                data-dragging={draggingOutputKey === `img-${safeImageIndex}` || undefined}
                onDragStart={(event) =>
                  startOutputDrag(event, `img-${safeImageIndex}`, outputImages[safeImageIndex], 'image')
                }
                onDragEnd={resetOutputDrag}
              >
                <NodeImagePreview
                  src={outputImages[safeImageIndex]}
                  alt={hasMultipleImages ? `生成图片 ${safeImageIndex + 1}` : '生成图片'}
                  onPreview={() => setPreviewIndex(safeImageIndex)}
                />
                {nodeId && (
                  <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或 IO 节点">
                    <DotsSixVertical size={11} weight="bold" />
                  </span>
                )}
              </div>
            )
          ) : isRunning ? (
            progress('正在生成图片...')
          ) : (
            <NodeEmptyState icon={<EmptyIcon size={32} weight="light" />}>待生成</NodeEmptyState>
          )}
        </NodeContentFrame>
        {versionChips}
        {hasMultipleImages && (
          <div className="ai-gallery-pill nodrag nopan" role="group" aria-label="切换多图结果">
            <button
              type="button"
              className="ai-gallery-pill__btn"
              title="上一张"
              aria-label="上一张图片"
              onClick={(event) => {
                event.stopPropagation();
                setImageViewMode('single');
                setActiveImageIndex((safeImageIndex - 1 + outputImages.length) % outputImages.length);
              }}
            >
              <CaretLeft size={12} weight="bold" />
            </button>
            <span className="ai-gallery-pill__count">
              {safeImageIndex + 1} / {outputImages.length}
            </span>
            <button
              type="button"
              className="ai-gallery-pill__btn"
              title="下一张"
              aria-label="下一张图片"
              onClick={(event) => {
                event.stopPropagation();
                setImageViewMode('single');
                setActiveImageIndex((safeImageIndex + 1) % outputImages.length);
              }}
            >
              <CaretRight size={12} weight="bold" />
            </button>
            <span className="ai-gallery-pill__divider" aria-hidden="true" />
            <button
              type="button"
              className="ai-gallery-pill__btn"
              data-active={imageViewMode === 'grid' || undefined}
              aria-pressed={imageViewMode === 'grid'}
              title={imageViewMode === 'grid' ? '切换为单图视图' : '切换为 2×2 网格视图'}
              aria-label={imageViewMode === 'grid' ? '切换为单图视图' : '切换为 2×2 网格视图'}
              onClick={(event) => {
                event.stopPropagation();
                setImageViewMode((current) => (current === 'grid' ? 'single' : 'grid'));
              }}
            >
              {imageViewMode === 'grid' ? <Square size={12} weight="bold" /> : <SquaresFour size={13} weight="bold" />}
            </button>
            {nodeId && (
              <>
                <span className="ai-gallery-pill__divider" aria-hidden="true" />
                <button
                  type="button"
                  className="ai-gallery-pill__btn"
                  data-active={isDecomposedLayers || undefined}
                  title="分层进画板"
                  aria-label="分层进画板"
                  onClick={(event) => {
                    event.stopPropagation();
                    const detail: OpenCanvasStudioDetail = {
                      nodeId,
                      initialStudioTab: 'draw',
                      initialLayers: outputImages.map((src, index) => ({
                        src,
                        name: layerLabels[index] || `图层 ${index + 1}`,
                      })),
                      nodeLabel: String(data.label || '').trim() || '分层画板',
                    };
                    window.dispatchEvent(new CustomEvent<OpenCanvasStudioDetail>(OPEN_CANVAS_STUDIO_EVENT, { detail }));
                  }}
                >
                  <Stack size={12} weight="bold" />
                </button>
              </>
            )}
          </div>
        )}
        {activePreviewSrc && previewIndex !== null && (
          <ImagePreviewModal
            src={activePreviewSrc}
            workflowNodeId={nodeId}
            images={outputImages.map((image, index) => ({ src: image, name: layerLabels[index] }))}
            initialIndex={previewIndex}
            onClose={() => setPreviewIndex(null)}
          />
        )}
      </NodeContentSurface>
    );
  }

  if (mode === 'audio') {
    const audioUrl = typeof outputs?.result === 'string' ? outputs.result : '';
    return (
      <NodeContentSurface className="ai-content-surface" style={outerStyle}>
        <NodeContentFrame>
          {audioUrl ? (
            // biome-ignore lint/a11y/noStaticElementInteractions: Draggable wrapper enables dragging generated audio onto canvas or IO nodes.
            <div
              className="workflow-ai-output-item workflow-ai-output-item--media nodrag nopan"
              draggable={Boolean(nodeId)}
              data-dragging={draggingOutputKey === 'audio' || undefined}
              onDragStart={(event) => startOutputDrag(event, 'audio', audioUrl, 'audio')}
              onDragEnd={resetOutputDrag}
            >
              <NodeMediaPreview kind="audio" src={audioUrl} />
              {nodeId && (
                <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或 IO 节点">
                  <DotsSixVertical size={11} weight="bold" />
                </span>
              )}
            </div>
          ) : isRunning ? (
            progress('正在合成语音...')
          ) : (
            <NodeEmptyState icon={<SpeakerHigh size={32} />}>待合成</NodeEmptyState>
          )}
        </NodeContentFrame>
        {versionChips}
      </NodeContentSurface>
    );
  }

  if (mode === 'video') {
    const videoUrl =
      typeof (outputs as Record<string, unknown>)?.result === 'string'
        ? ((outputs as Record<string, unknown>).result as string)
        : typeof outputs?.video === 'string'
          ? outputs.video
          : null;
    return (
      <NodeContentSurface className="ai-content-surface" style={{ ...outerStyle, overflow: 'hidden' }}>
        <NodeContentFrame>
          {videoUrl ? (
            // biome-ignore lint/a11y/noStaticElementInteractions: Draggable wrapper enables dragging generated video onto canvas or IO nodes.
            <div
              className="workflow-ai-output-item workflow-ai-output-item--fill nodrag nopan"
              draggable={Boolean(nodeId)}
              data-dragging={draggingOutputKey === 'video' || undefined}
              onDragStart={(event) => startOutputDrag(event, 'video', videoUrl, 'video')}
              onDragEnd={resetOutputDrag}
            >
              <NodeMediaPreview kind="video" src={videoUrl} fill />
              {nodeId && (
                <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或 IO 节点">
                  <DotsSixVertical size={11} weight="bold" />
                </span>
              )}
              <button
                type="button"
                className="workflow-io-item-expand nodrag nopan"
                aria-label="全屏播放视频"
                title="全屏播放视频"
                onClick={(event) => {
                  event.stopPropagation();
                  setFullscreenVideo(videoUrl);
                }}
              >
                <ArrowsOutSimple size={12} weight="bold" aria-hidden="true" />
              </button>
              {isRunning && (
                <div className="ai-video-running-overlay">{progress('正在重新生成视频，等待供应商返回进度...')}</div>
              )}
            </div>
          ) : isRunning ? (
            progress('正在生成视频，等待供应商返回进度...')
          ) : (
            <NodeEmptyState icon={<FilmSlate size={32} weight="light" />}>待生成</NodeEmptyState>
          )}
        </NodeContentFrame>
        {versionChips}
        {fullscreenVideo && (
          <ImagePreviewModal
            src=""
            videoSrc={fullscreenVideo}
            title="视频预览"
            onClose={() => setFullscreenVideo(null)}
          />
        )}
      </NodeContentSurface>
    );
  }

  // chat (default)
  const response =
    typeof (outputs as Record<string, unknown>)?.result === 'string'
      ? ((outputs as Record<string, unknown>).result as string)
      : typeof outputs?.response === 'string'
        ? outputs.response
        : null;
  const rawSources = (outputs?.meta as Record<string, unknown> | undefined)?.webSearchSources;
  const webSearchSources = Array.isArray(rawSources)
    ? rawSources
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const record = item as Record<string, unknown>;
          const url = typeof record.url === 'string' ? record.url.trim() : '';
          if (!/^https?:\/\//i.test(url)) return null;
          let host = '';
          try {
            host = new URL(url).hostname.replace(/^www\./, '');
          } catch {
            return null;
          }
          const title = typeof record.title === 'string' && record.title.trim() ? record.title.trim() : host;
          return { title, url, host };
        })
        .filter((item): item is { title: string; url: string; host: string } => Boolean(item))
    : [];
  const fullscreenWithSources =
    response && webSearchSources.length > 0
      ? `${response}\n\n---\n**联网引用来源**\n${webSearchSources.map((s, idx) => `${idx + 1}. [${s.title}](${s.url})`).join('\n')}`
      : response;
  return (
    <NodeContentSurface className="ai-content-surface" style={{ ...outerStyle, overflow: 'hidden' }}>
      <NodeContentFrame layout="text">
        {response ? (
          // biome-ignore lint/a11y/noStaticElementInteractions: Draggable wrapper enables dragging generated text onto canvas or IO nodes.
          <div
            className="workflow-ai-output-item workflow-ai-output-item--fill nodrag nopan"
            draggable={Boolean(nodeId)}
            data-dragging={draggingOutputKey === 'text' || undefined}
            onDragStart={(event) => startOutputDrag(event, 'text', response, 'text')}
            onDragEnd={resetOutputDrag}
          >
            <NodeTextPreview
              title="双击或按 Enter 全屏查看，也可拖动到画布/IO 节点"
              onPreview={() => setFullscreenText(fullscreenWithSources)}
            >
              {response}
            </NodeTextPreview>
            {webSearchSources.length > 0 && (
              <nav className="ai-web-sources nodrag nowheel" aria-label="联网引用来源">
                <span className="ai-web-sources__label">
                  <Globe size={11} weight="bold" aria-hidden="true" />
                  <span>来源 {webSearchSources.length}</span>
                </span>
                {webSearchSources.slice(0, 5).map((source, idx) => (
                  <a
                    key={`${source.url}-${idx}`}
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ai-web-sources__chip"
                    title={`${source.title}\n${source.url}`}
                    onClick={(event) => event.stopPropagation()}
                  >
                    {source.host}
                  </a>
                ))}
              </nav>
            )}
            {nodeId && (
              <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或 IO 节点">
                <DotsSixVertical size={11} weight="bold" />
              </span>
            )}
          </div>
        ) : isRunning ? (
          progress('正在生成回复...')
        ) : (
          <NodeEmptyState icon={<Robot size={32} weight="light" />}>待生成</NodeEmptyState>
        )}
      </NodeContentFrame>
      {versionChips}
      {fullscreenText && (
        <ImagePreviewModal
          src=""
          textContent={fullscreenText}
          title="AI 回复"
          onClose={() => setFullscreenText(null)}
        />
      )}
    </NodeContentSurface>
  );
}
