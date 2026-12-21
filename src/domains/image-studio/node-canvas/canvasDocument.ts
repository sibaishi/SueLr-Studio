import { type Marquee, maskSelection, traceMarquee } from '../nodeCanvasSelection';
import { type ShapeDraft, shapePath } from '../nodeCanvasShapes';
import {
  type CanvasPoint,
  type CanvasRect,
  drawTransformed,
  findInkBounds,
  transformBounds,
} from '../nodeCanvasTransform';
import {
  type BrushPoint,
  type CanvasDimensions,
  type CanvasLayer,
  type CanvasSnapshot,
  HISTORY_PIXEL_BUDGET,
  MAX_CANVAS_PIXELS,
  MAX_IMAGE_SIDE,
  type OutpaintExpand,
  type SnapshotHistory,
  type ToolMode,
  type TransformSession,
} from './types';

export const MASK_LAYER_NAME = '蒙版层';

export function brushMidpoint(a: BrushPoint, b: BrushPoint): BrushPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, radius: (a.radius + b.radius) / 2 };
}

export function lassoMarquee(points: CanvasPoint[]): Marquee | null {
  if (points.length < 3) return null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  if (left === right || top === bottom) return null;
  return {
    shape: 'lasso',
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    points: points.map(({ x, y }) => ({ x: x - left, y: y - top })),
  };
}

export function describeCanvasSizeLimit(width: number, height: number) {
  return {
    message: '图片太大，请缩小后重试。',
    detail: `当前 ${width} × ${height} px。宽、高各不超过 ${MAX_IMAGE_SIDE} px，总像素不超过 ${MAX_CANVAS_PIXELS / 10000} 万。`,
  };
}

export function exceedsCanvasLimits(width: number, height: number): boolean {
  return width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_CANVAS_PIXELS;
}

export function createPixels(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function encodeCanvasPng(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('无法生成图片文件'));
    }, 'image/png');
  });
  return new File([blob], name, { type: 'image/png' });
}

export function createLayer(name: string, pixels: HTMLCanvasElement, locked = false): CanvasLayer {
  return { id: crypto.randomUUID(), name, pixels, x: 0, y: 0, visible: true, locked, opacity: 1, blend: 'source-over' };
}

