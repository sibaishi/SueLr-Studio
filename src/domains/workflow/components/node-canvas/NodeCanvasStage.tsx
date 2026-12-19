import type { CSSProperties, PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent, RefObject } from 'react';
import { GlassHost } from '@/ui/GlassSurface';
import type { Marquee } from '../nodeCanvasSelection';
import type { ShapeDraft } from '../nodeCanvasShapes';
import type { CanvasPoint, CanvasTransform } from '../nodeCanvasTransform';
import { NodeCanvasViewportOverlays } from './NodeCanvasViewportOverlays';
import type { CanvasDimensions, GradientGuide, TextDraft, ToolMode, ViewMode } from './types';

interface NodeCanvasStageProps {
  src?: string;
  isSketch: boolean;
  error: string;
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
}

export function NodeCanvasStage({
  src,
  isSketch,
  error,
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
}: NodeCanvasStageProps) {
  return (
    <GlassHost as="div" className="canvas-stage">
      <div className="canvas-stage__bar">
        <span>{imageDimensions ? `${imageDimensions.width} × ${imageDimensions.height} px` : '画布'}</span>
        <div>
          <button type="button" aria-label="缩小" title="缩小" disabled={isDrawing} onClick={onZoomOut}>
            −
          </button>
          <button
            type="button"
            title="重置为 100%"
            aria-label="重置视图"
            disabled={isDrawing}
            onClick={onResetViewport}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" aria-label="放大" title="放大" disabled={isDrawing} onClick={onZoomIn}>
            +
          </button>
          <button type="button" disabled={isDrawing} onClick={onFitViewport}>
            适合视图
          </button>
        </div>
      </div>
      <div
        ref={viewportRef}
        className={`node-canvas-editor-modal__viewport${isCanvasEditorAvailable && (viewMode === 'pan' || holdPan) ? ' canvas-document--pan' : ''}${isCanvasEditorAvailable && !holdPan && !hasTransform && viewMode === 'draw' ? (isBrushTool ? ' canvas-viewport--brush' : tool === 'text' ? ' canvas-document--text' : ' canvas-document--selecting') : ''}`}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onLostPointerCapture}
      >
        {!isSketch && !src ? (
          <div className="node-canvas-editor-modal__loading">当前没有可编辑的图片。</div>
        ) : isCanvasEditorAvailable ? (
          <div
            className={`node-canvas-editor-modal__canvas-stack canvas-document${viewMode === 'pan' || holdPan ? ' canvas-document--pan' : ''}${hasTransform ? ' canvas-document--transform' : ''}${!isBrushTool && viewMode === 'draw' && !holdPan && !hasTransform ? (tool === 'text' ? ' canvas-document--text' : ' canvas-document--selecting') : ''}`}
            style={canvasStyle}
          >
            <NodeCanvasViewportOverlays
              cursorPoint={cursorPoint}
              showBrushSizePreview={showBrushSizePreview}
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
          </div>
        ) : (
          <div className="node-canvas-editor-modal__loading">{error ? '无法打开源图' : '正在加载源图...'}</div>
        )}
      </div>
    </GlassHost>
  );
}
