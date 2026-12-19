import { Check, CircleHalf } from '@phosphor-icons/react';
import {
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
import { DialogCloseButton, DialogFooter, DialogHeader } from '@/ui/DialogPrimitives';
import { Button } from '@/ui/FormPrimitives';
import { ModalSurface } from '@/ui/ModalSurface';
import {
  encodeCanvasPng,
  formatCanvasEditorError,
  hasMaskPaintPixels,
  renderActiveLayerExport,
  renderDocument,
  renderInpaintingMaskExport,
} from './node-canvas/canvasDocument';
import {
  consumePendingFileProject,
  normalizeCanvasProjectKey,
  registerPendingFileProject,
  saveCanvasProject,
  serializeCanvasSnapshot,
} from './node-canvas/canvasProjectStorage';
import { NodeCanvasInspector } from './node-canvas/NodeCanvasInspector';
import { NodeCanvasOptionsBar } from './node-canvas/NodeCanvasOptionsBar';
import { NodeCanvasStage } from './node-canvas/NodeCanvasStage';
import { NodeCanvasToolbar } from './node-canvas/NodeCanvasToolbar';
import {
  DEFAULT_BRUSH_OPACITY,
  DEFAULT_BRUSH_SIZE,
  MAX_BRUSH_SIZE,
  MIN_BRUSH_SIZE,
  type NodeCanvasEditorModalProps,
  type ToolMode,
  type ViewMode,
} from './node-canvas/types';
import { useCanvasDocumentState } from './node-canvas/useCanvasDocumentState';
import { type TransformDragState, useCanvasPointerTools } from './node-canvas/useCanvasPointerTools';
import { useCanvasViewport } from './node-canvas/useCanvasViewport';
import type { Marquee, SelectionMode } from './nodeCanvasSelection';
import type { ShapeKind } from './nodeCanvasShapes';
import {
  isolateWorkflowModalKey,
  stopWorkflowModalEvent,
  useWorkflowModalIsolation,
  workflowModalPointerBoundary,
} from './workflowModalIsolation';
import './NodeCanvasEditorModal.css';

function stepBrushSize(current: number, direction: -1 | 1): number {
  const step = current <= 10 ? 1 : current <= 40 ? 2 : current <= 100 ? 5 : 10;
  return Math.max(MIN_BRUSH_SIZE, Math.min(MAX_BRUSH_SIZE, current + direction * step));
}

export function NodeCanvasEditorModal({
  src,
  theme,
  nodeLabel = '画板',
  onClose,
  onSavePaint,
  onExportLayer,
}: NodeCanvasEditorModalProps) {
  const confirm = useWorkflowConfirm();
  const isSketch = src === undefined;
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
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState('');
  const [isDrawing, setIsDrawing] = useState(false);
  const [selection, setSelection] = useState<Marquee | null>(null);
  const [marqueeShape, setMarqueeShape] = useState<Exclude<Marquee['shape'], 'mask'>>('rectangle');
  const [smartSnap, setSmartSnap] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [holdPan, setHoldPan] = useState(false);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('replace');
  const [feather, setFeather] = useState(0);
  const [viewMode, setViewMode] = useState<ViewMode>('draw');
  const [cursorPoint, setCursorPoint] = useState<{ x: number; y: number } | null>(null);
  const [showBrushSizePreview, setShowBrushSizePreview] = useState(false);

  const dirtyRef = useRef(false);
  const confirmingClose = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const paintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const transformDragRef = useRef<TransformDragState | null>(null);
  const brushPreviewTimerRef = useRef<number | null>(null);
  const previousDrawToolRef = useRef<ToolMode>('brush');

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
    resizeCanvas,
    resizeImage,
    resizeActiveLayer,
    cropToSelection,
    activateLayer,
    dropLayer,
  } = useCanvasDocumentState({
    src,
    isSketch,
    selection,
    setSelection,
    setCursorPoint,
    setError,
    setIsImporting,
  });

  const isWheelZoomBlocked = useCallback(() => isDrawing || Boolean(transformDragRef.current), [isDrawing]);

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
  const isBusy = isDrawing || isSaving || isImporting || Boolean(transform || shapeDraft);
  const canExportMask = useMemo(
    () => Boolean(snapshot && !isBusy && hasMaskPaintPixels(snapshot, isSketch)),
    [isBusy, isSketch, snapshot],
  );

  const handleClose = useCallback(async () => {
    if (isSaving || isImporting || confirmingClose.current) return;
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
  }, [confirm, isImporting, isSaving, onClose]);

  useEffect(() => {
    dirtyRef.current = isDirty;
  }, [isDirty]);

  useEffect(() => {
    return () => {
      if (brushPreviewTimerRef.current !== null) window.clearTimeout(brushPreviewTimerRef.current);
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

  useLayoutEffect(() => {
    const canvas = paintCanvasRef.current;
    if (canvas && snapshot) renderDocument(canvas, snapshot, isSketch, transform);
  }, [snapshot, isSketch, transform]);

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

  const exportCanvasToFile = useCallback(async () => {
    const canvas = paintCanvasRef.current;
    if (!canvas) throw new Error('无法导出当前绘制结果，请稍后重试。');
    return encodeCanvasPng(canvas, isSketch ? 'sketch.png' : 'painted-image.png');
  }, [isSketch]);

  const save = useCallback(
    async (closeAfterSave: boolean) => {
      if (!snapshot) return;
      try {
        setIsSaving(true);
        setError('');
        const file = await exportCanvasToFile();
        const shouldPersistProject = !isSketch || snapshot.layers.length >= 2;
        if (shouldPersistProject) {
          const serialized = serializeCanvasSnapshot(snapshot, {
            key: src || 'pending-canvas-project',
            backgroundMode: isSketch ? 'white' : 'transparent',
          });
          registerPendingFileProject(file, serialized);
        }
        await onSavePaint(file);
        if (shouldPersistProject) {
          const remaining = consumePendingFileProject(file);
          const fallbackKey = normalizeCanvasProjectKey(src || '');
          if (remaining && fallbackKey) {
            void saveCanvasProject({ ...remaining, key: fallbackKey });
          }
        }
        setSavedSnapshot(snapshot);
        dirtyRef.current = false;
        if (closeAfterSave) onClose();
      } catch (nextError) {
        setError(formatCanvasEditorError(nextError instanceof Error ? nextError.message : ''));
      } finally {
        setIsSaving(false);
      }
    },
    [exportCanvasToFile, isSketch, onClose, onSavePaint, setSavedSnapshot, snapshot, src],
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
    if (modifier && ['z', 'y', 'a', 'd', 'j', 't'].includes(key)) {
      event.preventDefault();
      if (key === 'z' || key === 'y') stepHistory(key === 'z' && !event.shiftKey ? -1 : 1);
      if (key === 'a') setSelection({ x: 0, y: 0, width: snapshot.width, height: snapshot.height, shape: 'rectangle' });
      if (key === 'd') setSelection(null);
      if (key === 'j') duplicateLayer();
      if (key === 't') beginTransform();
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
      <DialogHeader
        className="node-canvas-editor-modal__header modal-inset-panel"
        title="画板"
        description={nodeLabel !== '画板' ? <span title={nodeLabel}>{nodeLabel}</span> : undefined}
        actions={
          <DialogCloseButton
            label="关闭画板"
            onClick={() =>
              shapeDraft || hasShapeGesture() ? endShape(false) : transform ? endTransform(false) : void handleClose()
            }
          />
        }
      />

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
        onDuplicateLayer={duplicateLayer}
        onClearLayer={clearLayer}
        onCropToSelection={cropToSelection}
        onClearSelection={() => setSelection(null)}
      />

      <div className="canvas-workspace">
        <NodeCanvasToolbar
          tool={tool}
          marqueeShape={marqueeShape}
          viewMode={viewMode}
          smartSnap={smartSnap}
          hasTransform={Boolean(transform)}
          isBusy={isBusy}
          hasSnapshot={Boolean(snapshot)}
          activeLayer={activeLayer}
          canUndo={history.index > 0}
          canRedo={history.index < history.entries.length - 1}
          onSelectTool={selectTool}
          onTogglePanMode={() => setViewMode(viewMode === 'pan' ? 'draw' : 'pan')}
          onToggleSmartSnap={() => setSmartSnap(!smartSnap)}
          onBeginTransform={beginTransform}
          onStepHistory={stepHistory}
        />
        <NodeCanvasStage
          src={src}
          isSketch={isSketch}
          error={error}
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
          canvasStyle={canvasStyle}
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
        />
        {snapshot && activeLayer && imageDimensions && (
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
          />
        )}
      </div>

      <DialogFooter className="node-canvas-editor-modal__footer modal-inset-panel">
        <div className="node-canvas-editor-modal__status-bar">
          {restoredLayerCount > 0 && (
            <span className="node-canvas-editor-modal__restored-badge">已恢复 {restoredLayerCount} 个图层工程</span>
          )}
          <div className="node-canvas-editor-modal__status" role="status">
            {error || exportMessage || (isDirty ? '有未保存修改' : '保存为合成 PNG · 多图层工程自动保留')}
          </div>
        </div>
        <div className="node-canvas-editor-modal__actions">
          <Button
            small
            variant="secondary"
            onClick={() =>
              shapeDraft || hasShapeGesture() ? endShape(false) : transform ? endTransform(false) : void handleClose()
            }
            disabled={isSaving || isImporting || isDrawing}
          >
            取消
          </Button>
          <Button
            small
            variant="secondary"
            title="导出黑底白字蒙版 PNG 到 IO 节点"
            onClick={() => {
              void exportMask();
            }}
            disabled={!canExportMask}
          >
            <CircleHalf size={14} /> 导出蒙版
          </Button>
          {!isSketch && (
            <Button
              small
              variant="secondary"
              onClick={() => {
                void save(false);
              }}
              disabled={isBusy || !snapshot}
            >
              <Check size={14} /> 仅保存
            </Button>
          )}
          <Button
            small
            onClick={() => {
              void save(true);
            }}
            disabled={isBusy || !snapshot || (isSketch && !isDirty)}
          >
            {isSaving ? '保存中...' : isSketch ? '保存到 IO 节点' : '保存图片'}
          </Button>
        </div>
      </DialogFooter>
    </ModalSurface>,
    document.body,
  );
}
