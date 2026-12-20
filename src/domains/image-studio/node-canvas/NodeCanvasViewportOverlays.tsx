import { Check, X } from '@phosphor-icons/react';
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useEffect, useRef } from 'react';
import type { Marquee } from '../nodeCanvasSelection';
import { type ShapeDraft, shapePath } from '../nodeCanvasShapes';
import type { CanvasPoint, CanvasTransform } from '../nodeCanvasTransform';
import type { CanvasDimensions, GradientGuide, TextDraft, ViewMode } from './types';

function MarqueeOutline({ selection, zoom }: { selection: Marquee; zoom: number }) {
  const { x, y, width, height, shape } = selection;
  const geometry =
    shape === 'mask' ? (
      <path d={selection.outline} transform={`scale(${selection.step})`} vectorEffect="non-scaling-stroke" />
    ) : shape === 'lasso' ? (
      <polygon
        points={selection.points.map((point) => `${point.x},${point.y}`).join(' ')}
        vectorEffect="non-scaling-stroke"
      />
    ) : shape === 'ellipse' ? (
      <ellipse cx={width / 2} cy={height / 2} rx={width / 2} ry={height / 2} vectorEffect="non-scaling-stroke" />
    ) : (
      <rect width={width} height={height} vectorEffect="non-scaling-stroke" />
    );
  return (
    <svg
      aria-hidden="true"
      className="canvas-document__selection"
      width={width}
      height={height}
      style={
        { left: x, top: y, '--marquee-dash': `${4 / zoom}px`, '--marquee-step': `${-8 / zoom}px` } as CSSProperties
      }
    >
      <g className="canvas-marquee-shadow">{geometry}</g>
      <g className="canvas-marquee-dash">{geometry}</g>
    </svg>
  );
}

