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
  type SnapshotHistory,
  type ToolMode,
  type TransformSession,
} from './types';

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
      if (marquee.shape === 'mask') context.drawImage(marquee.pixels, marquee.x - x, marquee.y - y);
      else {
        context.translate(-x, -y);
        traceMarquee(context, marquee);
        context.fill();
      }
    }
  }
  return pixels;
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
