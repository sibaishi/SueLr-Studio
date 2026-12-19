import { FilmSlate } from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';

export function VideoThumbnail({
  src,
  className = '',
  fallback,
}: {
  src?: string;
  className?: string;
  fallback?: ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const canRenderVideo = Boolean(src && failedSrc !== src);

  if (!canRenderVideo) {
    return (
      fallback ?? (
        <div className={`ui-video-thumbnail__fallback ${className}`}>
          <FilmSlate size={18} aria-hidden="true" />
        </div>
      )
    );
  }

  return (
    <video
      src={src}
      muted
      playsInline
      preload="metadata"
      draggable={false}
      className={className}
      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', pointerEvents: 'none' }}
      onLoadedMetadata={(event) => {
        const video = event.currentTarget;
        if (Number.isFinite(video.duration) && video.duration > 0.2 && video.currentTime === 0) {
          try {
            video.currentTime = Math.min(0.1, video.duration / 4);
          } catch {
            // Keep first frame if seeking is blocked before buffer ready
          }
        }
      }}
      onError={() => setFailedSrc(src)}
    />
  );
}
