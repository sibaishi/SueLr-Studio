import { type PointerEvent, useRef, useState } from 'react';

type Point = { x: number; y: number };
type Box = { left: number; top: number; width: number; height: number };
type Gesture = { id: number; grid: HTMLDivElement; start: Point; additive: boolean; active: boolean };

function point(grid: HTMLDivElement, event: PointerEvent<HTMLDivElement>): Point {
  const bounds = grid.getBoundingClientRect();
  return {
    x: grid.scrollLeft + Math.min(grid.clientWidth, Math.max(0, event.clientX - bounds.left)),
    y: grid.scrollTop + Math.min(grid.clientHeight, Math.max(0, event.clientY - bounds.top)),
  };
}

function box(start: Point, end: Point): Box {
  return {
    left: Math.min(start.x, end.x),
    top: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x),
    height: Math.abs(start.y - end.y),
  };
}

export function useAssetMarquee(enabled: boolean, select: (ids: string[], additive: boolean) => void) {
  const gesture = useRef<Gesture | null>(null);
  const ignoreClick = useRef(false);
  const [rect, setRect] = useState<Box>();

  function cancel() {
    const current = gesture.current;
    if (!current) return false;
    gesture.current = null;
    ignoreClick.current = current.active;
    setRect(undefined);
    if (current.grid.hasPointerCapture(current.id)) current.grid.releasePointerCapture(current.id);
    return current.active;
  }

  return {
    rect,
    cancel,
    ignoreClick,
    handlers: {
      onPointerDown(event: PointerEvent<HTMLDivElement>) {
        ignoreClick.current = false;
        if (!enabled || event.button !== 0 || event.pointerType === 'touch') return;
        const grid = event.currentTarget;
        const target = event.target;
        const unselected = target instanceof Element && target.closest('.asset-library__select[aria-pressed="false"]');
        if (target !== grid && !unselected) return;
        const bounds = grid.getBoundingClientRect();
        if (event.clientX >= bounds.left + grid.clientWidth || event.clientY >= bounds.top + grid.clientHeight) return;
        gesture.current = {
          id: event.pointerId,
          grid,
          start: point(grid, event),
          additive: event.shiftKey || event.ctrlKey || event.metaKey,
          active: false,
        };
      },
      onPointerMove(event: PointerEvent<HTMLDivElement>) {
        const current = gesture.current;
        if (!current || event.pointerId !== current.id) return;
        const next = box(current.start, point(current.grid, event));
        if (!current.active && Math.max(next.width, next.height) < 5) return;
        if (!current.active) {
          current.active = true;
          current.grid.setPointerCapture(current.id);
        }
        setRect(next);
      },
      onPointerUp(event: PointerEvent<HTMLDivElement>) {
        const current = gesture.current;
        if (!current || event.pointerId !== current.id) return;
        cancel();
        if (!current.active || !enabled) return;
        const { grid, start, additive } = current;
        const bounds = grid.getBoundingClientRect();
        const selection = box(start, point(grid, event));
        const left = selection.left + bounds.left - grid.scrollLeft;
        const top = selection.top + bounds.top - grid.scrollTop;
        const ids: string[] = [];
        for (const card of grid.querySelectorAll<HTMLElement>('[data-library-asset]')) {
          const id = card.dataset.libraryAsset;
          const rect = card.getBoundingClientRect();
          if (
            id &&
            rect.left < left + selection.width &&
            rect.right > left &&
            rect.top < top + selection.height &&
            rect.bottom > top
          )
            ids.push(id);
        }
        select(ids, additive);
      },
      onPointerLeave() {
        if (!gesture.current?.active) cancel();
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
    },
  };
}
