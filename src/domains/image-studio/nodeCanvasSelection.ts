import { type CanvasPoint, type CanvasRect, findInkBounds } from './nodeCanvasTransform';

export type SelectionMode = 'replace' | 'add' | 'subtract' | 'intersect';
export type MaskMarquee = CanvasRect & {
  shape: 'mask';
  pixels: HTMLCanvasElement;
  outline: string;
  step: number;
  mask?: Uint8Array;
};
export type Marquee =
  | (CanvasRect & { shape: 'rectangle' | 'ellipse' })
  | (CanvasRect & { shape: 'lasso'; points: CanvasPoint[] })
  | MaskMarquee;

export interface RgbaImageLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export function traceMarquee(context: CanvasRenderingContext2D, selection: Marquee) {
  const { x, y, width, height, shape } = selection;
  context.beginPath();
  if (shape === 'lasso') {
    selection.points.forEach((point, index) => {
      if (index === 0) context.moveTo(x + point.x, y + point.y);
      else context.lineTo(x + point.x, y + point.y);
    });
    context.closePath();
  } else if (shape === 'ellipse')
    context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
  else context.rect(x, y, width, height);
}

function raster(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function makeSelectionMask(selection: Marquee, feather: number) {
  if (!feather) return selection;
  const padding = Math.ceil(feather * 2);
  const pixels = raster(selection.width + padding * 2, selection.height + padding * 2);
  const context = pixels.getContext('2d');
  if (!context) return selection;
  context.filter = `blur(${feather / 2}px)`;
  context.translate(padding - selection.x, padding - selection.y);
  if (selection.shape === 'mask') {
    if (selection.pixels) context.drawImage(selection.pixels, selection.x, selection.y);
  } else {
    traceMarquee(context, selection);
    context.fill();
  }
  return describeMask(pixels, selection.x - padding, selection.y - padding);
}

function drawSelection(context: CanvasRenderingContext2D, selection: Marquee) {
  if (selection.shape === 'mask') {
    if (selection.pixels) context.drawImage(selection.pixels, selection.x, selection.y);
  } else {
    traceMarquee(context, selection);
    context.fill();
  }
}

export function combineSelection(
  previous: Marquee,
  next: Marquee,
  mode: Exclude<SelectionMode, 'replace'>,
): Marquee | null {
  const left = mode === 'add' ? Math.min(previous.x, next.x) : previous.x;
  const top = mode === 'add' ? Math.min(previous.y, next.y) : previous.y;
  const right =
    mode === 'add' ? Math.max(previous.x + previous.width, next.x + next.width) : previous.x + previous.width;
  const bottom =
    mode === 'add' ? Math.max(previous.y + previous.height, next.y + next.height) : previous.y + previous.height;
  const pixels = raster(right - left, bottom - top);
  const context = pixels.getContext('2d');
  if (!context) return previous;
  context.translate(-left, -top);
  drawSelection(context, previous);
  if (mode === 'intersect') {
    const overlay = raster(pixels.width, pixels.height);
    const overlayContext = overlay.getContext('2d');
    if (!overlayContext) return previous;
    overlayContext.translate(-left, -top);
    drawSelection(overlayContext, next);
    context.globalCompositeOperation = 'destination-in';
    context.drawImage(overlay, left, top);
  } else {
    context.globalCompositeOperation = mode === 'subtract' ? 'destination-out' : 'source-over';
    drawSelection(context, next);
  }
  return describeMask(pixels, left, top);
}

function describeMask(pixels: HTMLCanvasElement, x: number, y: number): Marquee | null {
  const bounds = findInkBounds(pixels);
  if (!bounds) return null;
  const { x: left, y: top, width, height } = bounds;
  const cropped = width === pixels.width && height === pixels.height ? pixels : raster(width, height);
  if (cropped !== pixels) cropped.getContext('2d')?.drawImage(pixels, -left, -top);
  const step = Math.max(1, Math.ceil(Math.max(cropped.width, cropped.height) / 768));
  const preview = raster(Math.ceil(cropped.width / step), Math.ceil(cropped.height / step));
  const context = preview.getContext('2d');
  if (!context) return null;
  context.drawImage(cropped, 0, 0, cropped.width / step, cropped.height / step);
  const { data } = context.getImageData(0, 0, preview.width, preview.height);
  const inside = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < preview.width && y < preview.height && data[(y * preview.width + x) * 4 + 3] >= 32;
  const segments: string[] = [];
  for (let row = 0; row < preview.height; row++) {
    for (let column = 0; column < preview.width; column++) {
      if (!inside(column, row)) continue;
      if (!inside(column, row - 1)) segments.push(`M${column} ${row}h1`);
      if (!inside(column, row + 1)) segments.push(`M${column} ${row + 1}h1`);
      if (!inside(column - 1, row)) segments.push(`M${column} ${row}v1`);
      if (!inside(column + 1, row)) segments.push(`M${column + 1} ${row}v1`);
    }
  }
  return {
    shape: 'mask',
    pixels: cropped,
    x: x + left,
    y: y + top,
    width: cropped.width,
    height: cropped.height,
    outline: segments.join(''),
    step,
  };
}

export function maskSelection(context: CanvasRenderingContext2D, selection: Marquee, x: number, y: number) {
  context.save();
  context.globalCompositeOperation = 'destination-in';
  if (selection.shape === 'mask') {
    if (selection.pixels) context.drawImage(selection.pixels, selection.x - x, selection.y - y);
  } else {
    context.translate(-x, -y);
    drawSelection(context, selection);
  }
  context.restore();
}

function buildMaskMarquee(fullMask: Uint8Array, canvasWidth: number, canvasHeight: number): MaskMarquee | null {
  let minX = canvasWidth;
  let minY = canvasHeight;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < canvasHeight; y += 1) {
    const rowOff = y * canvasWidth;
    for (let x = 0; x < canvasWidth; x += 1) {
      if (fullMask[rowOff + x] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  const croppedMask = new Uint8Array(width * height);
  for (let row = 0; row < height; row += 1) {
    const srcStart = (minY + row) * canvasWidth + minX;
    croppedMask.set(fullMask.subarray(srcStart, srcStart + width), row * width);
  }

  const step = Math.max(1, Math.ceil(Math.max(width, height) / 768));
  const previewW = Math.ceil(width / step);
  const previewH = Math.ceil(height / step);
  const inside = (px: number, py: number) => {
    if (px < 0 || py < 0 || px >= previewW || py >= previewH) return false;
    const sx = Math.min(width - 1, px * step);
    const sy = Math.min(height - 1, py * step);
    return croppedMask[sy * width + sx] >= 32;
  };
  const segments: string[] = [];
  for (let row = 0; row < previewH; row += 1) {
    for (let col = 0; col < previewW; col += 1) {
      if (!inside(col, row)) continue;
      if (!inside(col, row - 1)) segments.push(`M${col} ${row}h1`);
      if (!inside(col, row + 1)) segments.push(`M${col} ${row + 1}h1`);
      if (!inside(col - 1, row)) segments.push(`M${col} ${row}v1`);
      if (!inside(col + 1, row)) segments.push(`M${col + 1} ${row}v1`);
    }
  }

  let pixels = null as unknown as HTMLCanvasElement;
  if (typeof document !== 'undefined') {
    const canvas = raster(width, height);
    const context = canvas.getContext('2d');
    if (context) {
      const img = context.createImageData(width, height);
      const rgba = img.data;
      for (let i = 0; i < croppedMask.length; i += 1) {
        rgba[i * 4 + 3] = croppedMask[i];
      }
      context.putImageData(img, 0, 0);
    }
    pixels = canvas;
  }

  return {
    shape: 'mask',
    x: minX,
    y: minY,
    width,
    height,
    mask: croppedMask,
    pixels,
    outline: segments.join(''),
    step,
  };
}

/**
 * Iterative typed-array BFS flood-fill (or global color match when contiguous=false).
 * Compares RGB Euclidean + Alpha distance against tolerance (0..100 mapped to 0..255).
 */
export function magicWandSelect(
  imageData: RgbaImageLike,
  startX: number,
  startY: number,
  tolerance = 28,
  contiguous = true,
): MaskMarquee | null {
  const { data, width, height } = imageData;
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return null;

  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sx >= width || sy < 0 || sy >= height) return null;

  const clampedTol = Math.max(0, Math.min(100, Number.isFinite(tolerance) ? tolerance : 28));
  const threshold = (clampedTol / 100) * 255;
  const thresholdSq3 = threshold * threshold * 3;

  const seedIdx = (sy * width + sx) * 4;
  const sr = data[seedIdx];
  const sg = data[seedIdx + 1];
  const sb = data[seedIdx + 2];
  const sa = data[seedIdx + 3];

  const matches = (pixelIndex: number): boolean => {
    const off = pixelIndex * 4;
    const a = data[off + 3];
    if (sa === 0 && a === 0) return true;
    const da = a - sa;
    if (da > threshold || da < -threshold) return false;
    const dr = data[off] - sr;
    const dg = data[off + 1] - sg;
    const db = data[off + 2] - sb;
    return dr * dr + dg * dg + db * db <= thresholdSq3;
  };

  const total = width * height;
  const mask = new Uint8Array(total);

  if (!contiguous) {
    for (let i = 0; i < total; i += 1) {
      if (matches(i)) mask[i] = 255;
    }
    return buildMaskMarquee(mask, width, height);
  }

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const startFlat = sy * width + sx;
  visited[startFlat] = 1;
  mask[startFlat] = 255;
  queue[tail] = startFlat;
  tail += 1;

  while (head < tail) {
    const idx = queue[head];
    head += 1;
    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) {
      const left = idx - 1;
      if (!visited[left]) {
        visited[left] = 1;
        if (matches(left)) {
          mask[left] = 255;
          queue[tail] = left;
          tail += 1;
        }
      }
    }
    if (x + 1 < width) {
      const right = idx + 1;
      if (!visited[right]) {
        visited[right] = 1;
        if (matches(right)) {
          mask[right] = 255;
          queue[tail] = right;
          tail += 1;
        }
      }
    }
    if (y > 0) {
      const up = idx - width;
      if (!visited[up]) {
        visited[up] = 1;
        if (matches(up)) {
          mask[up] = 255;
          queue[tail] = up;
          tail += 1;
        }
      }
    }
    if (y + 1 < height) {
      const down = idx + width;
      if (!visited[down]) {
        visited[down] = 1;
        if (matches(down)) {
          mask[down] = 255;
          queue[tail] = down;
          tail += 1;
        }
      }
    }
  }

  return buildMaskMarquee(mask, width, height);
}

function pointInPolygon(px: number, py: number, points: readonly CanvasPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const xi = points[i].x;
    const yi = points[i].y;
    const xj = points[j].x;
    const yj = points[j].y;
    const intersects = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Inverts any rectangle, ellipse, lasso, or mask selection across the full canvas bounds.
 */
export function invertSelectionMask(selection: Marquee, canvasWidth: number, canvasHeight: number): MaskMarquee | null {
  if (canvasWidth <= 0 || canvasHeight <= 0) return null;

  const fullMask = new Uint8Array(canvasWidth * canvasHeight);
  fullMask.fill(255);

  const startX = Math.max(0, Math.floor(selection.x));
  const startY = Math.max(0, Math.floor(selection.y));
  const endX = Math.min(canvasWidth, Math.ceil(selection.x + selection.width));
  const endY = Math.min(canvasHeight, Math.ceil(selection.y + selection.height));

  if (selection.shape === 'rectangle') {
    for (let y = startY; y < endY; y += 1) {
      const rowOff = y * canvasWidth;
      for (let x = startX; x < endX; x += 1) {
        fullMask[rowOff + x] = 0;
      }
    }
  } else if (selection.shape === 'ellipse') {
    const cx = selection.x + selection.width / 2;
    const cy = selection.y + selection.height / 2;
    const rx = Math.max(1e-6, selection.width / 2);
    const ry = Math.max(1e-6, selection.height / 2);
    for (let y = startY; y < endY; y += 1) {
      const dy = (y + 0.5 - cy) / ry;
      const dy2 = dy * dy;
      const rowOff = y * canvasWidth;
      for (let x = startX; x < endX; x += 1) {
        const dx = (x + 0.5 - cx) / rx;
        if (dx * dx + dy2 <= 1) {
          fullMask[rowOff + x] = 0;
        }
      }
    }
  } else if (selection.shape === 'lasso') {
    for (let y = startY; y < endY; y += 1) {
      const ly = y + 0.5 - selection.y;
      const rowOff = y * canvasWidth;
      for (let x = startX; x < endX; x += 1) {
        const lx = x + 0.5 - selection.x;
        if (pointInPolygon(lx, ly, selection.points)) {
          fullMask[rowOff + x] = 0;
        }
      }
    }
  } else if (selection.shape === 'mask') {
    if (selection.mask && selection.mask.length >= selection.width * selection.height) {
      const src = selection.mask;
      for (let row = 0; row < selection.height; row += 1) {
        const gy = Math.round(selection.y) + row;
        if (gy < 0 || gy >= canvasHeight) continue;
        const dstRow = gy * canvasWidth;
        const srcRow = row * selection.width;
        for (let col = 0; col < selection.width; col += 1) {
          const gx = Math.round(selection.x) + col;
          if (gx < 0 || gx >= canvasWidth) continue;
          fullMask[dstRow + gx] = 255 - src[srcRow + col];
        }
      }
    } else if (selection.pixels) {
      const ctx = selection.pixels.getContext('2d');
      if (ctx && selection.pixels.width > 0 && selection.pixels.height > 0) {
        const src = ctx.getImageData(0, 0, selection.pixels.width, selection.pixels.height).data;
        const mw = selection.pixels.width;
        const mh = selection.pixels.height;
        for (let row = 0; row < mh; row += 1) {
          const gy = Math.round(selection.y) + row;
          if (gy < 0 || gy >= canvasHeight) continue;
          const dstRow = gy * canvasWidth;
          const srcRow = row * mw;
          for (let col = 0; col < mw; col += 1) {
            const gx = Math.round(selection.x) + col;
            if (gx < 0 || gx >= canvasWidth) continue;
            fullMask[dstRow + gx] = 255 - src[(srcRow + col) * 4 + 3];
          }
        }
      }
    }
  }

  return buildMaskMarquee(fullMask, canvasWidth, canvasHeight);
}