export function renderDocument(
  canvas: HTMLCanvasElement,
  snapshot: CanvasSnapshot,
  isSketch: boolean,
  transform?: TransformSession | null,
): void {
  if (canvas.width !== snapshot.width) canvas.width = snapshot.width;
  if (canvas.height !== snapshot.height) canvas.height = snapshot.height;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (isSketch) {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  for (const layer of snapshot.layers) {
    if (!layer.visible) continue;
    context.globalAlpha = layer.opacity;
    context.globalCompositeOperation = layer.blend;
    if (transform && layer.id === snapshot.activeId) drawTransformed(context, transform.source, transform.frame);
    else context.drawImage(layer.pixels, layer.x, layer.y);
  }
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
}

export function formatCanvasEditorError(message?: string | null): string {
  const detail = String(message || '').trim();
  return detail ? `保存没有完成，请稍后重试。${detail}` : '保存没有完成，请稍后重试。';
}

export function getBrushPoint(
  event: PointerEvent,
  rect: DOMRect,
  canvas: HTMLCanvasElement,
  brushSize: number,
): BrushPoint {
  const pressure = event.pointerType === 'pen' ? Math.max(0.12, Math.min(1, event.pressure)) : 1;
  return {
    x: ((event.clientX - rect.left) / rect.width) * canvas.width,
    y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    radius: Math.max(0.5, (brushSize * pressure) / 2),
  };
}

export function pushSnapshotHistory(current: SnapshotHistory, next: CanvasSnapshot): SnapshotHistory {
  const entries = [...current.entries.slice(0, current.index + 1), next].slice(-20);
  const seen = new Set<HTMLCanvasElement>();
  let retainedPixels = 0;
  for (let index = entries.length - 1; index >= 0; index--) {
    for (const { pixels } of entries[index].layers) {
      if (seen.has(pixels)) continue;
      seen.add(pixels);
      retainedPixels += pixels.width * pixels.height;
    }
    if (retainedPixels > HISTORY_PIXEL_BUDGET) {
      entries.splice(0, Math.min(index + 1, entries.length - 1));
      break;
    }
  }
  return { entries, index: entries.length - 1 };
}

export function collectSnapTargets(snapshot: CanvasSnapshot, excludeActive = false): CanvasRect[] {
  return [
    { x: 0, y: 0, width: snapshot.width, height: snapshot.height },
    ...snapshot.layers.flatMap((layer) => {
      if (!layer.visible || layer.opacity === 0 || (excludeActive && layer.id === snapshot.activeId)) return [];
      const bounds = findInkBounds(layer.pixels);
      return bounds ? [{ ...bounds, x: bounds.x + layer.x, y: bounds.y + layer.y }] : [];
    }),
  ];
}

export function paintBrushCurve({
  layer,
  targetCanvas,
  start,
  control,
  end,
  selection,
  tool,
  paintColor,
  hasMaskedStroke,
}: {
  layer: CanvasLayer;
  targetCanvas: HTMLCanvasElement;
  start: BrushPoint;
  control: BrushPoint;
  end: BrushPoint;
  selection: Marquee | null;
  tool: ToolMode;
  paintColor: string;
  hasMaskedStroke: boolean;
}): boolean {
  const context = targetCanvas.getContext('2d');
  if (!context) return false;

  const left = Math.min(start.x - start.radius, control.x - control.radius, end.x - end.radius);
  const right = Math.max(start.x + start.radius, control.x + control.radius, end.x + end.radius);
  const top = Math.min(start.y - start.radius, control.y - control.radius, end.y - end.radius);
  const bottom = Math.max(start.y + start.radius, control.y + control.radius, end.y + end.radius);
  if (
    right <= layer.x ||
    bottom <= layer.y ||
    left >= layer.x + layer.pixels.width ||
    top >= layer.y + layer.pixels.height
  ) {
    return false;
  }

  context.save();
  context.translate(-layer.x, -layer.y);
  if (selection && selection.shape !== 'mask') {
    traceMarquee(context, selection);
    context.clip();
  }
  context.globalCompositeOperation = tool === 'eraser' && !hasMaskedStroke ? 'destination-out' : 'source-over';
  context.fillStyle = paintColor;
  if (start.radius === control.radius && control.radius === end.radius && (start.x !== end.x || start.y !== end.y)) {
    context.lineWidth = start.radius * 2;
    context.lineCap = 'round';
    context.strokeStyle = paintColor;
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.quadraticCurveTo(control.x, control.y, end.x, end.y);
    context.stroke();
    context.restore();
    return true;
  }

  // Midpoints join consecutive quadratic curves with a shared tangent.
  // Closely spaced circles follow the curve while interpolating the brush radius.
  const length =
    Math.hypot(control.x - start.x, control.y - start.y) + Math.hypot(end.x - control.x, end.y - control.y);
  const steps = Math.max(1, Math.ceil(length / Math.max(0.5, Math.min(2, start.radius / 4, end.radius / 4))));
  context.beginPath();
  for (let step = 0; step <= steps; step++) {
    const t = step / steps;
    const a = (1 - t) ** 2;
    const b = 2 * t * (1 - t);
    const c = t ** 2;
    const x = a * start.x + b * control.x + c * end.x;
    const y = a * start.y + b * control.y + c * end.y;
    const radius = a * start.radius + b * control.radius + c * end.radius;
    context.moveTo(x + radius, y);
    context.arc(x, y, radius, 0, Math.PI * 2);
  }
  context.fill();
  context.restore();
  return true;
}

export function compositeMaskedStrokePixels({
  layer,
  activeLayer,
  selection,
  stroke,
  preview,
  tool,
  brushOpacity = 100,
}: {
  layer: CanvasLayer;
  activeLayer: CanvasLayer;
  selection: Marquee | null;
  stroke: HTMLCanvasElement;
  preview: HTMLCanvasElement;
  tool: ToolMode;
  brushOpacity?: number;
}): void {
  const overlay = preview.getContext('2d');
  const context = layer.pixels.getContext('2d');
  if (!overlay || !context) return;
  overlay.clearRect(0, 0, preview.width, preview.height);
  overlay.drawImage(stroke, 0, 0);
  if (selection?.shape === 'mask') {
    maskSelection(overlay, selection, layer.x, layer.y);
  }
  context.clearRect(0, 0, layer.pixels.width, layer.pixels.height);
  context.drawImage(activeLayer.pixels, activeLayer.x - layer.x, activeLayer.y - layer.y);
  context.save();
  context.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
  context.globalAlpha = Math.max(0.05, Math.min(1, brushOpacity / 100));
  context.drawImage(preview, 0, 0);
  context.restore();
}

export function sampleCanvasColorHex(canvas: HTMLCanvasElement, x: number, y: number): string | null {
  const context = canvas.getContext('2d');
  if (!context || canvas.width < 1 || canvas.height < 1) return null;
  const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(x)));
  const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(y)));
  const [r, g, b, a] = context.getImageData(px, py, 1, 1).data;
  if (a === 0) return null;
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

