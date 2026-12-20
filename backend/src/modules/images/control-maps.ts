import sharp, { type Metadata, type Sharp } from 'sharp';
import { ValidationError } from '../../app/errors/index.ts';

export type ControlMapKind = 'lineart' | 'canny' | 'depth' | 'pose-guide' | 'palette';

export interface PaletteColor {
  hex: string;
  ratio: number;
}

export type ControlMapFormat = 'png' | 'webp' | 'jpeg';

export interface ExtractControlMapOptions {
  kind: ControlMapKind;
  strength?: number;
  colorCount?: number;
  invert?: boolean;
  format?: ControlMapFormat;
}

interface ExtractControlMapBufferResult {
  buffer: Buffer;
  width: number;
  height: number;
  colors?: PaletteColor[];
}

const MAX_PROCESSING_EDGE = 2048;
const PALETTE_SAMPLE_EDGE = 160;
const PALETTE_CARD_WIDTH = 1200;
const PALETTE_CARD_HEIGHT = 420;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampByte(value: number): number {
  return Math.round(clamp(value, 0, 255));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHue(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  if (delta < 1e-5) return 0;
  let hue = 0;
  if (max === rn) {
    hue = ((gn - bn) / delta) % 6;
  } else if (max === gn) {
    hue = (bn - rn) / delta + 2;
  } else {
    hue = (rn - gn) / delta + 4;
  }
  const degrees = hue * 60;
  return degrees < 0 ? degrees + 360 : degrees;
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function encodeOutput(pipeline: Sharp, format: ControlMapFormat): Promise<Buffer> {
  if (format === 'webp') {
    return pipeline.webp({ quality: 92 }).toBuffer();
  }
  if (format === 'jpeg') {
    return pipeline
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 92 })
      .toBuffer();
  }
  return pipeline.png().toBuffer();
}

function buildGaussianKernel(sigma: number): Float32Array {
  const safeSigma = Math.max(0.3, sigma);
  const radius = Math.max(1, Math.min(24, Math.ceil(safeSigma * 2.5)));
  const size = radius * 2 + 1;
  const kernel = new Float32Array(size);
  const twoSigmaSq = 2 * safeSigma * safeSigma;
  let sum = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const weight = Math.exp(-(i * i) / twoSigmaSq);
    kernel[i + radius] = weight;
    sum += weight;
  }
  for (let i = 0; i < size; i += 1) {
    kernel[i] /= sum;
  }
  return kernel;
}

function gaussianBlurFloat(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const kernel = buildGaussianKernel(sigma);
  const radius = (kernel.length - 1) >> 1;
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sx = clamp(x + k, 0, width - 1);
        acc += src[rowOffset + sx] * kernel[k + radius];
      }
      temp[rowOffset + x] = acc;
    }
  }

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sy = clamp(y + k, 0, height - 1);
        acc += temp[sy * width + x] * kernel[k + radius];
      }
      dst[rowOffset + x] = acc;
    }
  }

  return dst;
}

function gaussianBlur3x3(src: Float32Array, width: number, height: number): Float32Array {
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      temp[row + x] = (src[row + xm] + 2 * src[row + x] + src[row + xp]) * 0.25;
    }
  }

  for (let y = 0; y < height; y += 1) {
    const ym = y > 0 ? (y - 1) * width : 0;
    const yc = y * width;
    const yp = y + 1 < height ? (y + 1) * width : (height - 1) * width;
    for (let x = 0; x < width; x += 1) {
      dst[yc + x] = (temp[ym + x] + 2 * temp[yc + x] + temp[yp + x]) * 0.25;
    }
  }

  return dst;
}

function extractLuminanceOnWhite(rgba: Buffer, width: number, height: number): Float32Array {
  const total = width * height;
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const o = i * 4;
    const a = rgba[o + 3] / 255;
    const invA = 1 - a;
    const r = (rgba[o] * a + 255 * invA) / 255;
    const g = (rgba[o + 1] * a + 255 * invA) / 255;
    const b = (rgba[o + 2] * a + 255 * invA) / 255;
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  return lum;
}

