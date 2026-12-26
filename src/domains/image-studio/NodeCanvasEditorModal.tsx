import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowLeft,
  CircleHalf,
  Columns,
  Copy,
  CornersOut,
  Eye,
  PaintBrush,
  SlidersHorizontal,
  Sparkle,
  SplitHorizontal,
  Square,
} from '@phosphor-icons/react';
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useWorkflowConfirm } from '@/domains/workflow/components/WorkflowConfirmDialog';
import {
  isolateWorkflowModalKey,
  stopWorkflowModalEvent,
  useWorkflowModalIsolation,
  workflowModalPointerBoundary,
} from '@/domains/workflow/components/workflowModalIsolation';
import { loadWorkflowImage } from '@/domains/workflow/lib/browserImage';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { Button } from '@/ui/FormPrimitives';
import { ModalSurface } from '@/ui/ModalSurface';
import { AiEditStudioBar, OutpaintInspectorPanel } from './node-canvas/AiEditStudioBar';
import { ColorGradingPanel, type ReferenceTransferState } from './node-canvas/ColorGradingPanel';
import {
  computeOutpaintExpandForRatio,
  createPixels,
  encodeCanvasPng,
  formatCanvasEditorError,
  hasMaskPaintPixels,
  MASK_LAYER_NAME,
  renderActiveLayerExport,
  renderDocument,
  renderInpaintImageAndMask,
  renderInpaintingMaskExport,
  renderOutpaintCanvasAndMask,
} from './node-canvas/canvasDocument';
import {
  consumePendingFileProject,
  normalizeCanvasProjectKey,
  registerPendingFileProject,
  saveCanvasProject,
  serializeCanvasSnapshot,
} from './node-canvas/canvasProjectStorage';
import {
  applyClippingOverlay,
  applyColorGradingToCanvas,
  applyColorGradingToImageData,
  applyReferenceColorTransfer,
  type ColorGradingParams,
  type ColorTransferStats,
  cloneColorGradingParams,
  computeAutoToneParams,
  computeColorTransferStats,
  computeHistogram,
  computeWhiteBalanceFromSample,
  DEFAULT_COLOR_GRADING,
  type HistogramData,
  isDefaultColorGrading,
} from './node-canvas/colorGrading';
import type { ColorGradingWorkerRequest, ColorGradingWorkerResponse } from './node-canvas/colorGradingWorker';
import { applyCubeLutToImageData, type CubeLutState, parseCubeLut } from './node-canvas/cubeLut';
import { NodeCanvasInspector } from './node-canvas/NodeCanvasInspector';
import { NodeCanvasOptionsBar } from './node-canvas/NodeCanvasOptionsBar';
import { NodeCanvasStage } from './node-canvas/NodeCanvasStage';
import { NodeCanvasToolbar } from './node-canvas/NodeCanvasToolbar';
import {
  type CanvasSnapshot,
  type CompareMode,
  DEFAULT_BRUSH_OPACITY,
  DEFAULT_BRUSH_SIZE,
  MAX_BRUSH_SIZE,
  MIN_BRUSH_SIZE,
  type NodeCanvasEditorModalProps,
  type OutpaintExpand,
  type StudioTab,
  type ToolMode,
  type ViewMode,
} from './node-canvas/types';
import { useCanvasDocumentState } from './node-canvas/useCanvasDocumentState';
import { type TransformDragState, useCanvasPointerTools } from './node-canvas/useCanvasPointerTools';
import { useCanvasViewport } from './node-canvas/useCanvasViewport';
import { invertSelectionMask, type Marquee, type SelectionMode } from './nodeCanvasSelection';
import type { ShapeKind } from './nodeCanvasShapes';
import { findInkBounds } from './nodeCanvasTransform';
import './NodeCanvasEditorModal.css';

const ZERO_OUTPAINT_EXPAND: OutpaintExpand = { top: 0, right: 0, bottom: 0, left: 0 };

const STUDIO_TABS: ReadonlyArray<{ id: StudioTab; label: string }> = [
  { id: 'draw', label: '绘制与合成' },
  { id: 'color', label: '专业调色' },
  { id: 'inpaint', label: '局部重绘' },
  { id: 'outpaint', label: '自由扩图' },
];

function stepBrushSize(current: number, direction: -1 | 1): number {
  const step = current <= 10 ? 1 : current <= 40 ? 2 : current <= 100 ? 5 : 10;
  return Math.max(MIN_BRUSH_SIZE, Math.min(MAX_BRUSH_SIZE, current + direction * step));
}

