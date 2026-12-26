import {
  ArrowsOutSimple,
  CaretLeft,
  CaretRight,
  ChatCircleText,
  Check,
  DotsSixVertical,
  Export,
  FilmSlate,
  Globe,
  Image,
  ImageBroken,
  PaintBrush,
  Palette,
  Robot,
  Sparkle,
  SpeakerHigh,
  Square,
  SquaresFour,
  Stack,
  Trash,
  Waveform,
  X,
} from '@phosphor-icons/react';
import type { CSSProperties, DragEvent } from 'react';
import { useState } from 'react';
import { ImagePreviewModal } from '@/domains/workflow/components/ImagePreviewModal';
import {
  deriveLinkedIoNode,
  OPEN_CANVAS_STUDIO_EVENT,
  type OpenCanvasStudioDetail,
} from '@/domains/workflow/lib/nodeExtensionActions';
import {
  normalizeSelectedOutputIndices,
  resolveAiRuntimeMode,
  selectOutputSubset,
} from '@/domains/workflow/lib/nodeModality';
import { type NodeOutputVersion, useWorkflowStore } from '@/domains/workflow/lib/store';
import {
  findMatchingOutputVersion,
  MAX_NODE_OUTPUT_HISTORY,
} from '@/domains/workflow/lib/store/nodeHistoryPersistence';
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

const STUDIO_TASK_LABELS: Record<string, string> = {
  inpaint: '局部重绘',
  erase: '智能消除',
  outpaint: '自由扩图',
};

function AiVersionChips({
  nodeId,
  versions,
  activeOutputs,
  onSelect,
  onRemove,
  onClearHistory,
}: {
  nodeId?: string;
  versions: NodeOutputVersion[];
  activeOutputs?: Record<string, unknown>;
  onSelect: (nodeId: string, versionId: string) => void;
  onRemove: (nodeId: string, versionId: string) => void;
  onClearHistory: (nodeId: string) => void;
}) {
  if (!nodeId || versions.length <= 1) return null;
  const activeVersion = findMatchingOutputVersion(versions, activeOutputs) ?? versions[versions.length - 1] ?? null;
  const activeVersionId = activeVersion?.id ?? null;

  return (
    <div
      className="ai-version-chips nodrag nopan"
      role="group"
      aria-label="切换生成版本"
      data-testid="ai-version-chips"
    >
      {versions.map((version, index) => {
        const isActive = version.id === activeVersionId;
        const versionLabel = `v${version.versionNumber ?? index + 1}`;
        return (
          <button
            key={version.id}
            type="button"
            className="ai-version-chip"
            data-testid="ai-version-chip"
            data-active={isActive || undefined}
            aria-pressed={isActive}
            title={`切换到版本 ${versionLabel}（最多保留最近 ${MAX_NODE_OUTPUT_HISTORY} 个版本）`}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(nodeId, version.id);
            }}
          >
            {versionLabel}
          </button>
        );
      })}
      <span className="ai-version-chips__divider" aria-hidden="true" />
      {activeVersionId && (
        <button
          type="button"
          className="ai-version-action"
          data-testid="ai-version-delete-current"
          title="删除当前版本"
          aria-label="删除当前版本"
          onClick={(event) => {
            event.stopPropagation();
            onRemove(nodeId, activeVersionId);
          }}
        >
          <X size={11} weight="bold" aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className="ai-version-action ai-version-action--danger"
        data-testid="ai-version-clear-history"
        title="清除其他历史版本（仅保留当前）"
        aria-label="清除历史版本"
        onClick={(event) => {
          event.stopPropagation();
          onClearHistory(nodeId);
        }}
      >
        <Trash size={11} weight="bold" aria-hidden="true" />
      </button>
    </div>
  );
}

