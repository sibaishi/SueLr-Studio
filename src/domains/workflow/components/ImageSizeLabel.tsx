import { readWorkflowImageDimensions } from '@/domains/workflow/lib/browserImage';
import { useEffect, useState } from 'react';

export function useImageDimensions(src: string) {
  const [dimensions, setDimensions] = useState<{ src: string; width: number; height: number } | null>(null);

  useEffect(() => {
    if (!src) return;
    let cancelled = false;

    void readWorkflowImageDimensions(src)
      .then((nextDimensions) => {
        if (!cancelled) setDimensions({ src, ...nextDimensions });
      })
      .catch(() => {
        if (!cancelled) setDimensions(null);
      });

    return () => {
      cancelled = true;
    };
  }, [src]);

  return dimensions?.src === src ? dimensions : null;
}

export function ImageSizeLabel({
  src,
  className = '',
  width,
  height,
}: {
  src: string;
  className?: string;
  width?: number;
  height?: number;
}) {
  const metadata =
    typeof width === 'number' &&
    Number.isFinite(width) &&
    width > 0 &&
    typeof height === 'number' &&
    Number.isFinite(height) &&
    height > 0
      ? { width, height }
      : null;
  const measured = useImageDimensions(metadata ? '' : src);
  const dimensions = metadata ?? measured;
  if (!dimensions) return null;

  return (
    <span className={`workflow-media-badge ${className}`}>
      {dimensions.width} × {dimensions.height}
    </span>
  );
}