export function NodeCanvasEditorModal({
  src,
  imageChoices,
  initialImageIndex = 0,
  initialLayers,
  initialStudioTab = 'draw',
  initialInpaintTaskMode = 'inpaint',
  theme,
  nodeLabel = '画板',
  onClose,
  onSavePaint,
  onSaveAsNewNode,
  onExportLayer,
  onRunAiEdit,
}: NodeCanvasEditorModalProps) {
  const confirm = useWorkflowConfirm();
  const hasInitialLayers = Boolean(initialLayers && initialLayers.length > 0);
  const selectableImages = !hasInitialLayers && imageChoices && imageChoices.length > 1 ? imageChoices : null;
  const [selectedImageIdx, setSelectedImageIdx] = useState(() =>
    selectableImages ? Math.max(0, Math.min(selectableImages.length - 1, initialImageIndex)) : 0,
  );
  const activeSrc = selectableImages ? selectableImages[selectedImageIdx]?.src : src;
  const isSketch = activeSrc === undefined && !hasInitialLayers;
  const stageSrc = activeSrc ?? initialLayers?.[0]?.src;
  const [studioTab, setStudioTab] = useState<StudioTab>(initialStudioTab);
  const [tool, setTool] = useState<ToolMode>('brush');
  const [brushSize, setBrushSize] = useState(DEFAULT_BRUSH_SIZE);
  const [brushOpacity, setBrushOpacity] = useState(DEFAULT_BRUSH_OPACITY);
  const [gradientEndColor, setGradientEndColor] = useState('#ffffff');
  const [stabilization, setStabilization] = useState(25);
  const [shapeKind, setShapeKind] = useState<ShapeKind>('rectangle');
  const [shapeStroke, setShapeStroke] = useState(4);
  const [shapeFill, setShapeFill] = useState(false);
  const [shapeFillColor, setShapeFillColor] = useState('#ffffff');
  const isShapeTool = tool === 'shape' || tool === 'recognize';
  const isBrushTool = tool === 'brush' || tool === 'eraser';
  const [paintColor, setPaintColor] = useState(isSketch ? '#222222' : '#ff375f');
  const [eyedropperHoverColor, setEyedropperHoverColor] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isRunningAiEdit, setIsRunningAiEdit] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | { message: string; detail: string }>('');
  const errorMessage = typeof error === 'string' ? error : error.message;
  const errorDetail = typeof error === 'string' ? undefined : error.detail;
  const [isDrawing, setIsDrawing] = useState(false);
  const [selection, setSelection] = useState<Marquee | null>(null);
  const [marqueeShape, setMarqueeShape] = useState<Exclude<Marquee['shape'], 'mask'>>('rectangle');
  const [smartSnap, setSmartSnap] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [holdPan, setHoldPan] = useState(false);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('replace');
  const [feather, setFeather] = useState(0);
  const [magicWandTolerance, setMagicWandTolerance] = useState(28);
  const [magicWandContiguous, setMagicWandContiguous] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('draw');
  const [cursorPoint, setCursorPoint] = useState<{ x: number; y: number } | null>(null);
  const [showBrushSizePreview, setShowBrushSizePreview] = useState(false);

  const [colorParams, setColorParams] = useState<ColorGradingParams>(() =>
    cloneColorGradingParams(DEFAULT_COLOR_GRADING),
  );
  const [activePresetId, setActivePresetId] = useState<string | null>('original');
  const [referenceTransfer, setReferenceTransfer] = useState<ReferenceTransferState | null>(null);
  const [cubeLut, setCubeLut] = useState<CubeLutState | null>(null);
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [showClipHigh, setShowClipHigh] = useState(false);
  const [showClipLow, setShowClipLow] = useState(false);
  const [wbPickerActive, setWbPickerActive] = useState(false);
  const [compareMode, setCompareMode] = useState<CompareMode>('single');
  const [compareSplit, setCompareSplit] = useState(0.5);
  const [comparingOriginal, setComparingOriginal] = useState(false);
  const [inpaintTaskMode, setInpaintTaskMode] = useState<'inpaint' | 'erase'>(initialInpaintTaskMode);
  const [aiPrompt, setAiPrompt] = useState('');
  const [outpaintRatio, setOutpaintRatio] = useState<string>('自由');
  const [outpaintExpand, setOutpaintExpand] = useState<OutpaintExpand>(ZERO_OUTPAINT_EXPAND);

  const dirtyRef = useRef(false);
  const confirmingClose = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const paintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const transformDragRef = useRef<TransformDragState | null>(null);
  const brushPreviewTimerRef = useRef<number | null>(null);
  const previousDrawToolRef = useRef<ToolMode>('brush');
  const inpaintPreparedForTabRef = useRef(false);
  const refPreviewUrlRef = useRef<string | null>(null);
  const gradingRafRef = useRef<number | null>(null);
  const gradingFullTimerRef = useRef<number | null>(null);
  const gradingWorkerRef = useRef<Worker | null>(null);
  const gradingJobIdRef = useRef(0);
  const gradingPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const gradingBaseRef = useRef<{
    snapshot: CanvasSnapshot;
    isSketch: boolean;
    width: number;
    height: number;
    pixels: Uint8ClampedArray;
    preview: {
      width: number;
      height: number;
      pixels: Uint8ClampedArray;
    } | null;
    stats: ColorTransferStats | null;
  } | null>(null);

  const brushCursorColor = tool === 'eraser' ? '#ffffff' : paintColor;

  const {
    history,
    snapshot,
    activeLayer,
    imageDimensions,
    isDirty,
    restoredLayerCount,
    setSavedSnapshot,
    commit,
    stepHistory,
    updateLayer,
    addEmptyLayer,
    reorderLayer,
    deleteLayer,
    duplicateLayer,
    importLayer,
    clearLayer,
    keepSelectionOnly,
    flipDocument,
    rotateDocument,
    resizeCanvas,
    resizeImage,
    resizeActiveLayer,
    cropToSelection,
    activateLayer,
    dropLayer,
    mergeDown,
    flattenAllLayers,
    applyPixelFilterToActiveLayer,
    applyPixelFilterToAllLayers,
    ensureMaskLayer,
    clearMaskLayer,
  } = useCanvasDocumentState({
    src: activeSrc,
    initialLayers,
    isSketch,
    selection,
    setSelection,
    setCursorPoint,
    setError,
    setIsImporting,
  });

  const isWheelZoomBlocked = useCallback(() => isDrawing || Boolean(transformDragRef.current), [isDrawing]);

  const outpaintFitBounds = useMemo(() => {
    if (studioTab !== 'outpaint' || !imageDimensions) return null;
    const totalW = imageDimensions.width + outpaintExpand.left + outpaintExpand.right;
    const totalH = imageDimensions.height + outpaintExpand.top + outpaintExpand.bottom;
    return {
      width: totalW,
      height: totalH,
      offsetX: (outpaintExpand.left - outpaintExpand.right) / 2,
      offsetY: (outpaintExpand.top - outpaintExpand.bottom) / 2,
    };
  }, [
    imageDimensions,
    outpaintExpand.bottom,
    outpaintExpand.left,
    outpaintExpand.right,
    outpaintExpand.top,
    studioTab,
  ]);

  const {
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
  } = useCanvasViewport({
    imageDimensions,
    fitBounds: outpaintFitBounds,
    paintCanvasRef,
    isWheelZoomBlocked,
  });

  const handlePickColor = useCallback((hex: string) => {
    setPaintColor(hex);
    setExportMessage(`已吸取颜色 ${hex.toUpperCase()}`);
    const returnTool = previousDrawToolRef.current === 'eyedropper' ? 'brush' : previousDrawToolRef.current;
    setTool(returnTool);
    setEyedropperHoverColor(null);
  }, []);

  const {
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
    hasShapeGesture,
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
    handleTransformFramePointerMove,
    handleTransformFramePointerUp,
    handleTransformFramePointerCancel,
    handleTransformFrameLostPointerCapture,
  } = useCanvasPointerTools({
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
    onPickColor: handlePickColor,
    onHoverEyedropperColor: setEyedropperHoverColor,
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
  });

  const selectionOverlapsCanvas = Boolean(
    selection &&
      snapshot &&
      selection.x < snapshot.width &&
      selection.y < snapshot.height &&
      selection.x + selection.width > 0 &&
      selection.y + selection.height > 0,
  );
  const isBusy = isDrawing || isSaving || isRunningAiEdit || isImporting || Boolean(transform || shapeDraft);
  const canExportMask = useMemo(
    () => Boolean(snapshot && !isBusy && hasMaskPaintPixels(snapshot, isSketch)),
    [isBusy, isSketch, snapshot],
  );
  const hasInpaintMaskPixels = useMemo(() => {
    if (!snapshot) return false;
    const explicitMask = snapshot.layers.find((layer) => layer.name === MASK_LAYER_NAME);
    if (explicitMask) return findInkBounds(explicitMask.pixels) !== null;
    return hasMaskPaintPixels(snapshot, isSketch);
  }, [isSketch, snapshot]);
  const hasActiveOutpaint =
    studioTab === 'outpaint' &&
    outpaintExpand.top + outpaintExpand.right + outpaintExpand.bottom + outpaintExpand.left > 0;
  const stageCanvasStyle = useMemo<CSSProperties | undefined>(() => {
    if (!canvasStyle) return undefined;
    if (!hasActiveOutpaint) return canvasStyle;
    return {
      ...canvasStyle,
      '--outpaint-top': `${outpaintExpand.top}px`,
      '--outpaint-right': `${outpaintExpand.right}px`,
      '--outpaint-bottom': `${outpaintExpand.bottom}px`,
      '--outpaint-left': `${outpaintExpand.left}px`,
      '--outpaint-stroke': `${Math.max(1.25, 2 / Math.max(0.2, zoom))}px`,
    } as CSSProperties;
  }, [canvasStyle, hasActiveOutpaint, outpaintExpand, zoom]);

  const handleClose = useCallback(async () => {
    if (isSaving || isRunningAiEdit || isImporting || confirmingClose.current) return;
    if (dirtyRef.current) {
      confirmingClose.current = true;
      const confirmed = await confirm({
        title: '关闭画板？',
        message: '当前画板还有未保存修改，关闭后这些修改会被丢弃。',
        confirmText: '关闭',
        cancelText: '继续编辑',
        tone: 'danger',
      });
      confirmingClose.current = false;
      if (!confirmed) return;
    }
    onClose();
  }, [confirm, isImporting, isRunningAiEdit, isSaving, onClose]);

  const hasPendingColorGrading = useMemo(
    () =>
      !isDefaultColorGrading(colorParams) ||
      Boolean(referenceTransfer && referenceTransfer.strength > 0) ||
      Boolean(cubeLut && cubeLut.strength > 0),
    [colorParams, cubeLut, referenceTransfer],
  );
  const hasUnsavedChanges = isDirty || (studioTab === 'color' && hasPendingColorGrading);

  useEffect(() => {
    if (studioTab !== 'color') {
      setWbPickerActive(false);
      setCompareMode('single');
    }
  }, [studioTab]);

  useEffect(() => {
    dirtyRef.current = hasUnsavedChanges;
  }, [hasUnsavedChanges]);

  useEffect(() => {
    return () => {
      if (brushPreviewTimerRef.current !== null) window.clearTimeout(brushPreviewTimerRef.current);
      if (gradingRafRef.current !== null) window.cancelAnimationFrame(gradingRafRef.current);
      if (refPreviewUrlRef.current) {
        URL.revokeObjectURL(refPreviewUrlRef.current);
        refPreviewUrlRef.current = null;
      }
    };
  }, []);

  useWorkflowModalIsolation(dialogRef);

  useEffect(() => {
    if (!menuOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menuOpen]);

  useEffect(() => {
    const blur = () => setHoldPan(false);
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, []);

  useEffect(() => {
    if (studioTab !== 'inpaint') {
      inpaintPreparedForTabRef.current = false;
      return;
    }
    if (!snapshot || inpaintPreparedForTabRef.current) return;
    inpaintPreparedForTabRef.current = true;
    ensureMaskLayer();
    setTool('brush');
    setViewMode('draw');
    setPaintColor('#ff375f');
    setBrushOpacity(100);
  }, [ensureMaskLayer, snapshot, studioTab]);

  useLayoutEffect(() => {
    const canvas = paintCanvasRef.current;
    if (!canvas || !snapshot) return;
    renderDocument(canvas, snapshot, isSketch, transform);
    gradingBaseRef.current = null;
    if (originalCanvasRef.current && studioTab === 'color' && compareMode !== 'single') {
      renderDocument(originalCanvasRef.current, snapshot, isSketch, null);
    }
  }, [compareMode, isSketch, snapshot, studioTab, transform]);

  useEffect(() => {
    return () => {
      if (gradingFullTimerRef.current !== null) {
        window.clearTimeout(gradingFullTimerRef.current);
        gradingFullTimerRef.current = null;
      }
      if (gradingWorkerRef.current) {
        gradingWorkerRef.current.terminate();
        gradingWorkerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const canvas = paintCanvasRef.current;
    if (!canvas || !snapshot || transform) return;

    const hasRefTransfer = Boolean(referenceTransfer && referenceTransfer.strength > 0);
    const hasCubeLut = Boolean(cubeLut && cubeLut.strength > 0);
    const hasGrading = !isDefaultColorGrading(colorParams);
    const hasClipping = showClipHigh || showClipLow;

    const clearPendingTimers = () => {
      if (gradingRafRef.current !== null) {
        window.cancelAnimationFrame(gradingRafRef.current);
        gradingRafRef.current = null;
      }
      if (gradingFullTimerRef.current !== null) {
        window.clearTimeout(gradingFullTimerRef.current);
        gradingFullTimerRef.current = null;
      }
    };

    if (studioTab !== 'color') {
      clearPendingTimers();
      gradingJobIdRef.current += 1;
      renderDocument(canvas, snapshot, isSketch, transform);
      return;
    }

    clearPendingTimers();

    const paintBufferToCanvas = (
      targetCanvas: HTMLCanvasElement,
      pixels: Uint8ClampedArray,
      srcWidth: number,
      srcHeight: number,
    ) => {
      const ctx = targetCanvas.getContext('2d');
      if (!ctx) return;
      const imageData = new ImageData(new Uint8ClampedArray(pixels), srcWidth, srcHeight);
      if (srcWidth === targetCanvas.width && srcHeight === targetCanvas.height) {
        ctx.putImageData(imageData, 0, 0);
        return;
      }
      const scratch = gradingPreviewCanvasRef.current ?? document.createElement('canvas');
      gradingPreviewCanvasRef.current = scratch;
      if (scratch.width !== srcWidth) scratch.width = srcWidth;
      if (scratch.height !== srcHeight) scratch.height = srcHeight;
      const scratchCtx = scratch.getContext('2d');
      if (!scratchCtx) return;
      scratchCtx.putImageData(imageData, 0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'medium';
      ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
      ctx.drawImage(scratch, 0, 0, targetCanvas.width, targetCanvas.height);
      ctx.restore();
    };

    const getOrCreateWorker = (): Worker | null => {
      if (typeof Worker === 'undefined') return null;
      if (gradingWorkerRef.current) return gradingWorkerRef.current;
      try {
        const worker = new Worker(new URL('./node-canvas/colorGradingWorker.ts', import.meta.url), {
          type: 'module',
        });
        worker.onmessage = (event: MessageEvent<ColorGradingWorkerResponse>) => {
          const response = event.data;
          if (response.jobId !== gradingJobIdRef.current) return;
          const currentCanvas = paintCanvasRef.current;
          if (!currentCanvas) return;
          const gradedPixels = new Uint8ClampedArray(response.pixels);
          paintBufferToCanvas(currentCanvas, gradedPixels, response.width, response.height);
          setHistogram(response.histogram);
        };
        gradingWorkerRef.current = worker;
        return worker;
      } catch {
        return null;
      }
    };

    gradingRafRef.current = window.requestAnimationFrame(() => {
      gradingRafRef.current = null;
      const currentCanvas = paintCanvasRef.current;
      if (!currentCanvas) return;
      const context = currentCanvas.getContext('2d');
      if (!context) return;

      let base = gradingBaseRef.current;
      if (
        !base ||
        base.snapshot !== snapshot ||
        base.isSketch !== isSketch ||
        currentCanvas.width !== base.width ||
        currentCanvas.height !== base.height
      ) {
        renderDocument(currentCanvas, snapshot, isSketch, null);
        const imageData = context.getImageData(0, 0, currentCanvas.width, currentCanvas.height);
        const fullPixels = new Uint8ClampedArray(imageData.data);
        const maxEdge = Math.max(currentCanvas.width, currentCanvas.height);
        let preview: { width: number; height: number; pixels: Uint8ClampedArray } | null = null;
        if (maxEdge > 1280) {
          const scale = 1280 / maxEdge;
          const previewW = Math.max(1, Math.round(currentCanvas.width * scale));
          const previewH = Math.max(1, Math.round(currentCanvas.height * scale));
          const previewCanvas = gradingPreviewCanvasRef.current ?? document.createElement('canvas');
          gradingPreviewCanvasRef.current = previewCanvas;
          previewCanvas.width = previewW;
          previewCanvas.height = previewH;
          const previewCtx = previewCanvas.getContext('2d');
          if (previewCtx) {
            previewCtx.drawImage(currentCanvas, 0, 0, previewW, previewH);
            const previewData = previewCtx.getImageData(0, 0, previewW, previewH);
            preview = {
              width: previewW,
              height: previewH,
              pixels: new Uint8ClampedArray(previewData.data),
            };
          }
        }
        base = {
          snapshot,
          isSketch,
          width: currentCanvas.width,
          height: currentCanvas.height,
          pixels: fullPixels,
          preview,
          stats: null,
        };
        gradingBaseRef.current = base;
      }

      if (comparingOriginal) {
        gradingJobIdRef.current += 1;
        context.putImageData(new ImageData(new Uint8ClampedArray(base.pixels), base.width, base.height), 0, 0);
        setHistogram(computeHistogram(base.pixels));
        return;
      }

      if (hasRefTransfer && referenceTransfer && !base.stats) {
        base.stats = computeColorTransferStats(base.pixels);
      }

      const refTransferPayload =
        hasRefTransfer && referenceTransfer && base.stats
          ? {
              targetStats: referenceTransfer.stats,
              sourceStats: base.stats,
              strength: referenceTransfer.strength,
            }
          : null;
      const cubeLutPayload = hasCubeLut && cubeLut ? { lut: cubeLut.lut, strength: cubeLut.strength } : null;

      const worker = getOrCreateWorker();
      const dispatchJob = (
        sourcePixels: Uint8ClampedArray,
        srcWidth: number,
        srcHeight: number,
        isPreview: boolean,
      ) => {
        const jobId = ++gradingJobIdRef.current;
        if (worker) {
          const copy = new Uint8ClampedArray(sourcePixels);
          const request: ColorGradingWorkerRequest = {
            jobId,
            width: srcWidth,
            height: srcHeight,
            isPreview,
            pixels: copy.buffer,
            params: colorParams,
            hasGrading,
            refTransfer: refTransferPayload,
            cubeLut: cubeLutPayload,
            showClipHigh,
            showClipLow,
          };
          worker.postMessage(request, [copy.buffer]);
          return;
        }

        // Synchronous fallback when Web Workers are unavailable (e.g. unit test environments).
        const working = new Uint8ClampedArray(sourcePixels);
        if (refTransferPayload) {
          applyReferenceColorTransfer(
            working,
            refTransferPayload.targetStats,
            refTransferPayload.sourceStats,
            refTransferPayload.strength,
          );
        }
        if (cubeLutPayload) {
          applyCubeLutToImageData(working, cubeLutPayload.lut, cubeLutPayload.strength);
        }
        if (hasGrading) {
          applyColorGradingToImageData(working, colorParams, { width: srcWidth, height: srcHeight });
        }
        setHistogram(computeHistogram(working));
        if (hasClipping) {
          applyClippingOverlay(working, showClipHigh, showClipLow);
        }
        paintBufferToCanvas(currentCanvas, working, srcWidth, srcHeight);
      };

      if (base.preview) {
        dispatchJob(base.preview.pixels, base.preview.width, base.preview.height, true);
        gradingFullTimerRef.current = window.setTimeout(() => {
          gradingFullTimerRef.current = null;
          if (!gradingBaseRef.current || gradingBaseRef.current !== base) return;
          dispatchJob(base.pixels, base.width, base.height, false);
        }, 140);
      } else {
        dispatchJob(base.pixels, base.width, base.height, false);
      }
    });

    return () => {
      clearPendingTimers();
    };
  }, [
    colorParams,
    compareMode,
    comparingOriginal,
    cubeLut,
    isSketch,
    referenceTransfer,
    showClipHigh,
    showClipLow,
    snapshot,
    studioTab,
    transform,
  ]);

  const showBrushPreviewTemporarily = useCallback(() => {
    setShowBrushSizePreview(true);
    if (brushPreviewTimerRef.current !== null) window.clearTimeout(brushPreviewTimerRef.current);
    brushPreviewTimerRef.current = window.setTimeout(() => {
      brushPreviewTimerRef.current = null;
      setShowBrushSizePreview(false);
    }, 700);
  }, []);

  const handleBrushSizeChange = useCallback(
    (nextSize: number) => {
      setBrushSize(Math.max(MIN_BRUSH_SIZE, Math.min(MAX_BRUSH_SIZE, Math.round(nextSize))));
      showBrushPreviewTemporarily();
    },
    [showBrushPreviewTemporarily],
  );

  function handleInvertSelection() {
    if (!selection || !snapshot) return;
    setSelection(invertSelectionMask(selection, snapshot.width, snapshot.height));
  }

  function selectTool(next: ToolMode, shape?: Exclude<Marquee['shape'], 'mask'>) {
    if (textDraft && next !== 'text') {
      if (textDraft.text.trim()) commitTextDraft(textDraft);
      else cancelTextDraft();
    }
    if (next !== 'eyedropper') {
      previousDrawToolRef.current = next;
      setEyedropperHoverColor(null);
    }
    setTool(next);
    setViewMode('draw');
    if (shape) setMarqueeShape(shape);
  }

  const gradingOptions = useMemo(
    () => ({
      refTransfer: referenceTransfer ? { stats: referenceTransfer.stats, strength: referenceTransfer.strength } : null,
      cubeLut,
    }),
    [cubeLut, referenceTransfer],
  );

  const buildSnapshotForPersistence = useCallback((): CanvasSnapshot | null => {
    if (!snapshot) return null;
    if (studioTab !== 'color' || !hasPendingColorGrading) return snapshot;
    const mergedCanvas = createPixels(snapshot.width, snapshot.height);
    renderDocument(mergedCanvas, snapshot, isSketch, null);
    const gradedCanvas = applyColorGradingToCanvas(mergedCanvas, colorParams, gradingOptions);
    const layerId = `layer_graded_${Date.now()}`;
    return {
      width: snapshot.width,
      height: snapshot.height,
      activeId: layerId,
      layers: [
        {
          id: layerId,
          name: '调色合并图层',
          pixels: gradedCanvas,
          x: 0,
          y: 0,
          visible: true,
          locked: false,
          opacity: 100,
          blend: 'source-over',
        },
      ],
    };
  }, [colorParams, gradingOptions, hasPendingColorGrading, isSketch, snapshot, studioTab]);

  const exportCanvasToFile = useCallback(async () => {
    if (studioTab === 'color' && hasPendingColorGrading && snapshot) {
      const mergedCanvas = createPixels(snapshot.width, snapshot.height);
      renderDocument(mergedCanvas, snapshot, isSketch, null);
      const gradedCanvas = applyColorGradingToCanvas(mergedCanvas, colorParams, gradingOptions);
      return encodeCanvasPng(gradedCanvas, isSketch ? 'sketch.png' : 'painted-image.png');
    }
    const canvas = paintCanvasRef.current;
    if (!canvas) throw new Error('无法导出当前绘制结果，请稍后重试。');
    return encodeCanvasPng(canvas, isSketch ? 'sketch.png' : 'painted-image.png');
  }, [colorParams, gradingOptions, hasPendingColorGrading, isSketch, snapshot, studioTab]);

  const save = useCallback(
    async (closeAfterSave: boolean) => {
      if (!snapshot) return;
      try {
        setIsSaving(true);
        setError('');
        const snapshotToSave = buildSnapshotForPersistence() ?? snapshot;
        const file = await exportCanvasToFile();
        const shouldPersistProject = !isSketch || snapshotToSave.layers.length >= 2;
        if (shouldPersistProject) {
          const serialized = serializeCanvasSnapshot(snapshotToSave, {
            key: activeSrc || 'pending-canvas-project',
            backgroundMode: isSketch ? 'white' : 'transparent',
          });
          registerPendingFileProject(file, serialized);
        }
        await onSavePaint(file, activeSrc);
        if (shouldPersistProject) {
          const remaining = consumePendingFileProject(file);
          const fallbackKey = normalizeCanvasProjectKey(activeSrc || '');
          if (remaining && fallbackKey) {
            void saveCanvasProject({ ...remaining, key: fallbackKey });
          }
        }
        if (studioTab === 'color' && hasPendingColorGrading) {
          commit(snapshotToSave);
          setSavedSnapshot(snapshotToSave);
          setColorParams(cloneColorGradingParams(DEFAULT_COLOR_GRADING));
          setActivePresetId('original');
          if (refPreviewUrlRef.current) {
            URL.revokeObjectURL(refPreviewUrlRef.current);
            refPreviewUrlRef.current = null;
          }
          setReferenceTransfer(null);
        } else {
          setSavedSnapshot(snapshot);
        }
        dirtyRef.current = false;
        if (closeAfterSave) onClose();
      } catch (nextError) {
        setError(formatCanvasEditorError(nextError instanceof Error ? nextError.message : ''));
      } finally {
        setIsSaving(false);
      }
    },
    [
      activeSrc,
      buildSnapshotForPersistence,
      commit,
      exportCanvasToFile,
      hasPendingColorGrading,
      isSketch,
      onClose,
      onSavePaint,
      setSavedSnapshot,
      snapshot,
      studioTab,
    ],
  );

  async function exportActiveLayer(trim = false) {
    if (!snapshot || !activeLayer || !onExportLayer || isBusy) return;
    setMenuOpen(false);
    setIsSaving(true);
    setExportMessage('');
    setError('');
    try {
      await onExportLayer(await renderActiveLayerExport(snapshot, activeLayer, trim));
      setExportMessage('图层已添加到当前 IO 节点');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '图层导出失败，请重试。');
    } finally {
      setIsSaving(false);
    }
  }

  async function exportMask() {
    if (!snapshot || isBusy || !canExportMask) return;
    setIsSaving(true);
    setExportMessage('');
    setError('');
    try {
      const maskFile = await renderInpaintingMaskExport(snapshot, isSketch);
      if (onExportLayer) {
        await onExportLayer(maskFile);
        setExportMessage('蒙版已导出到 IO 节点');
      } else {
        await onSavePaint(maskFile);
        setExportMessage('蒙版已导出');
      }
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '蒙版导出失败，请重试。');
    } finally {
      setIsSaving(false);
    }
  }

  async function saveAsNewNode() {
    if (!snapshot || !onSaveAsNewNode || isBusy) return;
    setIsSaving(true);
    setExportMessage('');
    setError('');
    try {
      const file = await exportCanvasToFile();
      await onSaveAsNewNode(file);
      setExportMessage('已另存为新节点');
    } catch (nextError) {
      setError(formatCanvasEditorError(nextError instanceof Error ? nextError.message : ''));
    } finally {
      setIsSaving(false);
    }
  }

  const clearReferenceTransfer = useCallback(() => {
    if (refPreviewUrlRef.current) {
      URL.revokeObjectURL(refPreviewUrlRef.current);
      refPreviewUrlRef.current = null;
    }
    setReferenceTransfer(null);
  }, []);

  const resetColorGrading = useCallback(() => {
    setColorParams(cloneColorGradingParams(DEFAULT_COLOR_GRADING));
    setActivePresetId('original');
    setCubeLut(null);
    setWbPickerActive(false);
    clearReferenceTransfer();
  }, [clearReferenceTransfer]);

  async function handleUploadCubeLut(file: File) {
    setError('');
    try {
      const text = await file.text();
      const lut = parseCubeLut(text, file.name);
      setCubeLut({ lut, strength: 0.85 });
      setExportMessage(`已加载 3D LUT「${lut.name}」(${lut.size}³)`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '无法解析 .cube LUT 文件，请检查格式。');
    }
  }

  function handleAutoTone() {
    const base = gradingBaseRef.current;
    if (!base) return;
    const nextParams = computeAutoToneParams(base.pixels, colorParams);
    setColorParams(nextParams);
    setActivePresetId(null);
    setExportMessage('已自动优化影调平衡');
  }

  function handleSampleWhiteBalance(x: number, y: number) {
    const base = gradingBaseRef.current;
    if (!base) return;
    const sx = Math.max(0, Math.min(base.width - 1, Math.round(x)));
    const sy = Math.max(0, Math.min(base.height - 1, Math.round(y)));
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (let dy = -2; dy <= 2; dy += 1) {
      const py = sy + dy;
      if (py < 0 || py >= base.height) continue;
      for (let dx = -2; dx <= 2; dx += 1) {
        const px = sx + dx;
        if (px < 0 || px >= base.width) continue;
        const idx = (py * base.width + px) * 4;
        if (base.pixels[idx + 3] === 0) continue;
        rSum += base.pixels[idx];
        gSum += base.pixels[idx + 1];
        bSum += base.pixels[idx + 2];
        count += 1;
      }
    }
    if (count === 0) return;
    const wb = computeWhiteBalanceFromSample(rSum / count, gSum / count, bSum / count);
    setColorParams((prev) => ({ ...prev, temperature: wb.temperature, tint: wb.tint }));
    setActivePresetId(null);
    setWbPickerActive(false);
    setExportMessage(`已按取样点校准白平衡（色温 ${wb.temperature >= 0 ? '+' : ''}${wb.temperature}）`);
  }

  async function handleUploadReferenceImage(file: File) {
    setError('');
    const url = URL.createObjectURL(file);
    try {
      const image = await loadWorkflowImage(url);
      const naturalW = Math.max(1, image.naturalWidth || image.width);
      const naturalH = Math.max(1, image.naturalHeight || image.height);
      const scale = Math.min(1, 256 / Math.max(naturalW, naturalH));
      const sampleW = Math.max(1, Math.round(naturalW * scale));
      const sampleH = Math.max(1, Math.round(naturalH * scale));
      const sampleCanvas = createPixels(sampleW, sampleH);
      const sampleCtx = sampleCanvas.getContext('2d');
      if (!sampleCtx) throw new Error('无法分析参考图色彩。');
      sampleCtx.drawImage(image, 0, 0, sampleW, sampleH);
      const stats = computeColorTransferStats(sampleCtx.getImageData(0, 0, sampleW, sampleH).data);
      if (refPreviewUrlRef.current) URL.revokeObjectURL(refPreviewUrlRef.current);
      refPreviewUrlRef.current = url;
      setReferenceTransfer({ name: file.name, previewUrl: url, stats, strength: 0.75 });
      setExportMessage(`已提取参考图「${file.name}」的色调特征`);
    } catch (nextError) {
      URL.revokeObjectURL(url);
      setError(nextError instanceof Error ? nextError.message : '无法读取参考图，请换一张图片重试。');
    }
  }

  function handleApplyColorToActiveLayer() {
    const applied = applyPixelFilterToActiveLayer((source) =>
      applyColorGradingToCanvas(source, colorParams, gradingOptions),
    );
    if (applied) {
      resetColorGrading();
      setExportMessage('已将专业调色应用到当前图层');
    }
  }

  function handleApplyColorToMergedCanvas() {
    const applied = applyPixelFilterToAllLayers((source) =>
      applyColorGradingToCanvas(source, colorParams, gradingOptions),
    );
    if (applied) {
      resetColorGrading();
      setExportMessage('已将专业调色应用到合并画面');
    }
  }

  function handleSelectOutpaintRatio(ratio: string) {
    setOutpaintRatio(ratio);
    if (!imageDimensions) return;
    if (ratio === '自由') return;
    setOutpaintExpand(computeOutpaintExpandForRatio(imageDimensions.width, imageDimensions.height, ratio));
  }

  async function handleRunAiStudioEdit() {
    if (!snapshot || !onRunAiEdit || isBusy) return;
    setIsRunningAiEdit(true);
    setExportMessage('');
    setError('');
    try {
      if (studioTab === 'inpaint') {
        const { imageFile, maskFile } = await renderInpaintImageAndMask(snapshot, isSketch);
        await onRunAiEdit({
          taskMode: inpaintTaskMode,
          imageFile,
          maskFile,
          prompt: aiPrompt.trim(),
        });
        setExportMessage(inpaintTaskMode === 'erase' ? '已派生智能消除 AI 节点并执行' : '已派生局部重绘 AI 节点并执行');
      } else if (studioTab === 'outpaint') {
        const { paddedCanvas, maskCanvas } = renderOutpaintCanvasAndMask(snapshot, outpaintExpand, isSketch);
        const [imageFile, maskFile] = await Promise.all([
          encodeCanvasPng(paddedCanvas, 'outpaint-source.png'),
          encodeCanvasPng(maskCanvas, 'outpaint-mask.png'),
        ]);
        await onRunAiEdit({
          taskMode: 'outpaint',
          imageFile,
          maskFile,
          prompt: aiPrompt.trim(),
          ratio: outpaintRatio !== '自由' ? outpaintRatio : undefined,
        });
        setExportMessage('已派生自由扩图 AI 节点并执行');
      }
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '派生 AI 编辑节点失败，请重试。');
    } finally {
      setIsRunningAiEdit(false);
    }
  }

  function handleCanvasKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    isolateWorkflowModalKey(event);
    const target = event.target as HTMLElement | null;
    if (event.defaultPrevented || event.nativeEvent.isComposing || confirmingClose.current) return;
    if (target?.matches('input, textarea, select, [contenteditable="true"]')) return;
    const key = event.key.toLowerCase();
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && key === 's') {
      event.preventDefault();
      if (isDirty && !isBusy && snapshot) {
        void save(false);
      }
      return;
    }
    if (event.code === 'Space' && !modifier && target?.tagName !== 'BUTTON' && !transform && !isBusy) {
      event.preventDefault();
      setHoldPan(true);
      return;
    }
    if (key === 'escape') {
      if (textDraft) {
        event.preventDefault();
        cancelTextDraft();
        return;
      }
      if (shapeDraft || hasShapeGesture()) {
        event.preventDefault();
        endShape(false);
        return;
      }
      if (finishGradient()) {
        event.preventDefault();
        return;
      }
      if (isDrawing || isSaving || isImporting) return;
      event.preventDefault();
      if (transform) endTransform(false);
      else if (menuOpen) {
        setMenuOpen(false);
        menuRef.current?.querySelector('button')?.focus();
      } else if (selection) setSelection(null);
      else void handleClose();
      return;
    }
    if (shapeDraft && key === 'enter' && target?.tagName !== 'BUTTON') {
      event.preventDefault();
      endShape(true);
      return;
    }
    if (transform && key === 'enter' && target?.tagName !== 'BUTTON') {
      event.preventDefault();
      endTransform(true);
      return;
    }
    if (isBusy || !snapshot) return;
    if (modifier && ['z', 'y', 'a', 'd', 'j', 't', 'i'].includes(key)) {
      if (key === 'i') {
        if (event.shiftKey && selection) {
          event.preventDefault();
          handleInvertSelection();
        }
      } else {
        event.preventDefault();
        if (key === 'z' || key === 'y') stepHistory(key === 'z' && !event.shiftKey ? -1 : 1);
        if (key === 'a')
          setSelection({ x: 0, y: 0, width: snapshot.width, height: snapshot.height, shape: 'rectangle' });
        if (key === 'd') setSelection(null);
        if (key === 'j') duplicateLayer();
        if (key === 't') beginTransform();
      }
    } else if (!modifier && !event.altKey) {
      if (key === 'b') selectTool('brush');
      if (key === 'e') selectTool('eraser');
      if (key === 'i') selectTool('eyedropper');
      if (key === 't') selectTool('text');
      if (key === '[') {
        event.preventDefault();
        handleBrushSizeChange(stepBrushSize(brushSize, -1));
      }
      if (key === ']') {
        event.preventDefault();
        handleBrushSizeChange(stepBrushSize(brushSize, 1));
      }
      if (key === 'm') selectTool('selection', event.shiftKey ? 'ellipse' : 'rectangle');
      if (key === 'g') selectTool(event.shiftKey ? 'fill' : 'gradient');
      if (key === 'l') selectTool('selection', 'lasso');
      if (key === 'w') selectTool('magic-wand');
      if (key === 'h') setViewMode('pan');
      if ((key === 'delete' || key === 'backspace') && selection) {
        event.preventDefault();
        clearLayer();
      }
    }
  }

  if (typeof document === 'undefined') return null;

  return createPortal(
    <ModalSurface
      ariaLabel={nodeLabel}
      onClose={() => (shapeDraft || hasShapeGesture() ? endShape(false) : void handleClose())}
      size="workspace"
      rootClassName="node-canvas-editor-modal"
      panelClassName="node-canvas-editor-modal__dialog"
      panelRef={dialogRef}
      manageFocus={false}
      closeOnEscape={false}
      dialogOnPanel
      rootProps={{
        ...workflowModalPointerBoundary,
        'data-workflow-modal-overlay': '',
        ...(theme ? { 'data-theme': theme } : {}),
        onClick: stopWorkflowModalEvent,
        onMouseDown: stopWorkflowModalEvent,
      }}
      panelProps={{
        onKeyPress: stopWorkflowModalEvent,
        onPaste: stopWorkflowModalEvent,

        onKeyDown: handleCanvasKeyDown,
        onKeyUp: (event) => {
          event.stopPropagation();
          if (event.code === 'Space') setHoldPan(false);
        },
        onBlur: (event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setHoldPan(false);
        },
      }}
    >
      <header className="studio-topbar modal-inset-panel">
        <div className="studio-topbar__left">
          <button
            type="button"
            className="studio-topbar__back"
            aria-label="关闭画板"
            title="返回画布 (Esc)"
            disabled={isSaving || isRunningAiEdit || isImporting || isDrawing}
            onClick={() =>
              shapeDraft || hasShapeGesture() ? endShape(false) : transform ? endTransform(false) : void handleClose()
            }
          >
            <ArrowLeft size={14} weight="bold" />
            <span>返回</span>
          </button>
          <span className="studio-topbar__sep" aria-hidden="true" />
          <span className="studio-topbar__title" title={nodeLabel}>
            {nodeLabel}
          </span>
          {(studioTab === 'draw' || studioTab === 'inpaint' || studioTab === 'color') && (
            <div className="studio-topbar__history" role="group" aria-label="历史操作">
              <button
                type="button"
                className="studio-topbar__icon-btn"
                aria-label="撤销"
                title={`撤销（${formatPrimaryShortcut('Z')}）`}
                disabled={isBusy || history.index <= 0}
                onClick={() => stepHistory(-1)}
              >
                <ArrowCounterClockwise size={14} weight="bold" />
              </button>
              <button
                type="button"
                className="studio-topbar__icon-btn"
                aria-label="重做"
                title={`重做（${formatPrimaryShortcut('Z', true)}）`}
                disabled={isBusy || history.index >= history.entries.length - 1}
                onClick={() => stepHistory(1)}
              >
                <ArrowClockwise size={14} weight="bold" />
              </button>
            </div>
          )}
          {!(errorDetail && !snapshot) && (error || exportMessage || hasUnsavedChanges || restoredLayerCount > 0) && (
            <span
              className={`studio-topbar__status${error ? ' is-error' : hasUnsavedChanges ? ' is-dirty' : ''}`}
              role="status"
              title={errorDetail || errorMessage || exportMessage || undefined}
            >
              {errorMessage ||
                exportMessage ||
                (hasUnsavedChanges ? '未保存' : restoredLayerCount > 0 ? `已恢复 ${restoredLayerCount} 层` : '')}
            </span>
          )}
        </div>

        <div className="studio-topbar__center">
          <div className="canvas-studio-tabs" role="tablist" aria-label="画板工作模式">
            {STUDIO_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                className="canvas-studio-tabs__item"
                aria-selected={studioTab === tab.id}
                disabled={isSaving || isRunningAiEdit || isImporting}
                onClick={() => setStudioTab(tab.id)}
              >
                {tab.id === 'draw' ? (
                  <PaintBrush size={13} />
                ) : tab.id === 'color' ? (
                  <SlidersHorizontal size={13} />
                ) : tab.id === 'inpaint' ? (
                  <Sparkle size={13} />
                ) : (
                  <CornersOut size={13} />
                )}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="studio-topbar__right">
          {studioTab === 'draw' && canExportMask && (
            <Button
              small
              variant="secondary"
              title="导出黑底白字蒙版 PNG 到 IO 节点"
              onClick={() => {
                void exportMask();
              }}
              disabled={!canExportMask}
            >
              <CircleHalf size={14} /> 蒙版
            </Button>
          )}
          {onSaveAsNewNode && (studioTab === 'draw' || studioTab === 'color') && (
            <Button
              small
              variant="secondary"
              onClick={() => {
                void saveAsNewNode();
              }}
              disabled={isBusy || !snapshot}
            >
              <Copy size={14} /> 存为新节点
            </Button>
          )}
          {(studioTab === 'draw' || studioTab === 'color') && (
            <Button
              small
              onClick={() => {
                void save(true);
              }}
              disabled={isBusy || !snapshot || (isSketch && !isDirty)}
            >
              {isSaving ? '正在保存…' : isSketch ? '保存到节点' : '保存并应用'}
            </Button>
          )}
        </div>
      </header>

      <div
        className={`canvas-workspace canvas-workspace--mode-${studioTab}${hasActiveOutpaint ? ' canvas-workspace--outpaint' : ''}`}
      >
        {studioTab === 'draw' && (
          <NodeCanvasToolbar
            tool={tool}
            marqueeShape={marqueeShape}
            viewMode={viewMode}
            smartSnap={smartSnap}
            hasTransform={Boolean(transform)}
            isBusy={isBusy}
            hasSnapshot={Boolean(snapshot)}
            activeLayer={activeLayer}
            onSelectTool={selectTool}
            onTogglePanMode={() => setViewMode(viewMode === 'pan' ? 'draw' : 'pan')}
            onToggleSmartSnap={() => setSmartSnap(!smartSnap)}
            onBeginTransform={beginTransform}
          />
        )}
        <NodeCanvasStage
          src={stageSrc}
          isSketch={isSketch}
          error={errorMessage}
          errorDetail={errorDetail}
          isCanvasEditorAvailable={Boolean(snapshot)}
          isDrawing={isDrawing}
          imageDimensions={imageDimensions}
          zoom={zoom}
          onZoomOut={() => setZoom((current) => clampZoom(current - 0.15))}
          onResetViewport={resetViewport}
          onZoomIn={() => setZoom((current) => clampZoom(current + 0.15))}
          onFitViewport={fitViewport}
          viewportRef={viewportRef}
          paintCanvasRef={paintCanvasRef}
          originalCanvasRef={originalCanvasRef}
          compareMode={studioTab === 'color' ? compareMode : 'single'}
          compareSplit={compareSplit}
          onChangeCompareSplit={setCompareSplit}
          wbPickerActive={studioTab === 'color' && wbPickerActive}
          onSampleWhiteBalance={handleSampleWhiteBalance}
          canvasStyle={stageCanvasStyle}
          tool={tool}
          viewMode={viewMode}
          holdPan={holdPan}
          hasTransform={Boolean(transform)}
          isBrushTool={isBrushTool}
          cursorPoint={cursorPoint}
          showBrushSizePreview={showBrushSizePreview}
          brushSize={brushSize}
          brushOpacity={brushOpacity}
          brushCursorColor={brushCursorColor}
          selection={selection}
          gradientGuide={gradientGuide}
          recognitionTrail={recognitionTrail}
          paintColor={paintColor}
          shapeStroke={shapeStroke}
          shapeFill={shapeFill}
          shapeFillColor={shapeFillColor}
          snapGuides={snapGuides}
          editFrameBounds={editFrameBounds}
          shapeDraft={shapeDraft}
          textDraft={textDraft}
          onChangeTextDraft={setTextDraft}
          onCommitTextDraft={() => commitTextDraft()}
          onCancelTextDraft={cancelTextDraft}
          onWheel={handleViewportWheel}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerLeave={() => {
            setCursorPoint(null);
            setEyedropperHoverColor(null);
          }}
          onPointerCancel={handleViewportPointerCancel}
          onLostPointerCapture={handleViewportLostPointerCapture}
          onTransformFramePointerDown={handleTransformFramePointerDown}
          onTransformFramePointerMove={handleTransformFramePointerMove}
          onTransformFramePointerUp={handleTransformFramePointerUp}
          onTransformFramePointerCancel={handleTransformFramePointerCancel}
          onTransformFrameLostPointerCapture={handleTransformFrameLostPointerCapture}
          topFloatingHud={
            studioTab === 'color' ? (
              <div className="studio-compare-pill" role="group" aria-label="对比视图">
                <button
                  type="button"
                  className="studio-compare-pill__btn"
                  aria-pressed={compareMode === 'single'}
                  onClick={() => setCompareMode('single')}
                  title="单图视图"
                >
                  <Square size={12} weight="bold" />
                  <span>单图</span>
                </button>
                <button
                  type="button"
                  className="studio-compare-pill__btn"
                  aria-pressed={compareMode === 'split'}
                  onClick={() => setCompareMode('split')}
                  title="左右拖拽分屏对比原图与调色后"
                >
                  <SplitHorizontal size={12} weight="bold" />
                  <span>分屏</span>
                </button>
                <button
                  type="button"
                  className="studio-compare-pill__btn"
                  aria-pressed={compareMode === 'side-by-side'}
                  onClick={() => setCompareMode('side-by-side')}
                  title="原图与调色后并排对比"
                >
                  <Columns size={12} weight="bold" />
                  <span>并排</span>
                </button>
                {hasPendingColorGrading && compareMode === 'single' && (
                  <>
                    <span className="studio-compare-pill__sep" aria-hidden="true" />
                    <button
                      type="button"
                      className={`studio-compare-pill__btn${comparingOriginal ? ' is-active' : ''}`}
                      title="按住查看调色前原图"
                      onPointerDown={() => setComparingOriginal(true)}
                      onPointerUp={() => setComparingOriginal(false)}
                      onPointerLeave={() => setComparingOriginal(false)}
                      onPointerCancel={() => setComparingOriginal(false)}
                    >
                      <Eye size={12} weight="bold" />
                      <span>{comparingOriginal ? '原图' : '按住对比'}</span>
                    </button>
                  </>
                )}
              </div>
            ) : studioTab === 'draw' ? (
              <NodeCanvasOptionsBar
                tool={tool}
                viewMode={viewMode}
                isShapeTool={isShapeTool}
                isBrushTool={isBrushTool}
                isDrawing={isDrawing}
                isBusy={isBusy}
                activeLayer={activeLayer}
                shapeKind={shapeKind}
                onChangeShapeKind={setShapeKind}
                shapeDraft={shapeDraft}
                onChangeShapeDraft={setShapeDraft}
                shapeStroke={shapeStroke}
                onChangeShapeStroke={setShapeStroke}
                shapeFill={shapeFill}
                onChangeShapeFill={setShapeFill}
                shapeFillColor={shapeFillColor}
                onChangeShapeFillColor={setShapeFillColor}
                onEditFrame={editFrame}
                onEndShape={endShape}
                transform={transform}
                onEditTransform={editTransform}
                onEndTransform={endTransform}
                brushSize={brushSize}
                onChangeBrushSize={handleBrushSizeChange}
                brushOpacity={brushOpacity}
                onChangeBrushOpacity={setBrushOpacity}
                stabilization={stabilization}
                onChangeStabilization={setStabilization}
                paintColor={paintColor}
                onChangePaintColor={setPaintColor}
                eyedropperHoverColor={eyedropperHoverColor}
                gradientEndColor={gradientEndColor}
                onChangeGradientEndColor={setGradientEndColor}
                onFillLayer={() => fillLayer()}
                selection={selection}
                selectionOverlapsCanvas={selectionOverlapsCanvas}
                selectionMode={selectionMode}
                onChangeSelectionMode={setSelectionMode}
                marqueeShape={marqueeShape}
                feather={feather}
                onChangeFeather={setFeather}
                magicWandTolerance={magicWandTolerance}
                onChangeMagicWandTolerance={setMagicWandTolerance}
                magicWandContiguous={magicWandContiguous}
                onChangeMagicWandContiguous={setMagicWandContiguous}
                onInvertSelection={handleInvertSelection}
                onKeepSelectionOnly={keepSelectionOnly}
                onDuplicateLayer={duplicateLayer}
                onClearLayer={clearLayer}
                onCropToSelection={cropToSelection}
                onClearSelection={() => setSelection(null)}
              />
            ) : undefined
          }
          bottomFloatingHud={
            studioTab === 'inpaint' ? (
              <AiEditStudioBar
                mode="inpaint"
                inpaintTaskMode={inpaintTaskMode}
                onChangeInpaintTaskMode={setInpaintTaskMode}
                tool={tool}
                onSelectMaskTool={(nextTool) => {
                  if (nextTool === 'brush') setPaintColor('#ff375f');
                  selectTool(nextTool);
                }}
                brushSize={brushSize}
                onChangeBrushSize={handleBrushSizeChange}
                prompt={aiPrompt}
                onChangePrompt={setAiPrompt}
                hasMaskPixels={hasInpaintMaskPixels}
                onClearMask={clearMaskLayer}
                outpaintRatio={outpaintRatio}
                outpaintExpand={outpaintExpand}
                imageDimensions={imageDimensions}
                onSelectOutpaintRatio={handleSelectOutpaintRatio}
                onChangeOutpaintExpand={(next) => {
                  setOutpaintRatio('自由');
                  setOutpaintExpand(next);
                }}
                onResetOutpaintExpand={() => {
                  setOutpaintRatio('自由');
                  setOutpaintExpand(ZERO_OUTPAINT_EXPAND);
                }}
                canRunAiEdit={Boolean(onRunAiEdit)}
                isRunningAiEdit={isRunningAiEdit}
                disabled={isBusy}
                onRunAiEdit={() => {
                  void handleRunAiStudioEdit();
                }}
              />
            ) : undefined
          }
          filmstrip={
            selectableImages ? (
              <div className="studio-filmstrip" role="group" aria-label="切换编辑图片">
                {selectableImages.map((item, idx) => (
                  <button
                    key={`${item.src}-${idx}`}
                    type="button"
                    className="studio-filmstrip__item"
                    aria-pressed={selectedImageIdx === idx}
                    disabled={isSaving || isRunningAiEdit || isImporting}
                    title={item.label || `第 ${idx + 1} 张图`}
                    onClick={() => {
                      if (idx === selectedImageIdx) return;
                      resetColorGrading();
                      setOutpaintRatio('自由');
                      setOutpaintExpand(ZERO_OUTPAINT_EXPAND);
                      setSelectedImageIdx(idx);
                    }}
                  >
                    <img src={item.src} alt="" />
                    <span>{idx + 1}</span>
                  </button>
                ))}
              </div>
            ) : undefined
          }
          outpaintControl={
            studioTab === 'outpaint' && imageDimensions
              ? {
                  expand: outpaintExpand,
                  disabled: isBusy,
                  onChangeExpand: (next) => {
                    setOutpaintRatio('自由');
                    setOutpaintExpand(next);
                  },
                }
              : null
          }
        />
        {snapshot &&
          activeLayer &&
          imageDimensions &&
          (studioTab === 'color' ? (
            <ColorGradingPanel
              params={colorParams}
              activePresetId={activePresetId}
              onChange={(next, presetId) => {
                setColorParams(next);
                setActivePresetId(presetId ?? null);
              }}
              onReset={resetColorGrading}
              histogram={histogram}
              showClipHigh={showClipHigh}
              showClipLow={showClipLow}
              onToggleClipHigh={() => setShowClipHigh((v) => !v)}
              onToggleClipLow={() => setShowClipLow((v) => !v)}
              wbPickerActive={wbPickerActive}
              onToggleWbPicker={() => setWbPickerActive((v) => !v)}
              onAutoTone={handleAutoTone}
              cubeLut={cubeLut}
              onUploadCubeLut={handleUploadCubeLut}
              onChangeCubeLutStrength={(strength) =>
                setCubeLut((current) => (current ? { ...current, strength } : null))
              }
              onClearCubeLut={() => setCubeLut(null)}
              referenceTransfer={referenceTransfer}
              onUploadReferenceImage={handleUploadReferenceImage}
              onChangeReferenceStrength={(strength) =>
                setReferenceTransfer((current) => (current ? { ...current, strength } : null))
              }
              onClearReference={clearReferenceTransfer}
              onApplyToActiveLayer={handleApplyColorToActiveLayer}
              onApplyToMergedCanvas={handleApplyColorToMergedCanvas}
              activeLayerLocked={activeLayer.locked}
              disabled={isBusy}
            />
          ) : studioTab === 'outpaint' ? (
            <OutpaintInspectorPanel
              outpaintRatio={outpaintRatio}
              outpaintExpand={outpaintExpand}
              imageDimensions={imageDimensions}
              prompt={aiPrompt}
              onChangePrompt={setAiPrompt}
              onSelectOutpaintRatio={handleSelectOutpaintRatio}
              onChangeOutpaintExpand={(next) => {
                setOutpaintRatio('自由');
                setOutpaintExpand(next);
              }}
              onResetOutpaintExpand={() => {
                setOutpaintRatio('自由');
                setOutpaintExpand(ZERO_OUTPAINT_EXPAND);
              }}
              canRunAiEdit={Boolean(onRunAiEdit)}
              isRunningAiEdit={isRunningAiEdit}
              disabled={isBusy}
              onRunAiEdit={() => {
                void handleRunAiStudioEdit();
              }}
            />
          ) : studioTab === 'draw' ? (
            <NodeCanvasInspector
              snapshot={snapshot}
              activeLayer={activeLayer}
              imageDimensions={imageDimensions}
              isSketch={isSketch}
              isBusy={isBusy}
              selection={selection}
              hasExportLayer={Boolean(onExportLayer)}
              menuOpen={menuOpen}
              menuRef={menuRef}
              onSetMenuOpen={setMenuOpen}
              onResizeCanvas={resizeCanvas}
              onResizeImage={resizeImage}
              onResizeActiveLayer={resizeActiveLayer}
              onFlipDocument={flipDocument}
              onRotateDocument={rotateDocument}
              onBeginTransform={beginTransform}
              onDuplicateLayer={duplicateLayer}
              onExportActiveLayer={exportActiveLayer}
              onClearLayer={clearLayer}
              onReorderLayer={reorderLayer}
              onUpdateLayer={updateLayer}
              onActivateLayer={(id) => activateLayer(id, isBusy)}
              onDropLayer={(draggedId, targetId, above) => dropLayer(draggedId, targetId, above, isBusy)}
              onImportLayer={importLayer}
              onAddEmptyLayer={addEmptyLayer}
              onDeleteLayer={deleteLayer}
              onMergeDown={mergeDown}
              onFlattenLayers={flattenAllLayers}
            />
          ) : null)}
      </div>
    </ModalSurface>,
    document.body,
  );
}
