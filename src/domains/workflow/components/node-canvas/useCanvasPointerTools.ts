import { type PointerEvent as ReactPointerEvent, type RefObject, useRef, useState } from 'react';
import {
  combineSelection,
  type Marquee,
  magicWandSelect,
  makeSelectionMask,
  type SelectionMode,
} from '../nodeCanvasSelection';
import { makeShape, recognizeShape, type ShapeDraft, type ShapeKind, smoothPointer } from '../nodeCanvasShapes';
import {
  type CanvasPoint,
  type CanvasRect,
  type CanvasTransform,
  dragTransform,
  drawTransformed,
  findInkBounds,
  snapCanvasMove,
  snapCanvasPoint,
  snapCanvasResize,
  type TransformHandle,
  transformBounds,
} from '../nodeCanvasTransform';
import {
  applyLayerFill,
  applyShapeDraftToLayer,
  applyTextToLayer,
  brushMidpoint,
  collectSnapTargets,
  compositeMaskedStrokePixels,
  createPixels,
  createStrokeSnapshot,
  exceedsCanvasLimits,
  getBrushPoint,
  getShapeRenderBounds,
  lassoMarquee,
  paintBrushCurve,
  renderDocument,
  sampleCanvasColorHex,
} from './canvasDocument';
import type {
  BrushPoint,
  CanvasLayer,
  CanvasSnapshot,
  GradientGuide,
  TextDraft,
  ToolMode,
  TransformSession,
  ViewMode,
} from './types';

export type TransformDragState = {
  pointerId: number;
  handle: TransformHandle;
  point: CanvasPoint;
  frame: CanvasTransform;
  snapTargets: CanvasRect[];
};

interface UseCanvasPointerToolsOptions {
  snapshot?: CanvasSnapshot;
  activeLayer?: CanvasLayer;
  isSketch: boolean;
  paintCanvasRef: RefObject<HTMLCanvasElement | null>;
  tool: ToolMode;
  isShapeTool: boolean;
  isBrushTool: boolean;
  brushSize: number;
  brushOpacity: number;
  stabilization: number;
  paintColor: string;
  onPickColor: (hex: string) => void;
  onHoverEyedropperColor: (hex: string | null) => void;
  gradientEndColor: string;
  shapeKind: ShapeKind;
  shapeStroke: number;
  shapeFill: boolean;
  shapeFillColor: string;
  selection: Marquee | null;
  setSelection: (selection: Marquee | null) => void;
  marqueeShape: Exclude<Marquee['shape'], 'mask'>;
  selectionMode: SelectionMode;
  feather: number;
  magicWandTolerance: number;
  magicWandContiguous: boolean;
  smartSnap: boolean;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  holdPan: boolean;
  zoom: number;
  isSaving: boolean;
  isImporting: boolean;
  isDrawing: boolean;
  setIsDrawing: (drawing: boolean) => void;
  setError: (error: string) => void;
  setCursorPoint: (point: { x: number; y: number } | null) => void;
  commit: (next: CanvasSnapshot) => void;
  updateLayer: (patch: Partial<CanvasLayer>, id?: string) => void;
  panPointerIdRef: RefObject<number | null>;
  beginPan: (event: ReactPointerEvent<HTMLDivElement>) => void;
  updatePan: (event: ReactPointerEvent<HTMLDivElement>) => void;
  endPan: (event?: ReactPointerEvent<HTMLDivElement>) => void;
  transformDragRef: RefObject<TransformDragState | null>;
}