export function AiContent({ params: _params, nodeId, data, outerStyle, onChange: _onChange }: AiContentProps) {
  const outputs = useWorkflowStore((s) => (nodeId ? s.nodeOutputs[nodeId] : undefined));
  const versions = useWorkflowStore((s) => (nodeId ? s.nodeOutputHistory[nodeId] : undefined) ?? EMPTY_VERSIONS);
  const selectNodeOutputVersion = useWorkflowStore((s) => s.selectNodeOutputVersion);
  const removeNodeOutputVersion = useWorkflowStore((s) => s.removeNodeOutputVersion);
  const clearNodeOutputHistory = useWorkflowStore((s) => s.clearNodeOutputHistory);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [activeVideoIndex, setActiveVideoIndex] = useState(0);
  const [imageViewMode, setImageViewMode] = useState<'single' | 'grid'>('single');
  const [fullscreenText, setFullscreenText] = useState<string | null>(null);
  const [fullscreenVideo, setFullscreenVideo] = useState<string | null>(null);
  const [draggingOutputKey, setDraggingOutputKey] = useState<string | null>(null);
  const [brokenMediaSrc, setBrokenMediaSrc] = useState<string | null>(null);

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

  const mode = resolveAiRuntimeMode(data);
  const activeVersion = findMatchingOutputVersion(versions, outputs) ?? versions[versions.length - 1] ?? null;
  const handleRemoveBrokenVersion = () => {
    if (!nodeId) return;
    setBrokenMediaSrc(null);
    if (activeVersion) {
      removeNodeOutputVersion(nodeId, activeVersion.id);
    } else {
      clearNodeOutputHistory(nodeId);
    }
  };
  const versionChips = (
    <AiVersionChips
      nodeId={nodeId}
      versions={versions}
      activeOutputs={outputs}
      onSelect={(targetId, versionId) => {
        setBrokenMediaSrc(null);
        selectNodeOutputVersion(targetId, versionId);
      }}
      onRemove={(targetId, versionId) => {
        setBrokenMediaSrc(null);
        removeNodeOutputVersion(targetId, versionId);
      }}
      onClearHistory={(targetId) => {
        setBrokenMediaSrc(null);
        clearNodeOutputHistory(targetId, { keepActive: true });
      }}
    />
  );

  // Untyped blank AI node state
  if (!mode) {
    return (
      <NodeContentSurface className="ai-content-surface ai-content-surface--untyped" style={outerStyle}>
        <NodeContentFrame layout="empty">
          <div className="node-v2-untyped-guide">
            <div className="node-v2-untyped-icons" aria-hidden="true">
              <span data-kind="text">
                <ChatCircleText size={15} />
              </span>
              <span data-kind="image">
                <Sparkle size={15} weight="fill" />
              </span>
              <span data-kind="video">
                <FilmSlate size={15} />
              </span>
              <span data-kind="audio">
                <SpeakerHigh size={15} />
              </span>
            </div>
            <p className="node-v2-untyped-title">选择 AI 能力模式</p>
            <p className="node-v2-untyped-hint">选中节点后在下方控制台点选类型</p>
          </div>
        </NodeContentFrame>
      </NodeContentSurface>
    );
  }

  if (mode === 'image' || mode === 'midjourney') {
    const outputImages: string[] = [];
    if (outputs) {
      const v = (outputs as Record<string, unknown>).result || outputs.images;
      if (Array.isArray(v)) outputImages.push(...v.filter((x): x is string => typeof x === 'string'));
      else if (typeof v === 'string') outputImages.push(v);
    }
    const hasImage = outputImages.length > 0;
    const hasMultipleImages = outputImages.length > 1;
    const selectedSubset = normalizeSelectedOutputIndices(data.selectedOutputIndices, outputImages.length);
    const selectedSet = selectedSubset ? new Set(selectedSubset) : null;
    const isSubsetActive = Boolean(selectedSet);

    const toggleOutputIndex = (index: number) => {
      if (!nodeId || outputImages.length <= 1) return;
      if (!selectedSet) {
        updateNodeData(nodeId, { selectedOutputIndices: [index] });
        return;
      }
      const next = new Set(selectedSet);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      const sorted = Array.from(next).sort((a, b) => a - b);
      updateNodeData(nodeId, {
        selectedOutputIndices: sorted.length === 0 || sorted.length >= outputImages.length ? undefined : sorted,
      });
    };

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
    const imageTaskMode = typeof data.imageTaskMode === 'string' ? data.imageTaskMode : 'generate';
    const hasMask = typeof data.mask === 'string' && data.mask.trim().length > 0;
    const studioTaskLabel = STUDIO_TASK_LABELS[imageTaskMode];
    const showStudioBadge = Boolean(studioTaskLabel || hasMask);

    return (
      <NodeContentSurface className="ai-content-surface" style={{ ...outerStyle, overflow: 'hidden' }}>
        <NodeContentFrame>
          {hasImage ? (
            hasMultipleImages && imageViewMode === 'grid' ? (
              <div
                className="ai-image-grid nodrag nopan nowheel"
                data-subset-active={isSubsetActive || undefined}
                role="list"
                aria-label="多图结果网格"
              >
                {outputImages.map((src, index) => {
                  const isOutputSelected = !selectedSet || selectedSet.has(index);
                  return (
                    <div
                      key={`${src}-${index}`}
                      className="ai-image-grid__cell"
                      data-output-selected={isOutputSelected || undefined}
                      data-subset-dim={isSubsetActive && !isOutputSelected ? 'true' : undefined}
                    >
                      <button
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
                      {nodeId && (
                        <button
                          type="button"
                          className="ai-output-select-dot nodrag nopan"
                          data-selected={isOutputSelected || undefined}
                          data-manual={isSubsetActive || undefined}
                          aria-pressed={isSubsetActive ? isOutputSelected : false}
                          title={
                            isSubsetActive
                              ? isOutputSelected
                                ? `已选向下游传递第 ${index + 1} 张（点击取消）`
                                : `点击勾选第 ${index + 1} 张向下游传递`
                              : `当前全部输出；点击仅选第 ${index + 1} 张向下游传递`
                          }
                          aria-label={`选择第 ${index + 1} 张向下游输出`}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleOutputIndex(index);
                          }}
                        >
                          <Check size={10} weight="bold" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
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
                {brokenMediaSrc === outputImages[safeImageIndex] ? (
                  <div className="ai-broken-media" data-testid="ai-broken-media">
                    <ImageBroken size={28} weight="light" aria-hidden="true" />
                    <span className="ai-broken-media__text">该历史版本文件已缺失或被删除</span>
                    {nodeId && (
                      <button
                        type="button"
                        className="ai-broken-media__btn nodrag nopan"
                        data-testid="ai-broken-version-remove"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleRemoveBrokenVersion();
                        }}
                      >
                        移除失效版本
                      </button>
                    )}
                  </div>
                ) : (
                  <NodeImagePreview
                    src={outputImages[safeImageIndex]}
                    alt={hasMultipleImages ? `生成图片 ${safeImageIndex + 1}` : '生成图片'}
                    onPreview={() => setPreviewIndex(safeImageIndex)}
                    onLoad={() => {
                      if (brokenMediaSrc === outputImages[safeImageIndex]) setBrokenMediaSrc(null);
                    }}
                    onError={() => setBrokenMediaSrc(outputImages[safeImageIndex])}
                  />
                )}
                {nodeId && hasMultipleImages && (
                  <button
                    type="button"
                    className="ai-output-select-dot ai-output-select-dot--single nodrag nopan"
                    data-selected={!selectedSet || selectedSet.has(safeImageIndex) || undefined}
                    data-manual={isSubsetActive || undefined}
                    aria-pressed={isSubsetActive ? selectedSet?.has(safeImageIndex) : false}
                    title={
                      isSubsetActive
                        ? selectedSet?.has(safeImageIndex)
                          ? '已选向下游传递（点击取消）'
                          : '点击勾选向下游传递'
                        : '当前全部输出；点击仅选此张向下游传递'
                    }
                    aria-label="选择当前图片向下游输出"
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleOutputIndex(safeImageIndex);
                    }}
                  >
                    <Check size={10} weight="bold" aria-hidden="true" />
                  </button>
                )}
                {nodeId && (
                  <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或 IO 节点">
                    <DotsSixVertical size={11} weight="bold" />
                  </span>
                )}
              </div>
            )
          ) : (
            <NodeEmptyState icon={<EmptyIcon size={30} weight="light" />}>
              {studioTaskLabel ? `${studioTaskLabel} · 待生成` : '待生成'}
            </NodeEmptyState>
          )}
        </NodeContentFrame>

        {showStudioBadge && nodeId && (
          <button
            type="button"
            className="ai-studio-origin-badge nodrag nopan"
            title="点击回到图像工作室编辑蒙版或扩图画幅"
            onClick={(event) => {
              event.stopPropagation();
              const detail: OpenCanvasStudioDetail = {
                nodeId,
                initialStudioTab: imageTaskMode === 'outpaint' ? 'outpaint' : 'inpaint',
                initialInpaintTaskMode: imageTaskMode === 'erase' ? 'erase' : 'inpaint',
                src: outputImages[safeImageIndex] || undefined,
                nodeLabel: String(data.label || '').trim() || studioTaskLabel || '画板编辑',
              };
              window.dispatchEvent(new CustomEvent<OpenCanvasStudioDetail>(OPEN_CANVAS_STUDIO_EVENT, { detail }));
            }}
          >
            <PaintBrush size={11} weight="bold" aria-hidden="true" />
            <span>{studioTaskLabel || '局部蒙版'}</span>
          </button>
        )}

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
              {safeImageIndex + 1}/{outputImages.length}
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
              title={imageViewMode === 'grid' ? '切换为单图视图' : '切换为网格视图'}
              aria-label={imageViewMode === 'grid' ? '切换为单图视图' : '切换为网格视图'}
              onClick={(event) => {
                event.stopPropagation();
                setImageViewMode((current) => (current === 'grid' ? 'single' : 'grid'));
              }}
            >
              {imageViewMode === 'grid' ? <Square size={12} weight="bold" /> : <SquaresFour size={13} weight="bold" />}
            </button>
            {isSubsetActive && nodeId && (
              <>
                <span className="ai-gallery-pill__divider" aria-hidden="true" />
                <button
                  type="button"
                  className="ai-gallery-pill__text-btn"
                  title="点击恢复全部结果自动向下游传递"
                  onClick={(event) => {
                    event.stopPropagation();
                    updateNodeData(nodeId, { selectedOutputIndices: undefined });
                  }}
                >
                  全部
                </button>
                <button
                  type="button"
                  className="ai-gallery-pill__btn"
                  title={`拆出已选 ${selectedSubset?.length ?? 0} 张为独立图片节点`}
                  aria-label="拆出已选图片为独立节点"
                  onClick={(event) => {
                    event.stopPropagation();
                    const picked = selectOutputSubset(outputImages, data.selectedOutputIndices);
                    if (picked.length > 0) {
                      deriveLinkedIoNode(nodeId, { label: '已选图片', imageUrls: picked });
                    }
                  }}
                >
                  <Export size={12} weight="bold" />
                </button>
              </>
            )}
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
                      initialLayers: selectOutputSubset(outputImages, data.selectedOutputIndices).map((src, index) => ({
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
    const voiceLabel = String(data.voice || 'alloy').trim() || 'alloy';
    return (
      <NodeContentSurface className="ai-content-surface" style={outerStyle}>
        <NodeContentFrame layout="empty">
          {audioUrl ? (
            // biome-ignore lint/a11y/noStaticElementInteractions: Draggable wrapper enables dragging generated audio onto canvas or IO nodes.
            <div
              className="workflow-ai-output-item workflow-audio-card nodrag nopan"
              draggable={Boolean(nodeId)}
              data-dragging={draggingOutputKey === 'audio' || undefined}
              onDragStart={(event) => startOutputDrag(event, 'audio', audioUrl, 'audio')}
              onDragEnd={resetOutputDrag}
            >
              <div className="workflow-audio-card__hero">
                <span className="workflow-audio-card__icon" aria-hidden="true">
                  <Waveform size={22} weight="duotone" />
                </span>
                <span className="workflow-audio-card__meta">
                  <strong>语音产物</strong>
                  <span>音色 · {voiceLabel}</span>
                </span>
              </div>
              <NodeMediaPreview kind="audio" src={audioUrl} />
              {nodeId && (
                <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或 IO 节点">
                  <DotsSixVertical size={11} weight="bold" />
                </span>
              )}
            </div>
          ) : (
            <NodeEmptyState icon={<SpeakerHigh size={30} weight="light" />}>待合成 · {voiceLabel}</NodeEmptyState>
          )}
        </NodeContentFrame>
        {versionChips}
      </NodeContentSurface>
    );
  }

  if (mode === 'video') {
    const outputVideos: string[] = [];
    if (outputs) {
      const raw = (outputs as Record<string, unknown>).result ?? outputs.videos ?? outputs.video;
      if (Array.isArray(raw)) outputVideos.push(...raw.filter((x): x is string => typeof x === 'string' && Boolean(x)));
      else if (typeof raw === 'string' && raw) outputVideos.push(raw);
    }
    const safeVideoIndex = outputVideos.length > 0 ? Math.min(activeVideoIndex, outputVideos.length - 1) : 0;
    const videoUrl = outputVideos[safeVideoIndex] || null;
    const hasMultipleVideos = outputVideos.length > 1;

    return (
      <NodeContentSurface className="ai-content-surface" style={{ ...outerStyle, overflow: 'hidden' }}>
        <NodeContentFrame>
          {videoUrl ? (
            // biome-ignore lint/a11y/noStaticElementInteractions: Draggable wrapper enables dragging generated video onto canvas or IO nodes.
            <div
              className="workflow-ai-output-item workflow-ai-output-item--fill nodrag nopan"
              draggable={Boolean(nodeId)}
              data-dragging={draggingOutputKey === `video-${safeVideoIndex}` || undefined}
              onDragStart={(event) => startOutputDrag(event, `video-${safeVideoIndex}`, videoUrl, 'video')}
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
            </div>
          ) : (
            <NodeEmptyState icon={<FilmSlate size={30} weight="light" />}>待生成</NodeEmptyState>
          )}
        </NodeContentFrame>
        {versionChips}
        {hasMultipleVideos && (
          <div className="ai-gallery-pill nodrag nopan" role="group" aria-label="切换视频结果">
            <button
              type="button"
              className="ai-gallery-pill__btn"
              title="上一个视频"
              aria-label="上一个视频"
              onClick={(event) => {
                event.stopPropagation();
                setActiveVideoIndex((safeVideoIndex - 1 + outputVideos.length) % outputVideos.length);
              }}
            >
              <CaretLeft size={12} weight="bold" />
            </button>
            <span className="ai-gallery-pill__count">
              {safeVideoIndex + 1}/{outputVideos.length}
            </span>
            <button
              type="button"
              className="ai-gallery-pill__btn"
              title="下一个视频"
              aria-label="下一个视频"
              onClick={(event) => {
                event.stopPropagation();
                setActiveVideoIndex((safeVideoIndex + 1) % outputVideos.length);
              }}
            >
              <CaretRight size={12} weight="bold" />
            </button>
          </div>
        )}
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

  // chat (default typed text AI)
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
              className="workflow-text-preview--editorial"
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
        ) : (
          <NodeEmptyState icon={<Robot size={30} weight="light" />}>待生成</NodeEmptyState>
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
