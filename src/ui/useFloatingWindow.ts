import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';

export type FloatingWindowBounds = { x: number; y: number; width: number; height: number };
export type FloatingWindowEdge = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';
export const floatingWindowResizeEdges: readonly FloatingWindowEdge[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

export type FloatingWindowLimits = { margin: number; minWidth: number; minHeight: number };
export const DEFAULT_FLOATING_WINDOW_LIMITS: FloatingWindowLimits = { margin: 12, minWidth: 320, minHeight: 280 };

type Viewport = { width: number; height: number };

function resolveLimits(limits: Partial<FloatingWindowLimits> = {}): FloatingWindowLimits {
  return {
    margin: limits.margin ?? DEFAULT_FLOATING_WINDOW_LIMITS.margin,
    minWidth: limits.minWidth ?? DEFAULT_FLOATING_WINDOW_LIMITS.minWidth,
    minHeight: limits.minHeight ?? DEFAULT_FLOATING_WINDOW_LIMITS.minHeight,
  };
}

export function constrainFloatingWindowBounds(
  bounds: FloatingWindowBounds,
  viewport: Viewport,
  limits: Partial<FloatingWindowLimits> = {},
): FloatingWindowBounds {
  const { margin, minWidth, minHeight } = resolveLimits(limits);
  const availableWidth = Math.max(1, viewport.width - margin * 2);
  const availableHeight = Math.max(1, viewport.height - margin * 2);
  const width = Math.min(availableWidth, Math.max(minWidth, bounds.width));
  const height = Math.min(availableHeight, Math.max(minHeight, bounds.height));
  return {
    width,
    height,
    x: Math.max(margin, Math.min(bounds.x, viewport.width - margin - width)),
    y: Math.max(margin, Math.min(bounds.y, viewport.height - margin - height)),
  };
}

export function resizeFloatingWindowBounds(
  base: FloatingWindowBounds,
  dx: number,
  dy: number,
  edge: FloatingWindowEdge,
  viewport: Viewport,
  limits: Partial<FloatingWindowLimits> = {},
): FloatingWindowBounds {
  const { margin, minWidth, minHeight } = resolveLimits(limits);
  const right = base.x + base.width;
  const bottom = base.y + base.height;
  const x = edge.includes('w') ? Math.max(margin, Math.min(base.x + dx, right - minWidth)) : base.x;
  const y = edge.includes('n') ? Math.max(margin, Math.min(base.y + dy, bottom - minHeight)) : base.y;
  const nextRight = edge.includes('e') ? Math.min(viewport.width - margin, Math.max(right + dx, x + minWidth)) : right;
  const nextBottom = edge.includes('s')
    ? Math.min(viewport.height - margin, Math.max(bottom + dy, y + minHeight))
    : bottom;
  return constrainFloatingWindowBounds({ x, y, width: nextRight - x, height: nextBottom - y }, viewport, limits);
}

export interface FloatingWindowOptions extends Partial<FloatingWindowLimits> {
  initialWidth?: number;
}

export function useFloatingWindow({
  margin = DEFAULT_FLOATING_WINDOW_LIMITS.margin,
  minWidth = DEFAULT_FLOATING_WINDOW_LIMITS.minWidth,
  minHeight = DEFAULT_FLOATING_WINDOW_LIMITS.minHeight,
  initialWidth = 380,
}: FloatingWindowOptions = {}) {
  const panel = useRef<HTMLElement>(null);
  const gesture = useRef<{
    pointerId: number;
    x: number;
    y: number;
    bounds: FloatingWindowBounds;
    edge?: FloatingWindowEdge;
  } | null>(null);
  const [bounds, setBounds] = useState<FloatingWindowBounds>();

  useEffect(() => {
    const fit = () =>
      setBounds((current) =>
        current
          ? constrainFloatingWindowBounds(
              current,
              { width: window.innerWidth, height: window.innerHeight },
              { margin, minWidth, minHeight },
            )
          : current,
      );
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [margin, minWidth, minHeight]);

  function place(target?: FloatingWindowBounds) {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const limits = { margin, minWidth, minHeight };
    if (target) {
      setBounds(constrainFloatingWindowBounds(target, viewport, limits));
      return;
    }
    const rect = panel.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.max(rect.width, initialWidth);
    const panelBounds = { x: rect.right - width, y: rect.top, width, height: rect.height };
    setBounds((current) => constrainFloatingWindowBounds(current ?? panelBounds, viewport, limits));
  }

  function begin(event: ReactPointerEvent<HTMLElement>, edge?: FloatingWindowEdge) {
    if (!bounds || event.button !== 0 || gesture.current) return;
    if (
      !edge &&
      event.target instanceof Element &&
      event.target.closest('button, input, textarea, select, a, [draggable="true"], [contenteditable="true"]')
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, bounds, edge };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: ReactPointerEvent<HTMLElement>) {
    const start = gesture.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const limits = { margin, minWidth, minHeight };
    if (!start.edge) {
      setBounds(
        constrainFloatingWindowBounds(
          { ...start.bounds, x: start.bounds.x + dx, y: start.bounds.y + dy },
          viewport,
          limits,
        ),
      );
      return;
    }
    setBounds(resizeFloatingWindowBounds(start.bounds, dx, dy, start.edge, viewport, limits));
  }

  function end(event: ReactPointerEvent<HTMLElement>) {
    if (gesture.current?.pointerId === event.pointerId) gesture.current = null;
  }

  return { panel, bounds, place, begin, move, end };
}
