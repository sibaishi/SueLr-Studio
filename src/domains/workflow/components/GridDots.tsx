import { useViewport } from '@xyflow/react';
import { useEffect, useRef, useState } from 'react';
import { useResolvedTheme } from '@/providers/ThemeContext';

interface GridDotsProps {
  gap: number;
  size: number;
  hoverSize: number;
  color: string;
  glowColor: string;
  glowRadius: number;
  containerWidth: number;
  containerHeight: number;
  mouseFlowPos: { x: number; y: number } | null;
  fadeOut: number;
}

/** Resolve a CSS custom property (var(--xxx)) to its computed value. */
function resolveColor(raw: string, element: HTMLElement): string {
  if (raw.startsWith('var(')) {
    const varName = raw.slice(4, -1).trim();
    return getComputedStyle(element).getPropertyValue(varName).trim() || raw;
  }
  return raw;
}

type PatternCache = {
  key: string;
  pattern: CanvasPattern | null;
};

export function GridDots({
  gap,
  size,
  hoverSize,
  color,
  glowColor,
  glowRadius,
  containerWidth,
  containerHeight,
  mouseFlowPos,
  fadeOut,
}: GridDotsProps) {
  const theme = useResolvedTheme();
  const { x: vpX, y: vpY, zoom } = useViewport();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tileCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const patternCacheRef = useRef<PatternCache>({ key: '', pattern: null });
  const rafRef = useRef(0);
  const hasCanvas = Boolean(containerWidth && containerHeight);
  const resolvedColorsRef = useRef<{ dot: string; glow: string }>({ dot: color, glow: glowColor });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    setPrefersReducedMotion(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  // Resolve CSS custom properties only when theme/color props change (never inside rAF)
  useEffect(() => {
    const target = canvasRef.current ?? (typeof document !== 'undefined' ? document.documentElement : null);
    if (!target) return;
    resolvedColorsRef.current = {
      dot: resolveColor(color, target),
      glow: resolveColor(glowColor, target),
    };
    patternCacheRef.current = { key: '', pattern: null };
  }, [color, glowColor, theme, hasCanvas]);

  // Draw everything on canvas — zero per-frame array allocations, single-tile pattern fill for Layer 1
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !containerWidth || !containerHeight) return;

    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;

      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(containerWidth * dpr);
      const h = Math.round(containerHeight * dpr);

      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, containerWidth, containerHeight);

      const { dot: dotColor, glow: resolvedGlow } = resolvedColorsRef.current;

      // Adapt effective dot spacing when zoomed far out so sub-pixel dots never pile up.
      let effectiveGap = gap;
      while (effectiveGap * zoom < 8 && effectiveGap < gap * 16) {
        effectiveGap *= 2;
      }

      const cellScreenPx = effectiveGap * zoom;
      const tilePx = Math.max(4, Math.round(cellScreenPx * dpr));
      const dotRadiusPx = Math.max(0.75, size * zoom * dpr);
      const cacheKey = `${tilePx}:${dotRadiusPx.toFixed(2)}:${dotColor}`;

      // Layer 1: single cached tile CanvasPattern -> one fillRect call instead of O(N) arc loops.
      if (patternCacheRef.current.key !== cacheKey) {
        const tile = tileCanvasRef.current ?? document.createElement('canvas');
        tileCanvasRef.current = tile;
        tile.width = tilePx;
        tile.height = tilePx;
        const tileCtx = tile.getContext('2d');
        if (tileCtx) {
          tileCtx.clearRect(0, 0, tilePx, tilePx);
          tileCtx.fillStyle = dotColor;
          tileCtx.beginPath();
          const half = tilePx / 2;
          tileCtx.arc(half, half, Math.min(dotRadiusPx, half), 0, Math.PI * 2);
          tileCtx.fill();
        }
        patternCacheRef.current = {
          key: cacheKey,
          pattern: ctx.createPattern(tile, 'repeat'),
        };
      }

      const pattern = patternCacheRef.current.pattern;
      if (pattern) {
        const offsetX = ((vpX % cellScreenPx) + cellScreenPx) % cellScreenPx;
        const offsetY = ((vpY % cellScreenPx) + cellScreenPx) % cellScreenPx;
        const halfCss = tilePx / (2 * dpr);
        const scale = cellScreenPx / tilePx;
        if (typeof DOMMatrix !== 'undefined' && typeof pattern.setTransform === 'function') {
          pattern.setTransform(new DOMMatrix().translate(offsetX - halfCss, offsetY - halfCss).scale(scale, scale));
          ctx.fillStyle = pattern;
          ctx.fillRect(0, 0, containerWidth, containerHeight);
        } else {
          ctx.save();
          ctx.translate(offsetX - halfCss, offsetY - halfCss);
          ctx.scale(scale, scale);
          ctx.fillStyle = pattern;
          ctx.fillRect(
            (-offsetX + halfCss) / scale,
            (-offsetY + halfCss) / scale,
            containerWidth / scale + tilePx,
            containerHeight / scale + tilePx,
          );
          ctx.restore();
        }
      }

      // Layer 2: bounded cursor glow dots drawn directly without array allocations or slow shadowBlur.
      if (!prefersReducedMotion && mouseFlowPos && fadeOut < 1) {
        const glowInFlow = glowRadius / zoom;
        const visibleLeft = -vpX / zoom - effectiveGap;
        const visibleTop = -vpY / zoom - effectiveGap;
        const visibleRight = visibleLeft + containerWidth / zoom + effectiveGap * 2;
        const visibleBottom = visibleTop + containerHeight / zoom + effectiveGap * 2;

        const minX = Math.max(visibleLeft, mouseFlowPos.x - glowInFlow);
        const maxX = Math.min(visibleRight, mouseFlowPos.x + glowInFlow);
        const minY = Math.max(visibleTop, mouseFlowPos.y - glowInFlow);
        const maxY = Math.min(visibleBottom, mouseFlowPos.y + glowInFlow);

        if (minX <= maxX && minY <= maxY) {
          const startX = Math.floor(minX / effectiveGap) * effectiveGap;
          const startY = Math.floor(minY / effectiveGap) * effectiveGap;
          const endX = Math.ceil(maxX / effectiveGap) * effectiveGap;
          const endY = Math.ceil(maxY / effectiveGap) * effectiveGap;
          const fadeFactor = 1 - fadeOut;

          ctx.save();
          ctx.translate(vpX, vpY);
          ctx.scale(zoom, zoom);
          ctx.fillStyle = resolvedGlow;

          for (let gx = startX; gx <= endX; gx += effectiveGap) {
            const dx = gx - mouseFlowPos.x;
            for (let gy = startY; gy <= endY; gy += effectiveGap) {
              const dist = Math.hypot(dx, gy - mouseFlowPos.y);
              if (dist >= glowInFlow) continue;

              const intensity = (1 - dist / glowInFlow) * fadeFactor;
              if (intensity <= 0.01) continue;

              const r = size + (hoverSize - size) * intensity;
              // Soft halo ring (much faster than ctx.shadowBlur across Chromium & WebKit).
              ctx.globalAlpha = intensity * 0.28;
              ctx.beginPath();
              ctx.arc(gx, gy, r * 2.1, 0, Math.PI * 2);
              ctx.fill();

              ctx.globalAlpha = intensity;
              ctx.beginPath();
              ctx.arc(gx, gy, r, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          ctx.globalAlpha = 1;
          ctx.restore();
        }
      }
    });

    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [
    color,
    glowColor,
    gap,
    size,
    hoverSize,
    glowRadius,
    vpX,
    vpY,
    zoom,
    containerWidth,
    containerHeight,
    mouseFlowPos,
    fadeOut,
    prefersReducedMotion,
    theme,
  ]);

  if (!containerWidth || !containerHeight) return null;

  return (
    <canvas
      ref={canvasRef}
      className="workflow-grid-dots"
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        width: containerWidth,
        height: containerHeight,
      }}
    />
  );
}