function computeSobel(
  src: Float32Array,
  width: number,
  height: number,
): { gx: Float32Array; gy: Float32Array; mag: Float32Array } {
  const total = width * height;
  const gx = new Float32Array(total);
  const gy = new Float32Array(total);
  const mag = new Float32Array(total);

  for (let y = 0; y < height; y += 1) {
    const ym = (y > 0 ? y - 1 : 0) * width;
    const yc = y * width;
    const yp = (y + 1 < height ? y + 1 : height - 1) * width;
    for (let x = 0; x < width; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;

      const p00 = src[ym + xm];
      const p01 = src[ym + x];
      const p02 = src[ym + xp];
      const p10 = src[yc + xm];
      const p12 = src[yc + xp];
      const p20 = src[yp + xm];
      const p21 = src[yp + x];
      const p22 = src[yp + xp];

      const vx = -p00 + p02 - 2 * p10 + 2 * p12 - p20 + p22;
      const vy = -p00 - 2 * p01 - p02 + p20 + 2 * p21 + p22;
      const idx = yc + x;
      gx[idx] = vx;
      gy[idx] = vy;
      mag[idx] = Math.hypot(vx, vy);
    }
  }

  return { gx, gy, mag };
}

function estimatePercentile(values: Float32Array, percentile: number, maxSamples = 65536): number {
  const total = values.length;
  if (total === 0) return 0;
  const step = Math.max(1, Math.floor(total / maxSamples));
  const sampleCount = Math.ceil(total / step);
  const samples = new Float32Array(sampleCount);
  let idx = 0;
  for (let i = 0; i < total; i += step) {
    samples[idx] = values[i];
    idx += 1;
  }
  samples.subarray(0, idx).sort();
  const pos = clamp(Math.floor((idx - 1) * percentile), 0, Math.max(0, idx - 1));
  return samples[pos];
}

function grayscaleToRgbBuffer(gray: Uint8Array): Buffer {
  const rgb = Buffer.allocUnsafe(gray.length * 3);
  for (let i = 0; i < gray.length; i += 1) {
    const v = gray[i];
    const o = i * 3;
    rgb[o] = v;
    rgb[o + 1] = v;
    rgb[o + 2] = v;
  }
  return rgb;
}

function runLineart(rgba: Buffer, width: number, height: number, strength: number, invert: boolean): Buffer {
  const lum = extractLuminanceOnWhite(rgba, width, height);
  const g1 = gaussianBlurFloat(lum, width, height, 0.8);
  const g2 = gaussianBlurFloat(lum, width, height, 2.2);
  const { mag } = computeSobel(g1, width, height);

  const total = width * height;
  const response = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const diff = g2[i] - g1[i];
    const dogDark = Math.max(diff, 0);
    const dogSym = Math.abs(diff) * 0.45;
    response[i] = dogDark * 2.8 + dogSym + (mag[i] / 4) * 0.85;
  }

  const p95 = Math.max(0.12, estimatePercentile(response, 0.95));
  const strengthNorm = clamp(strength, 1, 100) / 100;
  const sensitivity = 0.65 + strengthNorm * 1.15;
  const floor = Math.max(0.02, 0.14 - (strength - 50) * 0.0014);
  const denom = Math.max(0.08, p95 / sensitivity);

  const gray = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    const raw = clamp((response[i] - floor) / denom, 0, 1);
    const ink = raw > 0 ? raw ** 0.82 : 0;
    gray[i] = invert ? clampByte(ink * 255) : clampByte((1 - ink) * 255);
  }

  return grayscaleToRgbBuffer(gray);
}

