import {
  CaretLeft,
  CaretRight,
  FilmSlate,
  Image,
  Palette,
  Robot,
  SpeakerHigh,
  Square,
  SquaresFour,
} from '@phosphor-icons/react';
import type { CSSProperties } from 'react';
import { useState } from 'react';
import { ImagePreviewModal } from '@/domains/workflow/components/ImagePreviewModal';
import { type NodeOutputVersion, useWorkflowStore } from '@/domains/workflow/lib/store';
import type { ParamDef } from '@/domains/workflow/lib/types';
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
                    className="ai-image-grid__item"
                    data-active={index === safeImageIndex || undefined}
                    title={`点击全屏查看第 ${index + 1} 张图片`}
                    aria-label={`全屏查看第 ${index + 1} 张生成图片`}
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
              <NodeImagePreview
                src={outputImages[safeImageIndex]}
                alt={hasMultipleImages ? `生成图片 ${safeImageIndex + 1}` : '生成图片'}
                onPreview={() => setPreviewIndex(safeImageIndex)}
              />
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
          </div>
        )}
        {activePreviewSrc && previewIndex !== null && (
          <ImagePreviewModal
            src={activePreviewSrc}
            images={outputImages.map((image) => ({ src: image }))}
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
            <NodeMediaPreview kind="audio" src={audioUrl} />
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
            <NodeMediaPreview kind="video" src={videoUrl} fill />
          ) : isRunning ? (
            progress('正在生成视频，等待供应商返回进度...')
          ) : (
            <NodeEmptyState icon={<FilmSlate size={32} weight="light" />}>待生成</NodeEmptyState>
          )}
        </NodeContentFrame>
        {versionChips}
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
  return (
    <NodeContentSurface className="ai-content-surface" style={{ ...outerStyle, overflow: 'hidden' }}>
      <NodeContentFrame layout="text">
        {response ? (
          <NodeTextPreview title="双击或按 Enter 全屏查看" onPreview={() => setFullscreenText(response)}>
            {response}
          </NodeTextPreview>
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
