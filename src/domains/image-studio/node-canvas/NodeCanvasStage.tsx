import { ArrowsLeftRight, Eyedropper } from '@phosphor-icons/react';
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  type RefObject,
  useRef,
} from 'react';
import type { Marquee } from '../nodeCanvasSelection';
import type { ShapeDraft } from '../nodeCanvasShapes';
import type { CanvasPoint, CanvasTransform } from '../nodeCanvasTransform';
import { NodeCanvasViewportOverlays } from './NodeCanvasViewportOverlays';
import type {
  CanvasDimensions,
  CompareMode,
  GradientGuide,
  OutpaintExpand,
  TextDraft,
  ToolMode,
  ViewMode,
} from './types';

interface OutpaintStageControl {
  expand: OutpaintExpand;
  disabled: boolean;
  onChangeExpand: (next: OutpaintExpand) => void;
}

interface NodeCanvasStageProps {
  src?: string;
  isSketch: boolean;
  error: string;
  errorDetail?: string;
  isCanvasEditorAvailable: boolean;
  isDrawing: boolean;
  imageDimensions: CanvasDimensions | null;
  zoom: number;
  onZoomOut: () => void;
  onResetViewport: () => void;
  onZoomIn: () => void;
  onFitViewport: () => void;
  viewportRef: RefObject<HTMLDivElement | null>;
  paintCanvasRef: RefObject<HTMLCanvasElement | null>;
  canvasStyle?: CSSProperties;
  tool: ToolMode;
  viewMode: ViewMode;
  holdPan: boolean;
  hasTransform: boolean;
  isBrushTool: boolean;
  cursorPoint: { x: number; y: number } | null;
  showBrushSizePreview: boolean;
  brushSize: number;
  brushOpacity: number;
  brushCursorColor: string;
  selection: Marquee | null;
  gradientGuide: GradientGuide | null;
  recognitionTrail: CanvasPoint[];
  paintColor: string;
  shapeStroke: number;
  shapeFill: boolean;
  shapeFillColor: string;
  snapGuides: Partial<CanvasPoint>;
  editFrameBounds?: CanvasTransform;
  shapeDraft: ShapeDraft | null;
  textDraft: TextDraft | null;
  onChangeTextDraft: (next: TextDraft) => void;
  onCommitTextDraft: () => void;
  onCancelTextDraft: () => void;
  onWheel: (event: ReactWheelEvent<HTMLDivElement>) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerLeave: () => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTransformFramePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTransformFramePointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTransformFramePointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTransformFramePointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTransformFrameLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => void;
  stageBarExtras?: ReactNode;
  outpaintControl?: OutpaintStageControl | null;
  topFloatingHud?: ReactNode;
  bottomFloatingHud?: ReactNode;
  filmstrip?: ReactNode;
  compareMode?: CompareMode;
  compareSplit?: number;
  onChangeCompareSplit?: (ratio: number) => void;
  originalCanvasRef?: RefObject<HTMLCanvasElement | null>;
  wbPickerActive?: boolean;
  onSampleWhiteBalance?: (x: number, y: number) => void;
}

function clampSplitRatio(ratio: number): number {
  return Math.max(0.05, Math.min(0.95, ratio));
}