function runCanny(rgba: Buffer, width: number, height: number, strength: number, invert: boolean): Buffer {
  const lum = extractLuminanceOnWhite(rgba, width, height);
  const blurred = gaussianBlur3x3(lum, width, height);
  const { gx, gy, mag } = computeSobel(blurred, width, height);

  const total = width * height;
  const nms = new Float32Array(total);
  let maxMag = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x;
      const m = mag[idx];
      if (m <= 1e-6) continue;

      let angle = (Math.atan2(gy[idx], gx[idx]) * 180) / Math.PI;
      if (angle < 0) angle += 180;

      let n1 = 0;
      let n2 = 0;
      if (angle < 22.5 || angle >= 157.5) {
        n1 = mag[idx - 1];
        n2 = mag[idx + 1];
      } else if (angle < 67.5) {
        n1 = mag[idx + width + 1];
        n2 = mag[idx - width - 1];
      } else if (angle < 112.5) {
        n1 = mag[idx - width];
        n2 = mag[idx + width];
      } else {
        n1 = mag[idx + width - 1];
        n2 = mag[idx - width + 1];
      }

      if (m >= n1 && m >= n2) {
        nms[idx] = m;
        if (m > maxMag) maxMag = m;
      }
    }
  }

  // strength in 1..100: higher strength lowers thresholds (more edges), matching low=0.08..0.22, high=0.20..0.45
  const t = (clamp(strength, 1, 100) - 1) / 99;
  const lowRatio = 0.22 - t * (0.22 - 0.08);
  const highRatio = 0.45 - t * (0.45 - 0.2);
  const scale = Math.max(0.25, maxMag);
  const lowThresh = lowRatio * scale;
  const highThresh = highRatio * scale;

  const edges = new Uint8Array(total);
  const stack: number[] = [];

  for (let i = 0; i < total; i += 1) {
    const v = nms[i];
    if (v >= highThresh) {
      edges[i] = 255;
      stack.push(i);
    } else if (v >= lowThresh) {
      edges[i] = 128;
    }
  }

  // Hysteresis edge tracking (8-connected)
  while (stack.length > 0) {
    const idx = stack.pop();
    if (idx === undefined) break;
    const x = idx % width;
    const y = (idx - x) / width;

    for (let dy = -1; dy <= 1; dy += 1) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      const nRow = ny * width;
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        if (nx < 0 || nx >= width) continue;
        const nIdx = nRow + nx;
        if (edges[nIdx] === 128) {
          edges[nIdx] = 255;
          stack.push(nIdx);
        }
      }
    }
  }

  for (let i = 0; i < total; i += 1) {
    const isEdge = edges[i] === 255;
    edges[i] = invert ? (isEdge ? 0 : 255) : isEdge ? 255 : 0;
  }

  return grayscaleToRgbBuffer(edges);
}

function runDepth(rgba: Buffer, width: number, height: number, strength: number, invert: boolean): Buffer {
  const lum = extractLuminanceOnWhite(rgba, width, height);
  const blurredFine = gaussianBlurFloat(lum, width, height, 1.2);
  const blurredMid = gaussianBlurFloat(lum, width, height, 4.5);
  const { mag } = computeSobel(blurredFine, width, height);

  const total = width * height;
  const sharpness = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const localContrast = Math.abs(blurredFine[i] - blurredMid[i]);
    sharpness[i] = Math.min(1, (mag[i] / 3.5) * 0.65 + localContrast * 2.2);
  }

  const minEdge = Math.min(width, height);
  const sharpnessSigma = clamp(minEdge * 0.03, 1.5, 16);
  const smoothSharpness = gaussianBlurFloat(sharpness, width, height, sharpnessSigma);
  const smoothLum = gaussianBlurFloat(lum, width, height, clamp(minEdge * 0.012, 1.0, 8));

  const sharpP95 = Math.max(0.05, estimatePercentile(smoothSharpness, 0.95));
  const detailWeight = 0.28 + (clamp(strength, 1, 100) / 100) * 0.2;
  const lumWeight = 0.24;
  const verticalWeight = 0.34;
  const centerWeight = 0.14;

  const rawDepth = new Float32Array(total);
  const invH = height > 1 ? 1 / (height - 1) : 0;
  const invW = width > 1 ? 1 / (width - 1) : 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const ny = height > 1 ? y * invH : 0.5;
    const dy = ny - 0.55;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const nx = width > 1 ? x * invW : 0.5;
      const dx = nx - 0.5;
      const radialPrior = Math.exp(-(dx * dx * 2.6 + dy * dy * 2.0));
      const sharpCue = clamp(smoothSharpness[idx] / sharpP95, 0, 1);

      rawDepth[idx] =
        smoothLum[idx] * lumWeight + ny * verticalWeight + sharpCue * detailWeight + radialPrior * centerWeight;
    }
  }

  const smoothDepth = gaussianBlurFloat(rawDepth, width, height, clamp(minEdge * 0.015, 1.0, 10));
  const lo = estimatePercentile(smoothDepth, 0.02);
  const hi = estimatePercentile(smoothDepth, 0.98);
  const span = Math.max(1e-4, hi - lo);

  const gray = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    const norm = clamp((smoothDepth[i] - lo) / span, 0, 1);
    gray[i] = invert ? clampByte((1 - norm) * 255) : clampByte(norm * 255);
  }

  return grayscaleToRgbBuffer(gray);
}

