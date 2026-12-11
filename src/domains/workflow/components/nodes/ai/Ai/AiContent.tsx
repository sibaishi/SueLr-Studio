import {
  NodeContentSurface,
  NodeContentFrame,
  NodeEmptyState,
  NodeTextPreview,
  NodeImagePreview,
  NodeMediaPreview,
} from '../../WorkflowContentPrimitives';
import { ImagePreviewModal } from '@/domains/workflow/components/ImagePreviewModal';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import type { ParamDef } from '@/domains/workflow/lib/types';
import { FilmSlate, Image, Palette, Robot, SpeakerHigh } from '@phosphor-icons/react';
import type { CSSProperties } from 'react';

import { useState } from 'react';
import '../../node-v2.css';

interface AiContentProps {
  params: ParamDef[];
  nodeId?: string;
  data: Record<string, unknown>;
  outerStyle: CSSProperties;
  onChange: (paramId: string, value: unknown) => void;
}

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

export function AiContent({ params: _params, nodeId, data, outerStyle, onChange: _onChange }: AiContentProps) {
  const nodeOutputs = useWorkflowStore((s) => s.nodeOutputs);
  const execStatus = useWorkflowStore((s) => (nodeId ? s.nodeExecStatus[nodeId] : undefined));
  const latestNodeLog = useWorkflowStore((s) => {
    if (!nodeId) return '';
    for (let index = s.executionLogs.length - 1; index >= 0; index -= 1) {
      const log = s.executionLogs[index];
      if (log.nodeId === nodeId && log.level === 'info') return log.message;
    }
    return '';
  });
  const outputs = nodeId ? nodeOutputs[nodeId] : undefined;
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [fullscreenText, setFullscreenText] = useState<string | null>(null);

  const mode = (data.mode as string) || 'chat';
  const isRunning = execStatus === 'running';
  const progress = (fallback: string) => <NodeRunProgress message={latestNodeLog || fallback} />;

  if (mode === 'image' || mode === 'midjourney') {
    const outputImages: string[] = [];
    if (outputs) {
      const v = (outputs as Record<string, unknown>).result || outputs.images;
      if (Array.isArray(v)) outputImages.push(...v.filter((x): x is string => typeof x === 'string'));
      else if (typeof v === 'string') outputImages.push(v);
    }
    const hasImage = outputImages.length > 0;
    const EmptyIcon = mode === 'midjourney' ? Palette : Image;
    return (
      <NodeContentSurface style={{ ...outerStyle, overflow: 'hidden' }}>
        <NodeContentFrame>
          {hasImage ? (
            <NodeImagePreview src={outputImages[0]} alt="生成图片" onPreview={() => setPreviewImage(outputImages[0])} />
          ) : isRunning ? (
            progress('正在生成图片...')
          ) : (
            <NodeEmptyState icon={<EmptyIcon size={32} weight="light" />}>待生成</NodeEmptyState>
          )}
        </NodeContentFrame>
        {previewImage && (
          <ImagePreviewModal
            src={previewImage}
            images={outputImages.map((image) => ({ src: image }))}
            initialIndex={Math.max(0, outputImages.indexOf(previewImage))}
            onClose={() => setPreviewImage(null)}
          />
        )}
      </NodeContentSurface>
    );
  }

  if (mode === 'audio') {
    const audioUrl = typeof outputs?.result === 'string' ? outputs.result : '';
    return (
      <NodeContentSurface style={outerStyle}>
        <NodeContentFrame>
          {audioUrl ? (
            <NodeMediaPreview kind="audio" src={audioUrl} />
          ) : isRunning ? (
            progress('正在合成语音...')
          ) : (
            <NodeEmptyState icon={<SpeakerHigh size={32} />}>待合成</NodeEmptyState>
          )}
        </NodeContentFrame>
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
      <NodeContentSurface style={{ ...outerStyle, overflow: 'hidden' }}>
        <NodeContentFrame>
          {videoUrl ? (
            <NodeMediaPreview kind="video" src={videoUrl} fill />
          ) : isRunning ? (
            progress('正在生成视频，等待供应商返回进度...')
          ) : (
            <NodeEmptyState icon={<FilmSlate size={32} weight="light" />}>待生成</NodeEmptyState>
          )}
        </NodeContentFrame>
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
    <NodeContentSurface style={{ ...outerStyle, overflow: 'hidden' }}>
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