export function NodeCanvasStage({
  src,
  isSketch,
  error,
  errorDetail,
  isCanvasEditorAvailable,
  isDrawing,
  imageDimensions,
  zoom,
  onZoomOut,
  onResetViewport,
  onZoomIn,
  onFitViewport,
  viewportRef,
  paintCanvasRef,
  canvasStyle,
  tool,
  viewMode,
  holdPan,
  hasTransform,
  isBrushTool,
  cursorPoint,
  showBrushSizePreview,
  brushSize,
  brushOpacity,
  brushCursorColor,
  selection,
  gradientGuide,
  recognitionTrail,
  paintColor,
  shapeStroke,
  shapeFill,
  shapeFillColor,
  snapGuides,
  editFrameBounds,
  shapeDraft,
  textDraft,
  onChangeTextDraft,
  onCommitTextDraft,
  onCancelTextDraft,
  onWheel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  onLostPointerCapture,
  onTransformFramePointerDown,
  onTransformFramePointerMove,
  onTransformFramePointerUp,
  onTransformFramePointerCancel,
  onTransformFrameLostPointerCapture,
  stageBarExtras,
  outpaintControl,
  topFloatingHud,
  bottomFloatingHud,
  filmstrip,
  compareMode = 'single',
  compareSplit = 0.5,
  onChangeCompareSplit,
  originalCanvasRef,
  wbPickerActive = false,
  onSampleWhiteBalance,
}: NodeCanvasStageProps) {
  const canvasStackRef = useRef<HTMLDivElement | null>(null);
  const splitDragPointerRef = useRef<number | null>(null);
  const outpaintDragRef = useRef<{
    edge: keyof OutpaintExpand;
    pointerId: number;
    startClient: number;
    startValue: number;
  } | null>(null);

  const clampedSplit = clampSplitRatio(compareSplit);
  const invZoom = `${1 / Math.max(0.2, zoom)}`;
  const isSideBySide = compareMode === 'side-by-side';
  const isSplitCompare = compareMode === 'split';

  const beginOutpaintDrag = (edge: keyof OutpaintExpand) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!outpaintControl || outpaintControl.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    outpaintDragRef.current = {
      edge,
      pointerId: event.pointerId,
      startClient: edge === 'top' || edge === 'bottom' ? event.clientY : event.clientX,
      startValue: outpaintControl.expand[edge],
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveOutpaintDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = outpaintDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !outpaintControl) return;
    event.stopPropagation();
    const current = drag.edge === 'top' || drag.edge === 'bottom' ? event.clientY : event.clientX;
    const rawDelta = (current - drag.startClient) / Math.max(0.15, zoom);
    const signedDelta = drag.edge === 'top' || drag.edge === 'left' ? -rawDelta : rawDelta;
    const nextVal = Math.max(0, Math.min(2048, Math.round((drag.startValue + signedDelta) / 8) * 8));
    if (nextVal !== outpaintControl.expand[drag.edge]) {
      outpaintControl.onChangeExpand({ ...outpaintControl.expand, [drag.edge]: nextVal });
    }
  };

  const endOutpaintDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = outpaintDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore capture release failures.
    }
    outpaintDragRef.current = null;
  };

  const updateSplitFromClientX = (clientX: number) => {
    const stack = canvasStackRef.current;
    if (!stack || !onChangeCompareSplit) return;
    const rect = stack.getBoundingClientRect();
    if (rect.width <= 0) return;
    const nextRatio = clampSplitRatio((clientX - rect.left) / rect.width);
    onChangeCompareSplit(Number(nextRatio.toFixed(4)));
  };

  const handleSplitPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    splitDragPointerRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    updateSplitFromClientX(event.clientX);
  };

  const handleSplitPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (splitDragPointerRef.current !== event.pointerId) return;
    event.stopPropagation();
    updateSplitFromClientX(event.clientX);
  };

  const handleSplitPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (splitDragPointerRef.current !== event.pointerId) return;
    event.stopPropagation();
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore capture release failures.
    }
    splitDragPointerRef.current = null;
  };

  const handleSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!onChangeCompareSplit) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onChangeCompareSplit(clampSplitRatio(Number((clampedSplit - 0.05).toFixed(4))));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onChangeCompareSplit(clampSplitRatio(Number((clampedSplit + 0.05).toFixed(4))));
    }
  };

  const sampleWbAtPoint = (canvas: HTMLCanvasElement | null, clientX: number, clientY: number): boolean => {
    if (!canvas || !imageDimensions || !onSampleWhiteBalance) return false;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const relX = (clientX - rect.left) / rect.width;
    const relY = (clientY - rect.top) / rect.height;
    if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return false;
    const canvasX = Math.max(0, Math.min(imageDimensions.width - 1, Math.floor(relX * imageDimensions.width)));
    const canvasY = Math.max(0, Math.min(imageDimensions.height - 1, Math.floor(relY * imageDimensions.height)));
    onSampleWhiteBalance(canvasX, canvasY);
    return true;
  };

  const handleViewportPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (wbPickerActive) {
      event.preventDefault();
      event.stopPropagation();
      const sampled =
        sampleWbAtPoint(paintCanvasRef.current, event.clientX, event.clientY) ||
        sampleWbAtPoint(originalCanvasRef?.current ?? null, event.clientX, event.clientY);
      if (sampled) return;
      return;
    }
    if (isSideBySide) return;
    onPointerDown(event);
  };

  const handleViewportWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (isSideBySide) return;
    onWheel(event);
  };

  const viewportCursorClass = wbPickerActive
    ? ' canvas-viewport--wb-picker'
    : isSideBySide
      ? ''
      : `${isCanvasEditorAvailable && (viewMode === 'pan' || holdPan) ? ' canvas-document--pan' : ''}${
          isCanvasEditorAvailable && !holdPan && !hasTransform && viewMode === 'draw'
            ? isBrushTool
              ? ' canvas-viewport--brush'
              : tool === 'text'
                ? ' canvas-document--text'
                : ' canvas-document--selecting'
            : ''
        }`;

  const documentCursorClass = wbPickerActive
    ? ' canvas-document--wb-picker'
    : `${viewMode === 'pan' || holdPan ? ' canvas-document--pan' : ''}${hasTransform ? ' canvas-document--transform' : ''}${
        !isBrushTool && viewMode === 'draw' && !holdPan && !hasTransform
          ? tool === 'text'
            ? ' canvas-document--text'
            : ' canvas-document--selecting'
          : ''
      }`;

  return (
    <div className="canvas-stage">
      {(topFloatingHud || wbPickerActive) && (
        <div className="studio-stage-hud--top">
          {topFloatingHud && <div className="studio-stage-hud__slot">{topFloatingHud}</div>}
          {wbPickerActive && (
            <div className="studio-wb-hint" role="status">
              <Eyedropper size={13} />
              <span>点击画面中性灰/白色区域校准白平衡</span>
            </div>
          )}
        </div>
      )}

      <div
        ref={viewportRef}
        className={`node-canvas-editor-modal__viewport${viewportCursorClass}`}
        onWheel={handleViewportWheel}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={isSideBySide || wbPickerActive ? undefined : onPointerMove}
        onPointerUp={isSideBySide || wbPickerActive ? undefined : onPointerUp}
        onPointerLeave={onPointerLeave}
        onPointerCancel={isSideBySide || wbPickerActive ? undefined : onPointerCancel}
        onLostPointerCapture={isSideBySide || wbPickerActive ? undefined : onLostPointerCapture}
      >
        {!isSketch && !src ? (
          <div className="node-canvas-editor-modal__loading">当前没有可编辑的图片。</div>
        ) : isCanvasEditorAvailable ? (
          isSideBySide ? (
            <div className="studio-side-by-side" role="region" aria-label="并排对比视图">
              <div className="studio-side-by-side__pane">
                <span className="studio-compare-tag studio-compare-tag--left">原图</span>
                <div className="studio-side-by-side__frame">
                  <canvas ref={originalCanvasRef} aria-label="调色前原图" className="studio-side-by-side__canvas" />
                </div>
              </div>
              <div className="studio-side-by-side__pane">
                <span className="studio-compare-tag studio-compare-tag--right">调色后</span>
                <div className="studio-side-by-side__frame">
                  <canvas
                    ref={paintCanvasRef}
                    tabIndex={0}
                    aria-label="调色后画布"
                    className="studio-side-by-side__canvas is-active"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={canvasStackRef}
              className={`node-canvas-editor-modal__canvas-stack canvas-document${documentCursorClass}`}
              style={canvasStyle}
            >
              <NodeCanvasViewportOverlays
                cursorPoint={wbPickerActive ? null : cursorPoint}
                showBrushSizePreview={!wbPickerActive && showBrushSizePreview}
                viewMode={viewMode}
                holdPan={holdPan}
                hasTransform={hasTransform}
                isBrushTool={isBrushTool}
                brushSize={brushSize}
                brushOpacity={brushOpacity}
                brushCursorColor={brushCursorColor}
                canvasDimensions={imageDimensions}
                selection={selection}
                zoom={zoom}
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
                onChangeTextDraft={onChangeTextDraft}
                onCommitTextDraft={onCommitTextDraft}
                onCancelTextDraft={onCancelTextDraft}
                onTransformFramePointerDown={onTransformFramePointerDown}
                onTransformFramePointerMove={onTransformFramePointerMove}
                onTransformFramePointerUp={onTransformFramePointerUp}
                onTransformFramePointerCancel={onTransformFramePointerCancel}
                onTransformFrameLostPointerCapture={onTransformFrameLostPointerCapture}
              />
              <canvas
                ref={paintCanvasRef}
                tabIndex={0}
                aria-label="图像画布"
                className="node-canvas-editor-modal__canvas is-active"
              />
              {isSplitCompare && (
                <>
                  <div
                    className="studio-split-curtain"
                    style={{ clipPath: `inset(0 ${(1 - clampedSplit) * 100}% 0 0)` }}
                  >
                    <canvas
                      ref={originalCanvasRef}
                      aria-label="调色前原图"
                      className="node-canvas-editor-modal__canvas studio-split-curtain__canvas"
                    />
                  </div>
                  <span
                    className="studio-compare-tag studio-compare-tag--left studio-compare-tag--scaled"
                    style={{ '--split-inv-zoom': invZoom } as CSSProperties}
                  >
                    原图
                  </span>
                  <span
                    className="studio-compare-tag studio-compare-tag--right studio-compare-tag--scaled"
                    style={{ '--split-inv-zoom': invZoom } as CSSProperties}
                  >
                    调色后
                  </span>
                  <div
                    className="studio-split-divider"
                    role="slider"
                    tabIndex={0}
                    aria-label="拖动分屏对比线"
                    aria-valuemin={5}
                    aria-valuemax={95}
                    aria-valuenow={Math.round(clampedSplit * 100)}
                    style={
                      {
                        left: `${clampedSplit * 100}%`,
                        '--split-inv-zoom': invZoom,
                      } as CSSProperties
                    }
                    onPointerDown={handleSplitPointerDown}
                    onPointerMove={handleSplitPointerMove}
                    onPointerUp={handleSplitPointerEnd}
                    onPointerCancel={handleSplitPointerEnd}
                    onKeyDown={handleSplitKeyDown}
                  >
                    <span className="studio-split-handle" aria-hidden="true">
                      <ArrowsLeftRight size={14} weight="bold" />
                    </span>
                  </div>
                </>
              )}
              {outpaintControl && (
                <div
                  className="canvas-outpaint-frame"
                  style={
                    {
                      top: `${-outpaintControl.expand.top}px`,
                      right: `${-outpaintControl.expand.right}px`,
                      bottom: `${-outpaintControl.expand.bottom}px`,
                      left: `${-outpaintControl.expand.left}px`,
                      '--outpaint-stroke': `${Math.max(1.25, 2 / Math.max(0.2, zoom))}px`,
                      '--outpaint-inv-zoom': invZoom,
                    } as CSSProperties
                  }
                >
                  {(
                    [
                      ['top', '拖动向上扩边'],
                      ['right', '拖动向右扩边'],
                      ['bottom', '拖动向下扩边'],
                      ['left', '拖动向左扩边'],
                    ] as const
                  ).map(([edge, title]) => (
                    <div
                      key={edge}
                      data-outpaint-edge={edge}
                      className="canvas-outpaint-frame__handle"
                      title={title}
                      onPointerDown={beginOutpaintDrag(edge)}
                      onPointerMove={moveOutpaintDrag}
                      onPointerUp={endOutpaintDrag}
                      onPointerCancel={endOutpaintDrag}
                    />
                  ))}
                </div>
              )}
            </div>
          )
        ) : (
          <div className="node-canvas-editor-modal__loading">{error ? error : '正在加载源图…'}</div>
        )}
        {errorDetail && (
          <details className="node-canvas-editor-modal__size-help">
            <summary>尺寸限制</summary>
            <p>{errorDetail}</p>
          </details>
        )}
      </div>

      {bottomFloatingHud && (
        <div className="studio-stage-hud--bottom">
          <div className="studio-stage-hud__slot">{bottomFloatingHud}</div>
        </div>
      )}

      {filmstrip && (
        <div className="studio-stage-hud--bottom-left">
          <div className="studio-stage-hud__slot">{filmstrip}</div>
        </div>
      )}

      <div className="studio-stage-hud--bottom-right">
        {stageBarExtras && <div className="studio-stage-hud__slot">{stageBarExtras}</div>}
        <div className="studio-zoom-pill" role="group" aria-label="画布缩放与尺寸">
          <span className="studio-zoom-pill__dims">
            {imageDimensions ? `${imageDimensions.width}×${imageDimensions.height}` : '画布'}
          </span>
          {!isSideBySide && (
            <>
              <span className="studio-zoom-pill__sep" aria-hidden="true" />
              <button
                type="button"
                className="studio-zoom-pill__btn"
                aria-label="缩小预览"
                title="缩小预览"
                disabled={isDrawing}
                onClick={onZoomOut}
              >
                −
              </button>
              <button
                type="button"
                className="studio-zoom-pill__btn studio-zoom-pill__pct"
                title="重置为 100%"
                aria-label="重置视图"
                disabled={isDrawing}
                onClick={onResetViewport}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="studio-zoom-pill__btn"
                aria-label="放大预览"
                title="放大预览"
                disabled={isDrawing}
                onClick={onZoomIn}
              >
                +
              </button>
              <span className="studio-zoom-pill__sep" aria-hidden="true" />
              <button
                type="button"
                className="studio-zoom-pill__btn studio-zoom-pill__fit"
                disabled={isDrawing}
                onClick={onFitViewport}
              >
                适合视图
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