function runPoseGuide(rgba: Buffer, width: number, height: number, strength: number, invert: boolean): Buffer {
  const total = width * height;
  const strip = clamp(Math.floor(Math.min(width, height) * 0.04), 1, 6);

  // Sample border prototypes (top, sides, bottom) to handle background gradients gracefully
  const accum = {
    top: [0, 0, 0, 0],
    side: [0, 0, 0, 0],
    bottom: [0, 0, 0, 0],
  };
  let borderTotal = 0;
  let borderTransparent = 0;

  const pushBorder = (bucket: number[], o: number) => {
    bucket[0] += rgba[o];
    bucket[1] += rgba[o + 1];
    bucket[2] += rgba[o + 2];
    bucket[3] += 1;
    borderTotal += 1;
    if (rgba[o + 3] < 240) borderTransparent += 1;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const isTop = y < strip;
      const isBottom = y >= height - strip;
      const isSide = x < strip || x >= width - strip;
      if (!isTop && !isBottom && !isSide) continue;
      const o = (y * width + x) * 4;
      if (isTop) pushBorder(accum.top, o);
      else if (isBottom) pushBorder(accum.bottom, o);
      else pushBorder(accum.side, o);
    }
  }

  const prototypes: Array<[number, number, number]> = [];
  for (const bucket of [accum.top, accum.side, accum.bottom]) {
    if (bucket[3] > 0) {
      prototypes.push([bucket[0] / bucket[3], bucket[1] / bucket[3], bucket[2] / bucket[3]]);
    }
  }
  if (prototypes.length === 0) {
    prototypes.push([rgba[0] || 0, rgba[1] || 0, rgba[2] || 0]);
  }

  const hasAlphaBackdrop = borderTotal > 0 && borderTransparent / borderTotal > 0.05;
  const saliency = new Float32Array(total);
  let maxDist = 0;

  for (let i = 0; i < total; i += 1) {
    const o = i * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const a = rgba[o + 3] / 255;

    let minDist = Number.POSITIVE_INFINITY;
    for (const [pr, pg, pb] of prototypes) {
      const dr = r - pr;
      const dg = g - pg;
      const db = b - pb;
      const dist = Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
      if (dist < minDist) minDist = dist;
    }

    const colorSaliency = minDist / 255;
    const combined = hasAlphaBackdrop ? Math.max(a, colorSaliency * a) : colorSaliency;
    saliency[i] = combined;
    if (combined > maxDist) maxDist = combined;
  }

  const smoothSal = gaussianBlurFloat(saliency, width, height, 1.4);
  const normScale = Math.max(0.15, estimatePercentile(smoothSal, 0.96));
  const strengthNorm = clamp(strength, 1, 100) / 100;
  const silThreshold = clamp(0.38 - (strengthNorm - 0.5) * 0.24, 0.15, 0.58);

  const mask = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const v = clamp(smoothSal[i] / normScale, 0, 1);
    mask[i] = clamp((v - silThreshold * 0.7) / Math.max(0.12, 1 - silThreshold * 0.7), 0, 1);
  }

  // Morphological silhouette contour (3x3 dilation - erosion)
  const contour = new Float32Array(total);
  for (let y = 0; y < height; y += 1) {
    const ym = (y > 0 ? y - 1 : 0) * width;
    const yc = y * width;
    const yp = (y + 1 < height ? y + 1 : height - 1) * width;
    for (let x = 0; x < width; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      const v0 = mask[ym + xm];
      const v1 = mask[ym + x];
      const v2 = mask[ym + xp];
      const v3 = mask[yc + xm];
      const v4 = mask[yc + x];
      const v5 = mask[yc + xp];
      const v6 = mask[yp + xm];
      const v7 = mask[yp + x];
      const v8 = mask[yp + xp];
      const mx = Math.max(v0, v1, v2, v3, v4, v5, v6, v7, v8);
      const mn = Math.min(v0, v1, v2, v3, v4, v5, v6, v7, v8);
      contour[yc + x] = mx - mn;
    }
  }

  // Internal structural contours from Sobel on luminance, weighted strongly inside the silhouette
  const lum = extractLuminanceOnWhite(rgba, width, height);
  const smoothLum = gaussianBlurFloat(lum, width, height, 1.0);
  const { mag } = computeSobel(smoothLum, width, height);
  const edgeScale = Math.max(0.25, estimatePercentile(mag, 0.96));

  const rgb = Buffer.allocUnsafe(total * 3);
  for (let i = 0; i < total; i += 1) {
    const sil = mask[i];
    const outerLine = clamp(contour[i] * 2.4, 0, 1);
    const edgeNorm = clamp(mag[i] / edgeScale, 0, 1);
    const internalLine = clamp((edgeNorm - 0.14) * (0.28 + 0.95 * sil) * (0.85 + strengthNorm * 0.6), 0, 1);

    // Dark studio canvas + subtle silhouette fill + vivid cyan outer contour + crisp bright skeletal lines
    let r = 10 + sil * 34 + outerLine * 70 + internalLine * 225;
    let g = 12 + sil * 42 + outerLine * 220 + internalLine * 232;
    let b = 20 + sil * 68 + outerLine * 245 + internalLine * 245;

    if (invert) {
      r = 255 - clampByte(r);
      g = 255 - clampByte(g);
      b = 255 - clampByte(b);
    }

    const o = i * 3;
    rgb[o] = clampByte(r);
    rgb[o + 1] = clampByte(g);
    rgb[o + 2] = clampByte(b);
  }

  return rgb;
}