export function useCanvasPointerTools({
  snapshot,
  activeLayer,
  isSketch,
  paintCanvasRef,
  tool,
  isShapeTool,
  isBrushTool,
  brushSize,
  brushOpacity,
  stabilization,
  paintColor,
  onPickColor,
  onHoverEyedropperColor,
  gradientEndColor,
  shapeKind,
  shapeStroke,
  shapeFill,
  shapeFillColor,
  selection,
  setSelection,
  marqueeShape,
  selectionMode,
  feather,
  magicWandTolerance,
  magicWandContiguous,
  smartSnap,
  viewMode,
  setViewMode,
  holdPan,
  zoom,
  isSaving,
  isImporting,
  isDrawing,
  setIsDrawing,
  setError,
  setCursorPoint,
  commit,
  updateLayer,
  panPointerIdRef,
  beginPan,
  updatePan,
  endPan,
  transformDragRef,
}: UseCanvasPointerToolsOptions) {
  const [gradientGuide, setGradientGuide] = useState<GradientGuide | null>(null);
  const [shapeDraft, setShapeDraft] = useState<ShapeDraft | null>(null);
  const [recognitionTrail, setRecognitionTrail] = useState<CanvasPoint[]>([]);
  const [transform, setTransform] = useState<TransformSession | null>(null);
  const [snapGuides, setSnapGuides] = useState<Partial<CanvasPoint>>({});
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);

  const gradientDrag = useRef<{ pointerId: number; start: CanvasPoint } | null>(null);
  const shapeGesture = useRef<{
    pointerId: number;
    start: CanvasPoint;
    points?: CanvasPoint[];
    snapTargets: CanvasRect[];
  } | null>(null);
  const maskedStroke = useRef<HTMLCanvasElement | null>(null);
  const maskedPreview = useRef<HTMLCanvasElement | null>(null);
  const selectionStart = useRef<{
    pointerId: number;
    x: number;
    y: number;
    previous: Marquee | null;
    mode: SelectionMode;
    move: boolean;
    snapTargets: CanvasRect[];
    points?: CanvasPoint[];
  } | null>(null);
  const strokeDocument = useRef<CanvasSnapshot | null>(null);
  const strokeRef = useRef<{
    pointerId: number;
    last: BrushPoint;
    midpoint: BrushPoint;
    touchesLayer: boolean;
    sampleTime: number;
  } | null>(null);

  const isBusy = isDrawing || isSaving || isImporting || Boolean(transform || shapeDraft);

  function getSnapTargets(excludeActive = false): CanvasRect[] {
    if (!smartSnap || !snapshot) return [];
    return collectSnapTargets(snapshot, excludeActive);
  }

  function alignPoint(point: CanvasPoint, targets: CanvasRect[], bypass: boolean) {
    const result = snapCanvasPoint(point, bypass ? [] : targets, 6 / zoom);
    setSnapGuides(result.guides);
    return result.point;
  }

  function transformPoint(event: ReactPointerEvent) {
    const canvas = paintCanvasRef.current;
    return canvas
      ? getBrushPoint(event.nativeEvent, canvas.getBoundingClientRect(), canvas, brushSize)
      : { x: 0, y: 0 };
  }

  function paintCurve(start: BrushPoint, control: BrushPoint, end: BrushPoint) {
    const document = strokeDocument.current;
    const layer = document?.layers.find((item) => item.id === document.activeId);
    const targetCanvas = maskedStroke.current ?? layer?.pixels;
    if (!layer || !targetCanvas) return;
    const touched = paintBrushCurve({
      layer,
      targetCanvas,
      start,
      control,
      end,
      selection,
      tool,
      paintColor,
      hasMaskedStroke: Boolean(maskedStroke.current),
    });
    if (touched && strokeRef.current) strokeRef.current.touchesLayer = true;
  }

  function appendBrushPoint(stroke: NonNullable<typeof strokeRef.current>, point: BrushPoint) {
    const midpoint = brushMidpoint(stroke.last, point);
    paintCurve(stroke.midpoint, stroke.last, midpoint);
    stroke.midpoint = midpoint;
    stroke.last = point;
  }

  function compositeMaskedStroke() {
    const next = strokeDocument.current;
    const layer = next?.layers.find((item) => item.id === next.activeId);
    const stroke = maskedStroke.current;
    const preview = maskedPreview.current;
    if (!layer || !activeLayer || !stroke || !preview) return;
    compositeMaskedStrokePixels({ layer, activeLayer, selection, stroke, preview, tool, brushOpacity });
  }

  function renderStroke() {
    if (paintCanvasRef.current && strokeDocument.current) {
      compositeMaskedStroke();
      renderDocument(paintCanvasRef.current, strokeDocument.current, isSketch);
    }
  }

  function startStroke(bounds?: CanvasRect) {
    if (!snapshot || !activeLayer || activeLayer.locked || !activeLayer.visible) return false;
    const result = createStrokeSnapshot(snapshot, activeLayer, bounds);
    if ('error' in result) {
      setError(result.error);
      return false;
    }
    strokeDocument.current = result.snapshot;
    setError('');
    return true;
  }

  function finishDrawing(event: ReactPointerEvent<HTMLDivElement>, includeEndpoint = false) {
    const stroke = strokeRef.current;
    if (!stroke || stroke.pointerId !== event.pointerId) return;

    if (!includeEndpoint) {
      maskedStroke.current = null;
      maskedPreview.current = null;
      strokeRef.current = null;
      strokeDocument.current = null;
      setIsDrawing(false);
      if (snapshot && paintCanvasRef.current) renderDocument(paintCanvasRef.current, snapshot, isSketch);
      return;
    }
    {
      const canvas = paintCanvasRef.current;
      const rect = canvas?.getBoundingClientRect();
      if (canvas && rect?.width && rect.height) {
        const endpoint = getBrushPoint(event.nativeEvent, rect, canvas, brushSize);
        if (endpoint.x !== stroke.last.x || endpoint.y !== stroke.last.y) {
          const finalPoint = { ...endpoint, radius: stroke.last.radius };
          if (stabilization) appendBrushPoint(stroke, smoothPointer(stroke.last, finalPoint, 25, stabilization));
          appendBrushPoint(stroke, finalPoint);
        }
      }
    }
    paintCurve(stroke.midpoint, stroke.last, stroke.last);
    strokeRef.current = null;
    setIsDrawing(false);
    if (stroke.touchesLayer && strokeDocument.current) {
      compositeMaskedStroke();
      commit(strokeDocument.current);
    }
    maskedStroke.current = null;
    maskedPreview.current = null;
    strokeDocument.current = null;
  }

  function commitTextDraft(draftOverride?: TextDraft | null) {
    const draft = draftOverride ?? textDraft;
    setTextDraft(null);
    if (!draft?.text.trim() || !snapshot) return;
    if (!startStroke()) return;
    const next = strokeDocument.current;
    strokeDocument.current = null;
    const layer = next?.layers.find((item) => item.id === next.activeId);
    if (!next || !layer) return;
    if (
      applyTextToLayer({
        snapshot,
        layer,
        text: draft.text,
        x: draft.x,
        y: draft.y,
        fontSize: Math.max(12, brushSize),
        paintColor,
        brushOpacity,
        selection,
      })
    ) {
      commit(next);
    }
  }

  function cancelTextDraft() {
    setTextDraft(null);
  }

  function fillLayer(start?: CanvasPoint, end?: CanvasPoint) {
    if (!snapshot || (start && end && Math.hypot(end.x - start.x, end.y - start.y) < 1) || !startStroke()) return;
    const next = strokeDocument.current;
    strokeDocument.current = null;
    const layer = next?.layers.find((item) => item.id === next.activeId);
    if (!next || !layer) return;
    if (
      applyLayerFill({
        snapshot,
        layer,
        selection,
        paintColor,
        gradientEndColor,
        start,
        end,
      })
    ) {
      commit(next);
    }
  }

  function finishGradient(event?: ReactPointerEvent<HTMLDivElement>, apply = false) {
    const drag = gradientDrag.current;
    if (!drag || (event && event.pointerId !== drag.pointerId)) return false;
    gradientDrag.current = null;
    setGradientGuide(null);
    setIsDrawing(false);
    const canvas = paintCanvasRef.current;
    if (apply && event && canvas) {
      fillLayer(drag.start, getBrushPoint(event.nativeEvent, canvas.getBoundingClientRect(), canvas, brushSize));
    }
    return true;
  }

  function updateSelection(event: ReactPointerEvent<HTMLDivElement>, finalize = false) {
    const start = selectionStart.current;
    if (!start || start.pointerId !== event.pointerId) return false;
    const canvas = paintCanvasRef.current;
    if (!canvas) return false;
    const point = getBrushPoint(event.nativeEvent, canvas.getBoundingClientRect(), canvas, brushSize);
    const aligned =
      start.move || start.points ? point : alignPoint(point, start.snapTargets, event.altKey || event.shiftKey);
    const endX = Math.round(aligned.x);
    const endY = Math.round(aligned.y);
    if (start.move && start.previous) {
      const previous = start.previous;
      const result = snapCanvasMove(
        {
          ...previous,
          x: previous.x + endX - start.x,
          y: previous.y + endY - start.y,
          angle: 0,
        },
        event.altKey ? [] : start.snapTargets,
        6 / zoom,
      );
      setSnapGuides(result.guides);
      setSelection({ ...previous, x: Math.round(result.frame.x), y: Math.round(result.frame.y) });
      return true;
    }
    let candidate: Marquee | null;
    if (start.points) {
      const last = start.points.at(-1);
      if (last?.x !== endX || last.y !== endY) start.points.push({ x: endX, y: endY });
      candidate = lassoMarquee(start.points);
    } else {
      let dx = endX - start.x;
      let dy = endY - start.y;
      if (event.shiftKey) {
        const size = Math.min(Math.abs(dx), Math.abs(dy));
        dx = Math.sign(dx) * size;
        dy = Math.sign(dy) * size;
      }
      const nextWidth = Math.abs(dx);
      const nextHeight = Math.abs(dy);
      candidate =
        nextWidth && nextHeight
          ? {
              x: start.x + Math.min(0, dx),
              y: start.y + Math.min(0, dy),
              width: nextWidth,
              height: nextHeight,
              shape: marqueeShape === 'ellipse' ? 'ellipse' : 'rectangle',
            }
          : null;
    }
    if (finalize) {
      const previous = start.previous;
      if (!candidate) {
        setSelection(start.mode === 'replace' ? null : previous);
        return true;
      }
      const padding = feather * 2;
      const left = candidate.x - padding;
      const top = candidate.y - padding;
      const right = candidate.x + candidate.width + padding;
      const bottom = candidate.y + candidate.height + padding;
      const nextWidth =
        previous && start.mode === 'add'
          ? Math.max(right, previous.x + previous.width) - Math.min(left, previous.x)
          : right - left;
      const nextHeight =
        previous && start.mode === 'add'
          ? Math.max(bottom, previous.y + previous.height) - Math.min(top, previous.y)
          : bottom - top;
      if ((feather || start.mode !== 'replace') && exceedsCanvasLimits(nextWidth, nextHeight)) {
        setError('选区尺寸过大，请缩小选区或减少羽化。');
        setSelection(previous);
        return true;
      }
      setError('');
      const next = makeSelectionMask(candidate, feather);
      if (previous && next && start.mode !== 'replace') candidate = combineSelection(previous, next, start.mode);
      else candidate = next;
    }
    setSelection(candidate);
    return true;
  }

  function finishSelection(event: ReactPointerEvent<HTMLDivElement>, apply: boolean) {
    if (selectionStart.current?.pointerId !== event.pointerId) return false;
    if (apply) updateSelection(event, true);
    else setSelection(selectionStart.current.previous);
    selectionStart.current = null;
    setSnapGuides({});
    setIsDrawing(false);
    return true;
  }

  function beginTransform() {
    if (isBusy || !activeLayer?.visible || activeLayer.locked) return;
    const bounds = findInkBounds(activeLayer.pixels);
    if (!bounds) {
      setError('当前图层没有可变换的像素。');
      return;
    }
    const source = createPixels(bounds.width, bounds.height);
    source.getContext('2d')?.drawImage(activeLayer.pixels, -bounds.x, -bounds.y);
    const frame = { ...bounds, x: bounds.x + activeLayer.x, y: bounds.y + activeLayer.y, angle: 0 };
    setViewMode('draw');
    setError('');
    setTransform({ source, initial: frame, frame });
    paintCanvasRef.current?.focus({ preventScroll: true });
  }

  function editTransform(frame: CanvasTransform) {
    setTransform((current) => current && { ...current, frame });
  }

  function endTransform(apply: boolean) {
    if (!transform) return;
    if (apply && transformDragRef.current) return;
    if (
      apply &&
      (Object.keys(transform.frame) as (keyof CanvasTransform)[]).some(
        (key) => Math.abs(transform.frame[key] - transform.initial[key]) > 1e-6,
      )
    ) {
      const { x, y, width: nextWidth, height: nextHeight } = transformBounds(transform.frame);
      if (exceedsCanvasLimits(nextWidth, nextHeight)) {
        setError('变换后的图层超出尺寸限制，请缩小后再应用。');
        return;
      }
      const pixels = createPixels(nextWidth, nextHeight);
      const context = pixels.getContext('2d');
      if (!context) return;
      drawTransformed(context, transform.source, {
        ...transform.frame,
        x: transform.frame.x - x,
        y: transform.frame.y - y,
      });
      updateLayer({ pixels, x, y });
    }
    transformDragRef.current = null;
    setSnapGuides({});
    setTransform(null);
    setError('');
  }

  function endShape(apply: boolean) {
    if (apply && (shapeGesture.current || transformDragRef.current || !shapeDraft)) return;
    if (apply && shapeDraft) {
      const bounds = getShapeRenderBounds(shapeDraft, shapeStroke);
      if (!startStroke(bounds)) return;
      const next = strokeDocument.current;
      strokeDocument.current = null;
      const layer = next?.layers.find((item) => item.id === next.activeId);
      if (!next || !layer) return;
      if (
        applyShapeDraftToLayer({
          layer,
          shapeDraft,
          bounds,
          shapeStroke,
          shapeFill,
          shapeFillColor,
          paintColor,
          selection,
        })
      ) {
        commit(next);
      }
    }
    shapeGesture.current = null;
    transformDragRef.current = null;
    setSnapGuides({});
    setShapeDraft(null);
    setRecognitionTrail([]);
    setIsDrawing(false);
    setError('');
  }

  function moveShapeGesture(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = shapeGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return false;
    const point = transformPoint(event);
    if (gesture.points) {
      const last = gesture.points[gesture.points.length - 1];
      if (gesture.points.length < 2048 && Math.hypot(last.x - point.x, last.y - point.y) >= 1) {
        gesture.points.push(point);
        setRecognitionTrail([...gesture.points]);
      }
    } else {
      const end = alignPoint(point, gesture.snapTargets, event.altKey || event.shiftKey);
      setShapeDraft(makeShape(shapeKind, gesture.start, end, event.shiftKey));
    }
    return true;
  }

  function finishShapeGesture(event: ReactPointerEvent<HTMLDivElement>, apply: boolean) {
    const gesture = shapeGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return false;
    if (!apply) endShape(false);
    else {
      moveShapeGesture(event);
      const end = transformPoint(event);
      if (gesture.points && gesture.points.length > 1) setShapeDraft(recognizeShape(gesture.points));
      else if (Math.hypot(end.x - gesture.start.x, end.y - gesture.start.y) < 1) setShapeDraft(null);
      shapeGesture.current = null;
      setSnapGuides({});
      setRecognitionTrail([]);
      setIsDrawing(false);
    }
    return true;
  }

  function editFrame(frame: CanvasTransform) {
    if (shapeDraft) setShapeDraft({ ...shapeDraft, frame });
    else editTransform(frame);
  }

  function updateTransformDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = transformDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = transformPoint(event);
    if (!smartSnap || event.altKey || drag.handle === 'rotate') {
      setSnapGuides({});
      editFrame(dragTransform(drag.frame, drag.handle, drag.point, point, event.shiftKey));
      return;
    }
    const result =
      drag.handle === 'move'
        ? snapCanvasMove(dragTransform(drag.frame, drag.handle, drag.point, point, false), drag.snapTargets, 6 / zoom)
        : snapCanvasResize(drag.frame, drag.handle, drag.point, point, event.shiftKey, drag.snapTargets, 6 / zoom);
    setSnapGuides(result.guides);
    editFrame(result.frame);
  }

  function finishTransformDrag(event: ReactPointerEvent<HTMLDivElement>, apply: boolean) {
    const drag = transformDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (apply) updateTransformDrag(event);
    else editFrame(drag.frame);
    transformDragRef.current = null;
    setSnapGuides({});
  }

  const editFrameBounds = shapeDraft?.frame ?? transform?.frame;

  function handleTransformFramePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!editFrameBounds || event.button !== 0 || transformDragRef.current || shapeGesture.current) return;
    event.stopPropagation();
    const handle = (event.target as HTMLElement).dataset.handle as TransformHandle | undefined;
    event.preventDefault();
    transformDragRef.current = {
      pointerId: event.pointerId,
      handle: handle ?? 'move',
      point: transformPoint(event),
      frame: editFrameBounds,
      snapTargets: handle === 'rotate' ? [] : getSnapTargets(Boolean(transform)),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleViewportPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (
      !paintCanvasRef.current ||
      isDrawing ||
      isSaving ||
      isImporting ||
      strokeRef.current ||
      selectionStart.current ||
      panPointerIdRef.current !== null
    )
      return;
    const shouldPan = event.button === 1 || (event.button === 0 && (viewMode === 'pan' || holdPan));
    if (shouldPan) {
      event.preventDefault();
      beginPan(event);
      return;
    }
    if (event.button !== 0 || transform || shapeDraft) return;
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    const point = getBrushPoint(event.nativeEvent, rect, canvas, brushSize);
    if (tool === 'eyedropper') {
      const hex = sampleCanvasColorHex(canvas, point.x, point.y);
      if (hex) {
        setError('');
        onHoverEyedropperColor(hex);
        onPickColor(hex);
      } else {
        setError('当前位置为透明像素，请点击有颜色的区域吸色。');
      }
      return;
    }
    if (tool === 'text') {
      if (!activeLayer?.visible || activeLayer.locked) {
        setError('请选择可见且未锁定的图层。');
        return;
      }
      setError('');
      if (textDraft?.text.trim()) {
        commitTextDraft(textDraft);
      }
      setTextDraft({
        x: Math.max(0, Math.min(canvas.width - 16, Math.round(point.x))),
        y: Math.max(0, Math.min(canvas.height - 16, Math.round(point.y))),
        text: '',
      });
      return;
    }
    if (isShapeTool) {
      if (!activeLayer?.visible || activeLayer.locked) {
        setError('请选择可见且未锁定的图层。');
        return;
      }
      setError('');
      const snapTargets = tool === 'recognize' ? [] : getSnapTargets();
      shapeGesture.current = {
        pointerId: event.pointerId,
        start: alignPoint(point, snapTargets, event.altKey),
        snapTargets,
        points: tool === 'recognize' ? [point] : undefined,
      };
      if (tool === 'recognize') setRecognitionTrail([point]);
      setIsDrawing(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (tool === 'magic-wand') {
      const ctx = canvas.getContext('2d');
      if (!ctx || canvas.width < 1 || canvas.height < 1) return;
      const sx = Math.floor(point.x);
      const sy = Math.floor(point.y);
      if (sx < 0 || sx >= canvas.width || sy < 0 || sy >= canvas.height) return;
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const rawMask = magicWandSelect(imageData, sx, sy, magicWandTolerance, magicWandContiguous);
      if (!rawMask) {
        if (selectionMode === 'replace') setSelection(null);
        return;
      }
      setError('');
      const feathered = feather > 0 ? makeSelectionMask(rawMask, feather) : rawMask;
      const next =
        selection && feathered && selectionMode !== 'replace'
          ? combineSelection(selection, feathered, selectionMode)
          : feathered;
      setSelection(next);
      return;
    }
    if (tool === 'selection') {
      const nx = selection ? (point.x - selection.x) / selection.width : -1;
      const ny = selection ? (point.y - selection.y) / selection.height : -1;
      const move = Boolean(
        selection &&
          selectionMode === 'replace' &&
          selection.shape !== 'mask' &&
          selection.shape !== 'lasso' &&
          marqueeShape !== 'lasso' &&
          !event.shiftKey &&
          (selection.shape === 'ellipse'
            ? (nx - 0.5) ** 2 + (ny - 0.5) ** 2 <= 0.25
            : nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1),
      );
      const snapTargets = marqueeShape === 'lasso' ? [] : getSnapTargets();
      const start = move ? point : alignPoint(point, snapTargets, event.altKey);
      const x = Math.round(start.x);
      const y = Math.round(start.y);
      selectionStart.current = {
        pointerId: event.pointerId,
        x,
        y,
        points: marqueeShape === 'lasso' ? [{ x, y }] : undefined,
        previous: selection,
        mode: selectionMode,
        move,
        snapTargets,
      };
      if (!move) setSelection(null);
      setIsDrawing(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (tool === 'fill' || tool === 'gradient') {
      if (!activeLayer?.visible || activeLayer.locked) return;
      if (tool === 'fill') {
        fillLayer();
      } else {
        gradientDrag.current = { pointerId: event.pointerId, start: point };
        setGradientGuide({ start: point, end: point });
        setIsDrawing(true);
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      return;
    }
    if (!startStroke()) return;
    if (selection?.shape === 'mask' || brushOpacity < 100) {
      const document = strokeDocument.current;
      const layer = document?.layers.find((item) => item.id === document.activeId);
      if (layer) {
        maskedStroke.current = createPixels(layer.pixels.width, layer.pixels.height);
        maskedPreview.current = createPixels(layer.pixels.width, layer.pixels.height);
      }
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    strokeRef.current = {
      pointerId: event.pointerId,
      last: point,
      midpoint: point,
      touchesLayer: false,
      sampleTime: event.timeStamp,
    };
    setIsDrawing(true);
    setCursorPoint(point);
    paintCurve(point, point, point);
    renderStroke();
  }

  function handleViewportPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (panPointerIdRef.current === event.pointerId) {
      updatePan(event);
      return;
    }
    if (moveShapeGesture(event)) return;
    if (updateSelection(event) || selectionStart.current) return;
    if (transform) return;
    const stroke = strokeRef.current;
    if (stroke && stroke.pointerId !== event.pointerId) return;
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nativeEvent = event.nativeEvent;
    const drag = gradientDrag.current;
    if (drag) {
      if (drag.pointerId === event.pointerId) {
        setGradientGuide({ start: drag.start, end: getBrushPoint(nativeEvent, rect, canvas, brushSize) });
      }
      return;
    }
    if (tool === 'eyedropper' && viewMode === 'draw' && !holdPan) {
      const point = getBrushPoint(nativeEvent, rect, canvas, brushSize);
      onHoverEyedropperColor(sampleCanvasColorHex(canvas, point.x, point.y));
      return;
    }
    if (!isBrushTool) return;
    setCursorPoint(getBrushPoint(nativeEvent, rect, canvas, brushSize));
    if (!stroke) return;
    const samples = nativeEvent.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [nativeEvent]) {
      const point = getBrushPoint(sample, rect, canvas, brushSize);
      appendBrushPoint(stroke, smoothPointer(stroke.last, point, sample.timeStamp - stroke.sampleTime, stabilization));
      stroke.sampleTime = sample.timeStamp;
    }
    renderStroke();
  }

  function handleViewportPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (panPointerIdRef.current === event.pointerId) endPan(event);
    else if (!finishShapeGesture(event, true) && !finishGradient(event, true) && !finishSelection(event, true))
      finishDrawing(event, true);
  }

  function handleViewportPointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    if (panPointerIdRef.current === event.pointerId) endPan(event);
    else if (!finishShapeGesture(event, false) && !finishGradient(event) && !finishSelection(event, false))
      finishDrawing(event);
  }

  function handleViewportLostPointerCapture(event: ReactPointerEvent<HTMLDivElement>) {
    if (panPointerIdRef.current === event.pointerId) endPan();
    else if (!finishShapeGesture(event, false) && !finishGradient(event) && !finishSelection(event, false))
      finishDrawing(event);
  }

  return {
    gradientGuide,
    shapeDraft,
    setShapeDraft,
    recognitionTrail,
    transform,
    snapGuides,
    textDraft,
    setTextDraft,
    commitTextDraft,
    cancelTextDraft,
    editFrameBounds,
    hasShapeGesture: () => Boolean(shapeGesture.current),
    fillLayer,
    finishGradient,
    beginTransform,
    editTransform,
    endTransform,
    endShape,
    editFrame,
    handleViewportPointerDown,
    handleViewportPointerMove,
    handleViewportPointerUp,
    handleViewportPointerCancel,
    handleViewportLostPointerCapture,
    handleTransformFramePointerDown,
    handleTransformFramePointerMove: updateTransformDrag,
    handleTransformFramePointerUp: (event: ReactPointerEvent<HTMLDivElement>) => finishTransformDrag(event, true),
    handleTransformFramePointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => finishTransformDrag(event, false),
    handleTransformFrameLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) =>
      finishTransformDrag(event, false),
  };
}
