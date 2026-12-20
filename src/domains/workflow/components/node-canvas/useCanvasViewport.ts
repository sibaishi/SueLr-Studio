import {
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type CanvasDimensions, MAX_ZOOM, MIN_ZOOM } from './types';

interface UseCanvasViewportOptions {
  imageDimensions: CanvasDimensions | null;
  fitBounds?: { width: number; height: number; offsetX?: number; offsetY?: number } | null;
  paintCanvasRef: RefObject<HTMLCanvasElement | null>;
  isWheelZoomBlocked: () => boolean;
}

export function useCanvasViewport({
  imageDimensions,
  fitBounds,
  paintCanvasRef,
  isWheelZoomBlocked,
}: UseCanvasViewportOptions) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panPointerIdRef = useRef<number | null>(null);
  const panStartRef = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);

  const getFitZoom = useCallback(() => {
    const target = fitBounds || imageDimensions;
    if (!target || !viewportSize.width || !viewportSize.height) return 1;
    const { width, height } = target;
    const padX = fitBounds ? 72 : 40;
    const padY = fitBounds ? 88 : 64;
    const nextWidth = Math.max(viewportSize.width - padX, 1);
    const nextHeight = Math.max(viewportSize.height - padY, 1);
    const fit = Math.min(MAX_ZOOM, nextWidth / width, nextHeight / height);
    return fit;
  }, [fitBounds, imageDimensions, viewportSize.height, viewportSize.width]);

  const clampZoom = useCallback(
    (value: number) => {
      return Math.min(MAX_ZOOM, Math.max(Math.min(MIN_ZOOM, getFitZoom()), value));
    },
    [getFitZoom],
  );

  const resetViewport = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const fitViewport = useCallback(() => {
    const nextZoom = getFitZoom();
    setZoom(nextZoom);
    if (fitBounds) {
      setPan({
        x: Math.round((fitBounds.offsetX || 0) * nextZoom),
        y: Math.round((fitBounds.offsetY || 0) * nextZoom),
      });
    } else {
      setPan({ x: 0, y: 0 });
    }
  }, [fitBounds, getFitZoom]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;

    const updateViewportSize = () => {
      setViewportSize({
        width: viewport.clientWidth,
        height: viewport.clientHeight,
      });
    };

    updateViewportSize();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateViewportSize) : null;
    observer?.observe(viewport);
    window.addEventListener('resize', updateViewportSize);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateViewportSize);
    };
  }, []);

  useLayoutEffect(() => {
    fitViewport();
  }, [fitViewport]);

  const beginPan = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      panPointerIdRef.current = event.pointerId;
      panStartRef.current = {
        x: event.clientX,
        y: event.clientY,
        originX: pan.x,
        originY: pan.y,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [pan.x, pan.y],
  );

  const updatePan = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (panPointerIdRef.current !== event.pointerId || !panStartRef.current) return;
    setPan({
      x: panStartRef.current.originX + (event.clientX - panStartRef.current.x),
      y: panStartRef.current.originY + (event.clientY - panStartRef.current.y),
    });
  }, []);

  const endPan = useCallback((event?: ReactPointerEvent<HTMLDivElement>) => {
    if (event && panPointerIdRef.current === event.pointerId) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore capture release failures.
      }
    }
    panPointerIdRef.current = null;
    panStartRef.current = null;
  }, []);

  const canvasStyle = useMemo(() => {
    if (!imageDimensions) return undefined;
    return {
      width: `${imageDimensions.width}px`,
      height: `${imageDimensions.height}px`,
      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
      transformOrigin: 'center center',
    };
  }, [imageDimensions, pan.x, pan.y, zoom]);

  const handleViewportWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (!imageDimensions || isWheelZoomBlocked() || panPointerIdRef.current !== null) return;
      const canvas = paintCanvasRef.current;
      if (!canvas) return;

      const direction = event.deltaY > 0 ? -0.12 : 0.12;
      const canvasRect = canvas.getBoundingClientRect();
      const renderedCenterX = canvasRect.left + canvasRect.width / 2;
      const renderedCenterY = canvasRect.top + canvasRect.height / 2;
      const pointerOffsetX = event.clientX - renderedCenterX;
      const pointerOffsetY = event.clientY - renderedCenterY;

      setZoom((current) => {
        const nextZoom = clampZoom(Number((current + direction).toFixed(3)));
        if (nextZoom === current) return current;
        const zoomRatio = nextZoom / current;

        setPan((currentPan) => ({
          x: currentPan.x + pointerOffsetX - pointerOffsetX * zoomRatio,
          y: currentPan.y + pointerOffsetY - pointerOffsetY * zoomRatio,
        }));

        return nextZoom;
      });
    },
    [clampZoom, imageDimensions, isWheelZoomBlocked, paintCanvasRef],
  );

  return {
    zoom,
    setZoom,
    viewportRef,
    panPointerIdRef,
    clampZoom,
    resetViewport,
    fitViewport,
    beginPan,
    updatePan,
    endPan,
    canvasStyle,
    handleViewportWheel,
  };
}