function extractDominantColors(rgba: Buffer, width: number, height: number, requestedK: number): PaletteColor[] {
  const k = clamp(Math.round(requestedK), 4, 10);
  const pixels: Array<[number, number, number]> = [];
  const total = width * height;

  for (let i = 0; i < total; i += 1) {
    const o = i * 4;
    if (rgba[o + 3] < 16) continue;
    pixels.push([rgba[o], rgba[o + 1], rgba[o + 2]]);
  }

  if (pixels.length === 0) {
    return [{ hex: '#808080', ratio: 1 }];
  }

  const rand = createSeededRandom(0x5eed1234);
  const centroids: Array<[number, number, number]> = [];

  // Pick initial centroid deterministically (middle sample)
  const firstIdx = Math.floor(pixels.length / 2);
  centroids.push([...pixels[firstIdx]]);

  const minDistSq = new Float64Array(pixels.length);
  minDistSq.fill(Number.POSITIVE_INFINITY);

  // K-Means++ seeding
  while (centroids.length < k) {
    const latest = centroids[centroids.length - 1];
    let totalDistSq = 0;

    for (let i = 0; i < pixels.length; i += 1) {
      const p = pixels[i];
      const dr = p[0] - latest[0];
      const dg = p[1] - latest[1];
      const db = p[2] - latest[2];
      const dSq = dr * dr + dg * dg + db * db;
      if (dSq < minDistSq[i]) {
        minDistSq[i] = dSq;
      }
      totalDistSq += minDistSq[i];
    }

    if (totalDistSq <= 1e-6) {
      // No additional distinct colors exist in the image
      break;
    }

    const target = rand() * totalDistSq;
    let cumulative = 0;
    let chosenIdx = pixels.length - 1;
    for (let i = 0; i < pixels.length; i += 1) {
      cumulative += minDistSq[i];
      if (cumulative >= target) {
        chosenIdx = i;
        break;
      }
    }
    centroids.push([...pixels[chosenIdx]]);
  }

  const clusterCount = centroids.length;
  const assignments = new Int32Array(pixels.length);
  const sumsR = new Float64Array(clusterCount);
  const sumsG = new Float64Array(clusterCount);
  const sumsB = new Float64Array(clusterCount);
  const counts = new Int32Array(clusterCount);

  // Lloyd's refinement iterations
  for (let iter = 0; iter < 20; iter += 1) {
    sumsR.fill(0);
    sumsG.fill(0);
    sumsB.fill(0);
    counts.fill(0);

    for (let i = 0; i < pixels.length; i += 1) {
      const p = pixels[i];
      let bestC = 0;
      let bestD = Number.POSITIVE_INFINITY;
      for (let c = 0; c < clusterCount; c += 1) {
        const cen = centroids[c];
        const dr = p[0] - cen[0];
        const dg = p[1] - cen[1];
        const db = p[2] - cen[2];
        const dSq = dr * dr + dg * dg + db * db;
        if (dSq < bestD) {
          bestD = dSq;
          bestC = c;
        }
      }
      assignments[i] = bestC;
      sumsR[bestC] += p[0];
      sumsG[bestC] += p[1];
      sumsB[bestC] += p[2];
      counts[bestC] += 1;
    }

    let maxShiftSq = 0;
    for (let c = 0; c < clusterCount; c += 1) {
      if (counts[c] === 0) continue;
      const nr = sumsR[c] / counts[c];
      const ng = sumsG[c] / counts[c];
      const nb = sumsB[c] / counts[c];
      const dr = nr - centroids[c][0];
      const dg = ng - centroids[c][1];
      const db = nb - centroids[c][2];
      const shiftSq = dr * dr + dg * dg + db * db;
      if (shiftSq > maxShiftSq) maxShiftSq = shiftSq;
      centroids[c] = [nr, ng, nb];
    }

    if (maxShiftSq < 0.25) break;
  }

  // Merge identical rounded hex colors and sort by dominance (ratio desc, hue asc tie-break)
  const merged = new Map<string, { hex: string; count: number; r: number; g: number; b: number }>();
  for (let c = 0; c < clusterCount; c += 1) {
    const count = counts[c];
    if (count <= 0) continue;
    const r = clampByte(centroids[c][0]);
    const g = clampByte(centroids[c][1]);
    const b = clampByte(centroids[c][2]);
    const hex = rgbToHex(r, g, b);
    const existing = merged.get(hex);
    if (existing) {
      existing.count += count;
    } else {
      merged.set(hex, { hex, count, r, g, b });
    }
  }

  const totalAssigned = Array.from(merged.values()).reduce((sum, item) => sum + item.count, 0) || 1;
  return Array.from(merged.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return rgbToHue(a.r, a.g, a.b) - rgbToHue(b.r, b.g, b.b);
    })
    .map((item) => ({
      hex: item.hex,
      ratio: Number((item.count / totalAssigned).toFixed(4)),
    }));
}