interface NodeCanvasViewportOverlaysProps {
  cursorPoint: { x: number; y: number } | null;
  showBrushSizePreview: boolean;
  viewMode: ViewMode;
  holdPan: boolean;
  hasTransform: boolean;
  isBrushTool: boolean;
  brushSize: number;
  brushOpacity: number;
  brushCursorColor: string;
  canvasDimensions: CanvasDimensions | null;
  selection: Marquee | null;
  zoom: number;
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
  onTransformFramePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTransformFramePointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTransformFramePointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTransformFramePointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTransformFrameLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

export function NodeCanvasViewportOverlays({
  cursorPoint,
  showBrushSizePreview,
  viewMode,
  holdPan,
  hasTransform,
  isBrushTool,
  brushSize,
  brushOpacity,
  brushCursorColor,
  canvasDimensions,
  selection,
  zoom,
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
  onTransformFramePointerDown,
  onTransformFramePointerMove,
  onTransformFramePointerUp,
  onTransformFramePointerCancel,
  onTransformFrameLostPointerCapture,
}: NodeCanvasViewportOverlaysProps) {
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const textDraftAnchor = textDraft ? `${textDraft.x},${textDraft.y}` : '';

  useEffect(() => {
    if (!textDraftAnchor) return;
    const timer = window.requestAnimationFrame(() => {
      textInputRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(timer);
  }, [textDraftAnchor]);

  return (
    <>
      {cursorPoint && viewMode === 'draw' && !holdPan && !hasTransform && isBrushTool && (
        <div
          className="node-canvas-editor-modal__brush-cursor"
          style={
            {
              left: `${(cursorPoint.x / (canvasDimensions?.width || 1)) * 100}%`,
              top: `${(cursorPoint.y / (canvasDimensions?.height || 1)) * 100}%`,
              width: brushSize,
              height: brushSize,
              '--brush-color': brushCursorColor,
            } as CSSProperties
          }
        />
      )}
      {showBrushSizePreview && viewMode === 'draw' && !holdPan && !hasTransform && isBrushTool && (
        <div
          className="node-canvas-editor-modal__brush-cursor node-canvas-editor-modal__brush-cursor--preview"
          style={
            {
              left: '50%',
              top: '50%',
              width: brushSize,
              height: brushSize,
              '--brush-color': brushCursorColor,
            } as CSSProperties
          }
        />
      )}
      {selection && !hasTransform && <MarqueeOutline selection={selection} zoom={zoom} />}
      {gradientGuide && (
        <svg className="canvas-gradient-guide" aria-hidden="true">
          <line
            x1={gradientGuide.start.x}
            y1={gradientGuide.start.y}
            x2={gradientGuide.end.x}
            y2={gradientGuide.end.y}
            vectorEffect="non-scaling-stroke"
          />
          {[gradientGuide.start, gradientGuide.end].map((point, index) => (
            <circle key={index} cx={point.x} cy={point.y} r={4 / zoom} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
      )}
      {recognitionTrail.length > 1 && (
        <svg className="canvas-shape-preview canvas-shape-trail" aria-hidden="true">
          <polyline
            points={recognitionTrail.map((point) => `${point.x},${point.y}`).join(' ')}
            fill="none"
            stroke={paintColor}
            strokeWidth={shapeStroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {(snapGuides.x !== undefined || snapGuides.y !== undefined) && canvasDimensions && (
        <svg className="canvas-smart-guides" aria-hidden="true">
          {snapGuides.x !== undefined && (
            <line
              x1={snapGuides.x}
              x2={snapGuides.x}
              y1={0}
              y2={canvasDimensions.height}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {snapGuides.y !== undefined && (
            <line
              y1={snapGuides.y}
              y2={snapGuides.y}
              x1={0}
              x2={canvasDimensions.width}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      )}
      {editFrameBounds && (
        <div
          className="canvas-transform-frame"
          style={
            {
              left: editFrameBounds.x,
              top: editFrameBounds.y,
              width: editFrameBounds.width,
              height: editFrameBounds.height,
              transform: `rotate(${editFrameBounds.angle}rad)`,
              '--handle-size': `${9 / zoom}px`,
              '--transform-stroke': `${1 / zoom}px`,
              '--rotation-offset': `${26 / zoom}px`,
            } as CSSProperties
          }
          onPointerDown={onTransformFramePointerDown}
          onPointerMove={onTransformFramePointerMove}
          onPointerUp={onTransformFramePointerUp}
          onPointerCancel={onTransformFramePointerCancel}
          onLostPointerCapture={onTransformFrameLostPointerCapture}
        >
          {shapeDraft && (
            <svg className="canvas-shape-preview" aria-hidden="true">
              <path
                d={shapePath(shapeDraft)}
                stroke={paintColor}
                strokeWidth={shapeStroke}
                fill={shapeFill && !['line', 'arrow', 'freehand'].includes(shapeDraft.kind) ? shapeFillColor : 'none'}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
          {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'rotate'] as const).map((handle) => (
            <span key={handle} data-handle={handle} aria-hidden="true" />
          ))}
        </div>
      )}
      {textDraft && (
        <div
          className="canvas-text-overlay"
          style={
            {
              left: textDraft.x,
              top: textDraft.y,
              '--inv-zoom': `${1 / Math.max(0.25, zoom)}`,
            } as CSSProperties
          }
          onPointerDown={(event) => event.stopPropagation()}
        >
          <input
            ref={textInputRef}
            type="text"
            className="canvas-text-overlay__input"
            aria-label="画布文字输入"
            placeholder="输入文字..."
            value={textDraft.text}
            size={Math.max(8, textDraft.text.length + 2)}
            style={{
              fontSize: `${Math.max(12, brushSize)}px`,
              color: paintColor,
              opacity: Math.max(0.1, Math.min(1, brushOpacity / 100)),
            }}
            onChange={(event) => onChangeTextDraft({ ...textDraft, text: event.target.value })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                onCommitTextDraft();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onCancelTextDraft();
              }
            }}
          />
          <div className="canvas-text-overlay__actions">
            <button
              type="button"
              className="canvas-text-overlay__btn canvas-text-overlay__btn--confirm"
              aria-label="应用文字"
              title="应用文字 (Enter)"
              onClick={onCommitTextDraft}
            >
              <Check size={12} weight="bold" />
            </button>
            <button
              type="button"
              className="canvas-text-overlay__btn"
              aria-label="取消文字"
              title="取消文字 (Esc)"
              onClick={onCancelTextDraft}
            >
              <X size={12} weight="bold" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
