import { type ComponentProps, type HTMLAttributes, type ReactNode, useState } from 'react';
import { MediaPlayer } from '@/ui/MediaPlayer';
import { VideoThumbnail } from '@/ui/VideoThumbnail';
import './node-foundations.css';

export function NodeContentSurface({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`workflow-content-surface ${className}`} />;
}

export function NodeContentFrame({
  layout = 'preview',
  className = '',
  ...props
}: HTMLAttributes<HTMLDivElement> & { layout?: 'preview' | 'empty' | 'text' | 'list' }) {
  return <div {...props} data-layout={layout} className={`workflow-content-frame ${className}`} />;
}

export function NodeEmptyState({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="workflow-content-empty">
      <span aria-hidden="true">{icon}</span>
      <span>{children}</span>
    </div>
  );
}

export function NodeTextPreview({
  variant = 'response',
  className = '',
  onPreview,
  onKeyDown,
  ...props
}: HTMLAttributes<HTMLDivElement> & { variant?: 'response' | 'snippet'; onPreview?: () => void }) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Preview semantics (role and tabIndex) are attached only when preview is enabled.
    <div
      {...props}
      data-variant={variant}
      className={`workflow-text-preview nodrag nowheel ${className}`}
      role={onPreview ? 'button' : undefined}
      tabIndex={onPreview ? 0 : undefined}
      onDoubleClick={onPreview}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        event.stopPropagation();
        if (!event.defaultPrevented && onPreview && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          onPreview();
        }
      }}
    />
  );
}

export function NodeImagePreview({
  thumbnail = false,
  onPreview,
  className = '',
  ...props
}: ComponentProps<'img'> & { thumbnail?: boolean; onPreview: () => void }) {
  return (
    <button
      type="button"
      className={`workflow-image-preview nodrag nopan ${className}`}
      data-thumbnail={thumbnail || undefined}
      title="双击或按 Enter 全屏查看"
      aria-label={props.alt || '全屏查看图片'}
      onDoubleClick={onPreview}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onPreview();
        }
      }}
    >
      <img decoding="async" loading={thumbnail ? 'lazy' : undefined} {...props} alt={props.alt ?? ''} />
    </button>
  );
}

export function NodeMediaPreview({
  kind,
  src,
  fill = false,
}: {
  kind: 'audio' | 'video';
  src: string;
  fill?: boolean;
}) {
  return (
    <MediaPlayer
      kind={kind}
      src={src || undefined}
      className="workflow-media-preview nodrag nopan nowheel"
      data-fill={fill || undefined}
    />
  );
}

export function NodeAttachmentStrip({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`workflow-attachment-strip nodrag ${className}`} />;
}

export function NodeAttachmentChip({
  dragging,
  dropTarget,
  className = '',
  ...props
}: HTMLAttributes<HTMLDivElement> & { dragging?: boolean; dropTarget?: boolean }) {
  return (
    <div
      {...props}
      className={`workflow-attachment-chip ${className}`}
      data-dragging={dragging || undefined}
      data-drop-target={dropTarget || undefined}
    />
  );
}

export function NodeAttachmentThumbnail({
  type,
  value = '',
  label,
  src,
  compact = false,
}: {
  type: string;
  value?: string;
  label?: string;
  src?: string;
  compact?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const fallback = type === 'image' ? '图' : type === 'video' ? '视' : type === 'audio' ? '音' : '?';
  return (
    <div
      className="workflow-attachment-thumbnail"
      data-compact={compact || undefined}
      title={type === 'text' ? value : label}
    >
      {type === 'video' && src ? (
        <VideoThumbnail src={src} fallback={<span>{fallback}</span>} />
      ) : type === 'image' && src && failedSrc !== src ? (
        <img src={src} alt="" decoding="async" loading="lazy" draggable={false} onError={() => setFailedSrc(src)} />
      ) : type === 'text' ? (
        <span className="workflow-attachment-excerpt">{value.slice(0, 30)}</span>
      ) : (
        <span>{fallback}</span>
      )}
    </div>
  );
}

export interface NodeAttachmentGroup {
  sourceNodeId: string;
  sourceNodeLabel: string;
  items: { id: string; type: string; value: string; label: string }[];
}

/** Presentation owns transient drag feedback; callers retain edge ordering and persistence. */
export function NodeInputAttachments({
  groups,
  onReorder,
  resolveThumbnail,
  onInsertReference,
  imageBadgeMode = 'index',
}: {
  groups: Record<string, NodeAttachmentGroup[]>;
  onReorder: (type: string, from: number, to: number) => void;
  resolveThumbnail: (value: string) => string;
  onInsertReference?: (id: string) => void;
  imageBadgeMode?: 'index' | 'first-only' | 'first-last';
}) {
  const itemsByType = Object.fromEntries(
    Object.entries(groups).map(([type, list]) => [type, list.flatMap((group) => group.items)]),
  );
  const [dragged, setDragged] = useState<{ type: string; index: number } | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const reset = () => {
    setDragged(null);
    setOver(null);
  };
  return (
    <NodeAttachmentStrip aria-label="上游输入附件">
      {['text', 'image', 'video', 'audio'].flatMap((type) =>
        (groups[type] || []).map((group, index) => (
          <NodeAttachmentChip
            key={`${type}-${group.sourceNodeId}`}
            draggable
            dragging={dragged?.type === type && dragged.index === index}
            dropTarget={dragged?.type === type && over === index}
            onDragStart={(event) => {
              event.stopPropagation();
              setDragged({ type, index });
              event.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(event) => {
              event.stopPropagation();
              if (dragged?.type !== type) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              setOver(index);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(event) => {
              event.stopPropagation();
              event.preventDefault();
              if (dragged?.type === type && dragged.index !== index) onReorder(type, dragged.index, index);
              reset();
            }}
            onDragEnd={reset}
          >
            <span className="workflow-attachment-kind">
              {{ text: '文', image: '图', video: '视', audio: '音' }[type]}
            </span>
            <span className="workflow-attachment-label">{group.sourceNodeLabel}</span>
            <div className="workflow-attachment-items">
              {group.items.map((item) => {
                const thumbnail = (
                  <NodeAttachmentThumbnail
                    key={item.id}
                    {...item}
                    src={type === 'image' ? resolveThumbnail(item.value) || item.value : item.value}
                  />
                );
                if (!onInsertReference) return thumbnail;
                const number = itemsByType[type].indexOf(item) + 1;
                const badgeText =
                  type === 'image' && imageBadgeMode === 'first-last'
                    ? number === 1
                      ? '首帧'
                      : number === 2
                        ? '尾帧'
                        : String(number)
                    : type === 'image' && imageBadgeMode === 'first-only' && number === 1
                      ? '首帧'
                      : String(number);
                return (
                  <button
                    key={item.id}
                    type="button"
                    draggable={false}
                    className="image-prompt-attachment"
                    data-number={badgeText}
                    aria-label={`插入 @${type}${number}`}
                    title={
                      badgeText === '首帧' || badgeText === '尾帧'
                        ? `${badgeText} · 点击插入 @${type}${number}`
                        : `插入 @${type}${number}`
                    }
                    onClick={() => onInsertReference(item.id)}
                  >
                    {thumbnail}
                  </button>
                );
              })}
            </div>
          </NodeAttachmentChip>
        )),
      )}
    </NodeAttachmentStrip>
  );
}