function renderPaletteCardSvg(colors: PaletteColor[]): string {
  const width = PALETTE_CARD_WIDTH;
  const height = PALETTE_CARD_HEIGHT;
  const padX = 24;
  const padTop = 58;
  const padBottom = 24;
  const gap = 14;
  const count = Math.max(1, colors.length);
  const availW = width - padX * 2 - gap * (count - 1);
  const swatchW = availW / count;
  const swatchH = height - padTop - padBottom;
  const hexFontSize = count >= 9 ? 14 : count >= 7 ? 16 : 20;
  const pctFontSize = count >= 9 ? 12 : count >= 7 ? 13 : 15;

  const swatches = colors
    .map((color, index) => {
      const x = padX + index * (swatchW + gap);
      const y = padTop;
      const r = Number.parseInt(color.hex.slice(1, 3), 16);
      const g = Number.parseInt(color.hex.slice(3, 5), 16);
      const b = Number.parseInt(color.hex.slice(5, 7), 16);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const textColor = lum > 152 ? '#111827' : '#F9FAFB';
      const subTextColor = lum > 152 ? '#374151' : '#E5E7EB';
      const badgeFill = lum > 152 ? 'rgba(255,255,255,0.48)' : 'rgba(15,23,42,0.42)';
      const pctText = `${(color.ratio * 100).toFixed(1)}%`;
      const cx = x + swatchW / 2;
      const badgeHeight = 62;
      const badgeY = y + swatchH - badgeHeight - 12;
      const badgeX = x + 8;
      const badgeW = Math.max(20, swatchW - 16);

      return [
        `<rect x="${x.toFixed(1)}" y="${y}" width="${swatchW.toFixed(1)}" height="${swatchH}" rx="14" ry="14" fill="${color.hex}" />`,
        `<rect x="${badgeX.toFixed(1)}" y="${badgeY}" width="${badgeW.toFixed(1)}" height="${badgeHeight}" rx="10" ry="10" fill="${badgeFill}" />`,
        `<text x="${cx.toFixed(1)}" y="${badgeY + 26}" text-anchor="middle" fill="${textColor}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="${hexFontSize}" font-weight="700">${color.hex}</text>`,
        `<text x="${cx.toFixed(1)}" y="${badgeY + 48}" text-anchor="middle" fill="${subTextColor}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif" font-size="${pctFontSize}" font-weight="600">${pctText}</text>`,
      ].join('\n');
    })
    .join('\n');

  return [
    `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">`,
    `<rect width="${width}" height="${height}" fill="#111318" />`,
    `<text x="${padX}" y="36" fill="#F3F4F6" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif" font-size="18" font-weight="700" letter-spacing="1.2">COLOR PALETTE</text>`,
    `<text x="${width - padX}" y="36" text-anchor="end" fill="#9CA3AF" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="14">${colors.length} SWATCHES</text>`,
    swatches,
    '</svg>',
  ].join('\n');
}