export function applyTextToLayer({
  snapshot,
  layer,
  text,
  x,
  y,
  fontSize,
  paintColor,
  brushOpacity = 100,
  selection,
}: {
  snapshot: CanvasSnapshot;
  layer: CanvasLayer;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  paintColor: string;
  brushOpacity?: number;
  selection: Marquee | null;
}): boolean {
  const trimmed = text.replace(/\r\n/g, '\n');
  if (!trimmed.trim()) return false;
  const lines = trimmed.split('\n');
  const clampedFontSize = Math.max(12, Math.min(300, Math.round(fontSize)));
  const lineHeight = Math.round(clampedFontSize * 1.25);
  const overlay = selection?.shape === 'mask' ? createPixels(snapshot.width, snapshot.height) : null;
  const context = (overlay ?? layer.pixels).getContext('2d');
  if (!context) return false;

  context.save();
  if (!overlay) context.translate(-layer.x, -layer.y);
  if (selection && selection.shape !== 'mask') {
    traceMarquee(context, selection);
    context.clip();
  }
  context.globalAlpha = Math.max(0.1, Math.min(1, brushOpacity / 100));
  context.fillStyle = paintColor;
  context.font = `600 ${clampedFontSize}px Inter, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
  context.textBaseline = 'top';
  lines.forEach((line, index) => {
    context.fillText(line, x, y + index * lineHeight);
  });
  context.restore();

  if (overlay && selection) {
    maskSelection(context, selection, 0, 0);
    layer.pixels.getContext('2d')?.drawImage(overlay, -layer.x, -layer.y);
  }
  return true;
}

export function createStrokeSnapshot(
  snapshot: CanvasSnapshot,
  activeLayer: CanvasLayer,
  bounds?: CanvasRect,
): { snapshot: CanvasSnapshot } | { error: string } {
  // Include both the layer's existing pixels and the visible canvas in its new drawing surface.
  const x = Math.min(0, activeLayer.x, bounds?.x ?? 0);
  const y = Math.min(0, activeLayer.y, bounds?.y ?? 0);
  const width =
    Math.max(snapshot.width, activeLayer.x + activeLayer.pixels.width, bounds ? bounds.x + bounds.width : 0) - x;
  const height =
    Math.max(snapshot.height, activeLayer.y + activeLayer.pixels.height, bounds ? bounds.y + bounds.height : 0) - y;
  if (exceedsCanvasLimits(width, height)) {
    return { error: '图层和画布的范围过大，请先调整图层位置或缩小画布。' };
  }
  const pixels = createPixels(width, height);
  pixels.getContext('2d')?.drawImage(activeLayer.pixels, activeLayer.x - x, activeLayer.y - y);
  return {
    snapshot: {
      ...snapshot,
      layers: snapshot.layers.map((layer) => (layer.id === activeLayer.id ? { ...layer, pixels, x, y } : layer)),
    },
  };
}

export function applyLayerFill({
  snapshot,
  layer,
  selection,
  paintColor,
  gradientEndColor,
  start,
  end,
}: {
  snapshot: CanvasSnapshot;
  layer: CanvasLayer;
  selection: Marquee | null;
  paintColor: string;
  gradientEndColor: string;
  start?: CanvasPoint;
  end?: CanvasPoint;
}): boolean {
  const overlay = selection?.shape === 'mask' ? createPixels(snapshot.width, snapshot.height) : null;
  const context = (overlay ?? layer.pixels).getContext('2d');
  if (!context) return false;
  context.save();
  if (!overlay) context.translate(-layer.x, -layer.y);
  if (selection && selection.shape !== 'mask') {
    traceMarquee(context, selection);
    context.clip();
  }
  if (start && end) {
    const gradient = context.createLinearGradient(start.x, start.y, end.x, end.y);
    gradient.addColorStop(0, paintColor);
    gradient.addColorStop(1, gradientEndColor);
    context.fillStyle = gradient;
  } else {
    context.fillStyle = paintColor;
  }
  context.fillRect(0, 0, snapshot.width, snapshot.height);
  context.restore();
  if (overlay && selection) {
    maskSelection(context, selection, 0, 0);
    layer.pixels.getContext('2d')?.drawImage(overlay, -layer.x, -layer.y);
  }
  return true;
}

export function createClearedLayerPixels(activeLayer: CanvasLayer, marquee: Marquee | null): HTMLCanvasElement {
  const { pixels: source, x, y } = activeLayer;
  const pixels = marquee ? createPixels(source.width, source.height) : createPixels(1, 1);
  if (marquee) {
    const context = pixels.getContext('2d');
    if (context) {
      context.drawImage(source, 0, 0);
      context.globalCompositeOperation = 'destination-out';
      if (marquee.shape === 'mask') {
        if (marquee.pixels) context.drawImage(marquee.pixels, marquee.x - x, marquee.y - y);
      } else {
        context.translate(-x, -y);
        traceMarquee(context, marquee);
        context.fill();
      }
    }
  }
  return pixels;
}

export function createKeepSelectionLayerPixels(activeLayer: CanvasLayer, marquee: Marquee): HTMLCanvasElement {
  const { pixels: source, x, y } = activeLayer;
  const pixels = createPixels(source.width, source.height);
  const context = pixels.getContext('2d');
  if (context) {
    context.drawImage(source, 0, 0);
    maskSelection(context, marquee, x, y);
  }
  return pixels;
}

export interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export function flipRgbaPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  axis: 'horizontal' | 'vertical',
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const dstY = axis === 'vertical' ? height - 1 - y : y;
    const srcRow = y * width;
    const dstRow = dstY * width;
    for (let x = 0; x < width; x += 1) {
      const dstX = axis === 'horizontal' ? width - 1 - x : x;
      const srcOff = (srcRow + x) * 4;
      const dstOff = (dstRow + dstX) * 4;
      out[dstOff] = data[srcOff];
      out[dstOff + 1] = data[srcOff + 1];
      out[dstOff + 2] = data[srcOff + 2];
      out[dstOff + 3] = data[srcOff + 3];
    }
  }
  return out;
}

export function rotateRgbaPixels90(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  direction: 'cw' | 'ccw',
): PixelBuffer {
  const nextWidth = height;
  const nextHeight = width;
  const out = new Uint8ClampedArray(nextWidth * nextHeight * 4);
  for (let y = 0; y < height; y += 1) {
    const srcRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const dstX = direction === 'cw' ? height - 1 - y : y;
      const dstY = direction === 'cw' ? x : width - 1 - x;
      const srcOff = (srcRow + x) * 4;
      const dstOff = (dstY * nextWidth + dstX) * 4;
      out[dstOff] = data[srcOff];
      out[dstOff + 1] = data[srcOff + 1];
      out[dstOff + 2] = data[srcOff + 2];
      out[dstOff + 3] = data[srcOff + 3];
    }
  }
  return { data: out, width: nextWidth, height: nextHeight };
}

function isPixelBuffer(surface: HTMLCanvasElement | PixelBuffer): surface is PixelBuffer {
  return 'data' in surface && surface.data instanceof Uint8ClampedArray;
}

function writeRgbaToCanvas(data: Uint8ClampedArray, width: number, height: number): HTMLCanvasElement {
  const canvas = createPixels(width, height);
  const context = canvas.getContext('2d');
  if (context && width > 0 && height > 0) {
    const img = context.createImageData(width, height);
    img.data.set(data);
    context.putImageData(img, 0, 0);
  }
  return canvas;
}

export function flipDocumentPixels(snapshot: CanvasSnapshot, axis: 'horizontal' | 'vertical'): CanvasSnapshot;
export function flipDocumentPixels<
  T extends { width: number; height: number; layers: Array<{ x: number; y: number; pixels: PixelBuffer }> },
>(snapshot: T, axis: 'horizontal' | 'vertical'): T;
export function flipDocumentPixels(
  snapshot: {
    width: number;
    height: number;
    layers: Array<{ x: number; y: number; pixels: HTMLCanvasElement | PixelBuffer }>;
  },
  axis: 'horizontal' | 'vertical',
) {
  const layers = snapshot.layers.map((layer) => {
    const lw = Math.max(1, layer.pixels.width);
    const lh = Math.max(1, layer.pixels.height);
    const nextX = axis === 'horizontal' ? snapshot.width - layer.x - lw : layer.x;
    const nextY = axis === 'vertical' ? snapshot.height - layer.y - lh : layer.y;

    if (isPixelBuffer(layer.pixels)) {
      const flipped = flipRgbaPixels(layer.pixels.data, lw, lh, axis);
      return { ...layer, x: nextX, y: nextY, pixels: { data: flipped, width: lw, height: lh } };
    }

    const srcCtx = layer.pixels.getContext('2d');
    if (!srcCtx) return { ...layer, x: nextX, y: nextY };
    const srcData = srcCtx.getImageData(0, 0, lw, lh).data;
    const flipped = flipRgbaPixels(srcData, lw, lh, axis);
    return { ...layer, x: nextX, y: nextY, pixels: writeRgbaToCanvas(flipped, lw, lh) };
  });

  return { ...snapshot, layers };
}

export function rotateDocument90(snapshot: CanvasSnapshot, direction: 'cw' | 'ccw'): CanvasSnapshot;
export function rotateDocument90<
  T extends { width: number; height: number; layers: Array<{ x: number; y: number; pixels: PixelBuffer }> },
>(snapshot: T, direction: 'cw' | 'ccw'): T;
export function rotateDocument90(
  snapshot: {
    width: number;
    height: number;
    layers: Array<{ x: number; y: number; pixels: HTMLCanvasElement | PixelBuffer }>;
  },
  direction: 'cw' | 'ccw',
) {
  const nextDocWidth = snapshot.height;
  const nextDocHeight = snapshot.width;
  const layers = snapshot.layers.map((layer) => {
    const lw = Math.max(1, layer.pixels.width);
    const lh = Math.max(1, layer.pixels.height);
    const nextX = direction === 'cw' ? snapshot.height - layer.y - lh : layer.y;
    const nextY = direction === 'cw' ? layer.x : snapshot.width - layer.x - lw;

    if (isPixelBuffer(layer.pixels)) {
      const rotated = rotateRgbaPixels90(layer.pixels.data, lw, lh, direction);
      return { ...layer, x: nextX, y: nextY, pixels: rotated };
    }

    const srcCtx = layer.pixels.getContext('2d');
    if (!srcCtx) return { ...layer, x: nextX, y: nextY };
    const srcData = srcCtx.getImageData(0, 0, lw, lh).data;
    const rotated = rotateRgbaPixels90(srcData, lw, lh, direction);
    return {
      ...layer,
      x: nextX,
      y: nextY,
      pixels: writeRgbaToCanvas(rotated.data, rotated.width, rotated.height),
    };
  });

  return { ...snapshot, width: nextDocWidth, height: nextDocHeight, layers };
}

export function resizeCanvasLayers(
  snapshot: CanvasSnapshot,
  { width, height }: CanvasDimensions,
  anchorX: number,
  anchorY: number,
): CanvasLayer[] {
  const offsetX = Math.round((width - snapshot.width) * anchorX);
  const offsetY = Math.round((height - snapshot.height) * anchorY);
  return snapshot.layers.map((layer) => ({ ...layer, x: layer.x + offsetX, y: layer.y + offsetY }));
}

export function resizeImageLayers(
  snapshot: CanvasSnapshot,
  { width, height }: CanvasDimensions,
): { layers: CanvasLayer[] } | { error: string } {
  const scaleX = width / snapshot.width;
  const scaleY = height / snapshot.height;
  const resized = snapshot.layers.map((layer) => {
    const x = Math.round(layer.x * scaleX);
    const y = Math.round(layer.y * scaleY);
    return {
      layer,
      x,
      y,
      width: Math.max(1, Math.round((layer.x + layer.pixels.width) * scaleX) - x),
      height: Math.max(1, Math.round((layer.y + layer.pixels.height) * scaleY) - y),
    };
  });
  if (resized.some((layer) => exceedsCanvasLimits(layer.width, layer.height))) {
    return { error: '缩放后的图层超出尺寸限制，请减小图像大小。' };
  }
  const layers = resized.map(({ layer, x, y, width: nextWidth, height: nextHeight }) => {
    if (nextWidth === layer.pixels.width && nextHeight === layer.pixels.height) return { ...layer, x, y };
    const pixels = createPixels(nextWidth, nextHeight);
    pixels.getContext('2d')?.drawImage(layer.pixels, 0, 0, nextWidth, nextHeight);
    return { ...layer, pixels, x, y };
  });
  return { layers };
}

export function createResizedActiveLayerPixels(
  activeLayer: CanvasLayer,
  layerBounds: CanvasRect,
  { width, height }: CanvasDimensions,
): { pixels: HTMLCanvasElement; x: number; y: number } {
  const pixels = createPixels(width, height);
  pixels
    .getContext('2d')
    ?.drawImage(
      activeLayer.pixels,
      layerBounds.x,
      layerBounds.y,
      layerBounds.width,
      layerBounds.height,
      0,
      0,
      width,
      height,
    );
  return { pixels, x: activeLayer.x + layerBounds.x, y: activeLayer.y + layerBounds.y };
}

export function getShapeRenderBounds(shapeDraft: ShapeDraft, shapeStroke: number): CanvasRect {
  const bounds = transformBounds(shapeDraft.frame);
  const padding = Math.ceil(shapeStroke / 2) + 1;
  return {
    x: bounds.x - padding,
    y: bounds.y - padding,
    width: bounds.width + padding * 2,
    height: bounds.height + padding * 2,
  };
}

export function applyShapeDraftToLayer({
  layer,
  shapeDraft,
  bounds,
  shapeStroke,
  shapeFill,
  shapeFillColor,
  paintColor,
  selection,
}: {
  layer: CanvasLayer;
  shapeDraft: ShapeDraft;
  bounds: CanvasRect;
  shapeStroke: number;
  shapeFill: boolean;
  shapeFillColor: string;
  paintColor: string;
  selection: Marquee | null;
}): boolean {
  const { x, y, width, height } = bounds;
  const overlay = createPixels(width, height);
  const context = overlay.getContext('2d');
  if (!context) return false;
  const frame = shapeDraft.frame;
  context.save();
  context.translate(frame.x + frame.width / 2 - x, frame.y + frame.height / 2 - y);
  context.rotate(frame.angle);
  context.translate(-frame.width / 2, -frame.height / 2);
  const path = new Path2D(shapePath(shapeDraft));
  if (shapeFill && !['line', 'arrow', 'freehand'].includes(shapeDraft.kind)) {
    context.fillStyle = shapeFillColor;
    context.fill(path);
  }
  context.lineWidth = shapeStroke;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = paintColor;
  context.stroke(path);
  context.restore();
  if (selection) maskSelection(context, selection, x, y);
  layer.pixels.getContext('2d')?.drawImage(overlay, x - layer.x, y - layer.y);
  return true;
}

export async function renderActiveLayerExport(
  snapshot: CanvasSnapshot,
  activeLayer: CanvasLayer,
  trim = false,
): Promise<File> {
  const bounds = trim
    ? findInkBounds(activeLayer.pixels)
    : { x: 0, y: 0, width: snapshot.width, height: snapshot.height };
  if (!bounds || (trim && !activeLayer.opacity)) throw new Error('当前图层没有可导出的像素。');
  const pixels = createPixels(bounds.width, bounds.height);
  const context = pixels.getContext('2d');
  if (!context) throw new Error('无法读取图层。');
  context.globalAlpha = activeLayer.opacity;
  context.drawImage(activeLayer.pixels, trim ? -bounds.x : activeLayer.x, trim ? -bounds.y : activeLayer.y);
  let output = pixels;
  if (trim && activeLayer.opacity < 1) {
    const actual = findInkBounds(pixels);
    if (!actual) throw new Error('当前图层没有可导出的像素。');
    if (actual.width !== pixels.width || actual.height !== pixels.height) {
      output = createPixels(actual.width, actual.height);
      output.getContext('2d')?.drawImage(pixels, -actual.x, -actual.y);
    }
  }
  const name = activeLayer.name.replace(/[\\/:*?"<>|]/g, '_').trim() || '图层';
  return encodeCanvasPng(output, `${name}.png`);
}

function getMaskSourceLayers(snapshot: CanvasSnapshot, isSketch: boolean): CanvasLayer[] {
  const visibleLayers = snapshot.layers.filter((layer) => layer.visible && layer.opacity > 0);
  if (isSketch || snapshot.layers.length <= 1) {
    return visibleLayers;
  }
  const baseLayer = snapshot.layers[0];
  const isBaseImageLayer = Boolean(baseLayer?.locked && (baseLayer.name === '原图' || baseLayer.name === '背景'));
  const nonBase = isBaseImageLayer ? visibleLayers.filter((layer) => layer.id !== baseLayer.id) : visibleLayers;
  return nonBase.length > 0 ? nonBase : visibleLayers;
}

export function hasMaskPaintPixels(snapshot: CanvasSnapshot | undefined, isSketch: boolean): boolean {
  if (!snapshot) return false;
  const sourceLayers = getMaskSourceLayers(snapshot, isSketch);
  return sourceLayers.some((layer) => findInkBounds(layer.pixels) !== null);
}

export async function renderInpaintingMaskExport(snapshot: CanvasSnapshot, isSketch: boolean): Promise<File> {
  const sourceLayers = getMaskSourceLayers(snapshot, isSketch);
  const paintComposite = createPixels(snapshot.width, snapshot.height);
  const paintContext = paintComposite.getContext('2d');
  if (!paintContext) throw new Error('无法生成蒙版图像。');

  for (const layer of sourceLayers) {
    paintContext.globalAlpha = layer.opacity;
    paintContext.drawImage(layer.pixels, layer.x, layer.y);
  }
  paintContext.globalAlpha = 1;

  const maskCanvas = createPixels(snapshot.width, snapshot.height);
  const maskContext = maskCanvas.getContext('2d');
  if (!maskContext) throw new Error('无法生成蒙版图像。');

  const sourceData = paintContext.getImageData(0, 0, snapshot.width, snapshot.height).data;
  const maskImage = maskContext.createImageData(snapshot.width, snapshot.height);
  const output = maskImage.data;
  let hasForeground = false;

  for (let i = 0; i < sourceData.length; i += 4) {
    const isPainted = sourceData[i + 3] > 0;
    const value = isPainted ? 255 : 0;
    if (isPainted) hasForeground = true;
    output[i] = value;
    output[i + 1] = value;
    output[i + 2] = value;
    output[i + 3] = 255;
  }

  if (!hasForeground) {
    throw new Error('当前没有可导出的绘制蒙版区域，请先在画布上涂抹。');
  }

  maskContext.putImageData(maskImage, 0, 0);
  return encodeCanvasPng(maskCanvas, 'inpainting-mask.png');
}

export function computeMergedLayerBounds(
  lower: { x: number; y: number; width: number; height: number },
  upper: { x: number; y: number; width: number; height: number },
): CanvasRect {
  const minX = Math.min(lower.x, upper.x);
  const minY = Math.min(lower.y, upper.y);
  const maxX = Math.max(lower.x + lower.width, upper.x + upper.width);
  const maxY = Math.max(lower.y + lower.height, upper.y + upper.height);
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function mergeLayerDown(
  layers: CanvasLayer[],
  activeId: string,
): { layers: CanvasLayer[]; activeId: string } | null {
  const activeIndex = layers.findIndex((layer) => layer.id === activeId);
  if (activeIndex <= 0 || layers.length < 2) return null;

  const lower = layers[activeIndex - 1];
  const upper = layers[activeIndex];
  const bounds = computeMergedLayerBounds(
    { x: lower.x, y: lower.y, width: lower.pixels.width, height: lower.pixels.height },
    { x: upper.x, y: upper.y, width: upper.pixels.width, height: upper.pixels.height },
  );
  if (exceedsCanvasLimits(bounds.width, bounds.height)) return null;

  const mergedPixels = createPixels(bounds.width, bounds.height);
  const context = mergedPixels.getContext('2d');
  if (!context) return null;

  if (lower.visible && lower.opacity > 0) {
    context.globalAlpha = lower.opacity;
    context.globalCompositeOperation = 'source-over';
    context.drawImage(lower.pixels, lower.x - bounds.x, lower.y - bounds.y);
  }
  if (upper.visible && upper.opacity > 0) {
    context.globalAlpha = upper.opacity;
    context.globalCompositeOperation = upper.blend;
    context.drawImage(upper.pixels, upper.x - bounds.x, upper.y - bounds.y);
  }
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';

  const mergedLayer: CanvasLayer = {
    ...lower,
    pixels: mergedPixels,
    x: bounds.x,
    y: bounds.y,
    opacity: 1,
    visible: lower.visible || upper.visible,
    locked: false,
  };

  const nextLayers = [...layers.slice(0, activeIndex - 1), mergedLayer, ...layers.slice(activeIndex + 1)];
  return { layers: nextLayers, activeId: mergedLayer.id };
}

export function flattenLayers(snapshot: CanvasSnapshot, isSketch = false): CanvasSnapshot {
  const mergedPixels = createPixels(snapshot.width, snapshot.height);
  renderDocument(mergedPixels, snapshot, isSketch);
  const mergedLayer = createLayer('合并图层', mergedPixels, false);
  return {
    ...snapshot,
    layers: [mergedLayer],
    activeId: mergedLayer.id,
  };
}

export function computeOutpaintDimensions(
  width: number,
  height: number,
  expand: OutpaintExpand,
): {
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  expand: OutpaintExpand;
} {
  const top = Math.max(0, Math.round(Number.isFinite(expand.top) ? expand.top : 0));
  const right = Math.max(0, Math.round(Number.isFinite(expand.right) ? expand.right : 0));
  const bottom = Math.max(0, Math.round(Number.isFinite(expand.bottom) ? expand.bottom : 0));
  const left = Math.max(0, Math.round(Number.isFinite(expand.left) ? expand.left : 0));
  return {
    width: Math.max(1, Math.round(width) + left + right),
    height: Math.max(1, Math.round(height) + top + bottom),
    offsetX: left,
    offsetY: top,
    expand: { top, right, bottom, left },
  };
}

export function computeOutpaintExpandForRatio(width: number, height: number, targetRatio: string): OutpaintExpand {
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(targetRatio.trim());
  if (!match || width <= 0 || height <= 0) {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  const rw = Number(match[1]);
  const rh = Number(match[2]);
  if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }

  const target = rw / rh;
  const current = width / height;
  if (Math.abs(target - current) < 0.01) {
    const padX = Math.max(32, Math.round(width * 0.12));
    const padY = Math.max(32, Math.round(height * 0.12));
    return { top: padY, right: padX, bottom: padY, left: padX };
  }

  if (target > current) {
    const targetWidth = Math.ceil(height * target);
    const totalX = Math.max(0, targetWidth - width);
    const left = Math.floor(totalX / 2);
    const right = totalX - left;
    return { top: 0, right, bottom: 0, left };
  }

  const targetHeight = Math.ceil(width / target);
  const totalY = Math.max(0, targetHeight - height);
  const top = Math.floor(totalY / 2);
  const bottom = totalY - top;
  return { top, right: 0, bottom, left: 0 };
}

/**
 * Renders padded outpaint canvas and black/white outpaint mask consistent with `renderInpaintingMaskExport`
 * (white #ffffff = expanded outpaint region to generate, black #000000 = original preserved region).
 */
export function renderOutpaintCanvasAndMask(
  snapshot: CanvasSnapshot,
  expand: OutpaintExpand,
  isSketch = false,
): { paddedCanvas: HTMLCanvasElement; maskCanvas: HTMLCanvasElement; width: number; height: number } {
  const { width, height, offsetX, offsetY } = computeOutpaintDimensions(snapshot.width, snapshot.height, expand);
  if (exceedsCanvasLimits(width, height)) {
    throw new Error('扩图后的画布尺寸超出限制，请减小扩展像素。');
  }

  const baseCanvas = createPixels(snapshot.width, snapshot.height);
  renderDocument(baseCanvas, snapshot, isSketch);

  const paddedCanvas = createPixels(width, height);
  const paddedCtx = paddedCanvas.getContext('2d');
  if (!paddedCtx) throw new Error('无法生成扩图画布。');
  paddedCtx.drawImage(baseCanvas, offsetX, offsetY);

  const maskCanvas = createPixels(width, height);
  const maskCtx = maskCanvas.getContext('2d');
  if (!maskCtx) throw new Error('无法生成扩图蒙版。');
  maskCtx.fillStyle = '#ffffff';
  maskCtx.fillRect(0, 0, width, height);
  maskCtx.fillStyle = '#000000';
  maskCtx.fillRect(offsetX, offsetY, snapshot.width, snapshot.height);

  return { paddedCanvas, maskCanvas, width, height };
}

export async function renderInpaintImageAndMask(
  snapshot: CanvasSnapshot,
  isSketch: boolean,
  maskLayerId?: string,
): Promise<{ imageFile: File; maskFile: File }> {
  const explicitMask = maskLayerId
    ? snapshot.layers.find((layer) => layer.id === maskLayerId)
    : snapshot.layers.find((layer) => layer.name === MASK_LAYER_NAME);

  const baseLayers =
    explicitMask && snapshot.layers.length > 1
      ? snapshot.layers.filter((layer) => layer.id !== explicitMask.id)
      : snapshot.layers;

  const baseSnapshot: CanvasSnapshot = {
    ...snapshot,
    layers: baseLayers,
    activeId: baseLayers[baseLayers.length - 1]?.id ?? snapshot.activeId,
  };

  const imageCanvas = createPixels(snapshot.width, snapshot.height);
  renderDocument(imageCanvas, baseSnapshot, isSketch);

  const maskSourceSnapshot: CanvasSnapshot = explicitMask
    ? {
        ...snapshot,
        layers: [{ ...explicitMask, visible: true, opacity: 1 }],
        activeId: explicitMask.id,
      }
    : snapshot;

  const maskFile = await renderInpaintingMaskExport(maskSourceSnapshot, explicitMask ? true : isSketch);
  const imageFile = await encodeCanvasPng(imageCanvas, 'inpaint-source.png');
  return { imageFile, maskFile };
}