export async function extractControlMapBuffer(
  sourceBuffer: Buffer,
  options: ExtractControlMapOptions,
): Promise<ExtractControlMapBufferResult> {
  const format: ControlMapFormat = options.format ?? 'png';
  const strength = clamp(options.strength ?? 50, 1, 100);
  const colorCount = clamp(Math.round(options.colorCount ?? 6), 4, 10);
  const invert = Boolean(options.invert);

  let metadata: Metadata;
  try {
    metadata = await sharp(sourceBuffer).rotate().metadata();
  } catch {
    throw new ValidationError('INVALID_IMAGE', '无法解析输入图片，请确认文件为有效图像格式');
  }

  const rawWidth = metadata.width || 0;
  const rawHeight = metadata.height || 0;
  if (rawWidth <= 0 || rawHeight <= 0) {
    throw new ValidationError('INVALID_IMAGE', '无法读取输入图片的宽高信息');
  }

  if (options.kind === 'palette') {
    const samplePipeline = sharp(sourceBuffer)
      .rotate()
      .resize({
        width: PALETTE_SAMPLE_EDGE,
        height: PALETTE_SAMPLE_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .ensureAlpha()
      .raw();
    const { data, info } = await samplePipeline.toBuffer({ resolveWithObject: true });
    const colors = extractDominantColors(data, info.width, info.height, colorCount);
    const svg = renderPaletteCardSvg(colors);
    const cardBuffer = await encodeOutput(sharp(Buffer.from(svg, 'utf8')), format);
    return {
      buffer: cardBuffer,
      width: PALETTE_CARD_WIDTH,
      height: PALETTE_CARD_HEIGHT,
      colors,
    };
  }

  let decodePipeline = sharp(sourceBuffer).rotate();
  if (Math.max(rawWidth, rawHeight) > MAX_PROCESSING_EDGE) {
    decodePipeline = decodePipeline.resize({
      width: MAX_PROCESSING_EDGE,
      height: MAX_PROCESSING_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  const { data: rgba, info } = await decodePipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;

  let outputRgb: Buffer;
  switch (options.kind) {
    case 'lineart':
      outputRgb = runLineart(rgba, width, height, strength, invert);
      break;
    case 'canny':
      outputRgb = runCanny(rgba, width, height, strength, invert);
      break;
    case 'depth':
      outputRgb = runDepth(rgba, width, height, strength, invert);
      break;
    case 'pose-guide':
      outputRgb = runPoseGuide(rgba, width, height, strength, invert);
      break;
  }

  const encoded = await encodeOutput(
    sharp(outputRgb, {
      raw: {
        width,
        height,
        channels: 3,
      },
    }),
    format,
  );

  return {
    buffer: encoded,
    width,
    height,
  };
}
