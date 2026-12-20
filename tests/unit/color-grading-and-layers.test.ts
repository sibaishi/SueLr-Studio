import { describe, expect, it } from 'vitest';
import {
  computeOutpaintExpandForRatio,
  flipDocumentPixels,
  rotateDocument90,
} from '@/domains/workflow/components/node-canvas/canvasDocument';
import {
  applyClippingOverlay,
  applyColorGradingToImageData,
  applyReferenceColorTransfer,
  CURVE_PRESETS,
  cloneColorGradingParams,
  computeAutoToneParams,
  computeColorTransferStats,
  computeHistogram,
  computeWhiteBalanceFromSample,
  DEFAULT_COLOR_GRADING,
  isDefaultColorGrading,
  sampleFreeCurve,
} from '@/domains/workflow/components/node-canvas/colorGrading';
import { applyCubeLutToImageData, parseCubeLut } from '@/domains/workflow/components/node-canvas/cubeLut';
import { BLEND_MODES } from '@/domains/workflow/components/node-canvas/types';
import { invertSelectionMask, magicWandSelect } from '@/domains/workflow/components/nodeCanvasSelection';

describe('color grading engine', () => {
  it('treats default parameters as a no-op and preserves alpha', () => {
    expect(isDefaultColorGrading(DEFAULT_COLOR_GRADING)).toBe(true);
    const pixels = new Uint8ClampedArray([120, 80, 200, 255, 45, 90, 15, 0]);
    const snapshot = new Uint8ClampedArray(pixels);

    applyColorGradingToImageData(pixels, DEFAULT_COLOR_GRADING);
    expect(Array.from(pixels)).toEqual(Array.from(snapshot));
  });

  it('brightens pixels on positive exposure and darkens on negative exposure while skipping transparent pixels', () => {
    const brightenPixels = new Uint8ClampedArray([100, 100, 100, 255, 80, 90, 100, 0]);
    const brightParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    brightParams.exposure = 50;
    applyColorGradingToImageData(brightenPixels, brightParams);

    expect(brightenPixels[0]).toBeGreaterThan(180);
    expect(brightenPixels[1]).toBeGreaterThan(180);
    expect(brightenPixels[2]).toBeGreaterThan(180);
    expect(brightenPixels[3]).toBe(255);
    // Transparent pixel untouched
    expect(Array.from(brightenPixels.slice(4, 8))).toEqual([80, 90, 100, 0]);

    const darkenPixels = new Uint8ClampedArray([160, 140, 120, 255]);
    const darkParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    darkParams.exposure = -50;
    applyColorGradingToImageData(darkenPixels, darkParams);

    expect(darkenPixels[0]).toBeLessThan(100);
    expect(darkenPixels[1]).toBeLessThan(90);
    expect(darkenPixels[2]).toBeLessThan(80);
  });

  it('desaturates colored pixels to grayscale when saturation is -100', () => {
    const pixels = new Uint8ClampedArray([220, 60, 40, 255, 30, 180, 240, 255]);
    const params = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    params.saturation = -100;

    applyColorGradingToImageData(pixels, params);
    expect(pixels[0]).toBe(pixels[1]);
    expect(pixels[1]).toBe(pixels[2]);
    expect(pixels[4]).toBe(pixels[5]);
    expect(pixels[5]).toBe(pixels[6]);
  });

  it('warms red over blue on positive temperature and cools blue over red on negative temperature', () => {
    const warmPixels = new Uint8ClampedArray([128, 128, 128, 255]);
    const warmParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    warmParams.temperature = 60;
    applyColorGradingToImageData(warmPixels, warmParams);
    expect(warmPixels[0]).toBeGreaterThan(128);
    expect(warmPixels[2]).toBeLessThan(128);
    expect(warmPixels[0]).toBeGreaterThan(warmPixels[2]);

    const coolPixels = new Uint8ClampedArray([128, 128, 128, 255]);
    const coolParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    coolParams.temperature = -60;
    applyColorGradingToImageData(coolPixels, coolParams);
    expect(coolPixels[2]).toBeGreaterThan(128);
    expect(coolPixels[0]).toBeLessThan(128);
  });

  it('clamps levels and tone curve outputs cleanly to [0, 255]', () => {
    const pixels = new Uint8ClampedArray([20, 128, 240, 255]);
    const params = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    params.levelsBlack = 30;
    params.levelsWhite = 220;
    params.levelsGamma = 1.4;
    params.curve = [0, 40, 150, 230, 255];

    applyColorGradingToImageData(pixels, params);
    expect(pixels[0]).toBe(0);
    expect(pixels[2]).toBe(255);
    expect(pixels[1]).toBeGreaterThan(128);
    expect(pixels[1]).toBeLessThanOrEqual(255);
  });

  it('applies selective HSL band shift without altering unrelated hue bands', () => {
    // Pixel 0: pure red (H=0°), Pixel 1: pure blue (H=240°)
    const pixels = new Uint8ClampedArray([220, 40, 40, 255, 40, 40, 220, 255]);
    const params = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    params.hsl.red.hue = 50;
    params.hsl.red.lightness = 20;

    applyColorGradingToImageData(pixels, params);
    // Red pixel shifts noticeably warmer/greener (toward orange/yellow)
    expect(pixels[1]).toBeGreaterThan(70);
    // Pure blue pixel remains untouched by red-band adjustment
    expect(Array.from(pixels.slice(4, 8))).toEqual([40, 40, 220, 255]);
  });

  it('computes reference color transfer statistics and shifts target toward reference palette', () => {
    // Reference: bright warm orange-gold palette (+ one transparent pixel ignored)
    const reference = new Uint8ClampedArray([240, 180, 90, 255, 220, 150, 70, 255, 250, 190, 110, 255, 0, 0, 255, 0]);
    // Target: cool dark blue palette
    const target = new Uint8ClampedArray([40, 70, 140, 255, 50, 80, 160, 255, 30, 60, 130, 255]);

    const refStats = computeColorTransferStats(reference);
    const targetStats = computeColorTransferStats(target);

    expect(refStats.pixelCount).toBe(3);
    expect(targetStats.pixelCount).toBe(3);
    expect(refStats.meanL).toBeGreaterThan(targetStats.meanL);
    expect(refStats.meanC).toBeGreaterThan(targetStats.meanC);

    // strength = 0 should be a no-op
    const noopTarget = new Uint8ClampedArray(target);
    applyReferenceColorTransfer(noopTarget, refStats, targetStats, 0);
    expect(Array.from(noopTarget)).toEqual(Array.from(target));

    // strength = 1 shifts target toward warmer, brighter reference
    const shifted = new Uint8ClampedArray(target);
    applyReferenceColorTransfer(shifted, refStats, targetStats, 1);
    const shiftedStats = computeColorTransferStats(shifted);
    expect(shiftedStats.meanL).toBeGreaterThan(targetStats.meanL + 50);
    expect(shiftedStats.meanC).toBeGreaterThan(targetStats.meanC + 50);
  });
});

describe('layer blend modes & outpaint ratio calculations', () => {
  it('exposes all 15 canvas layer blend modes', () => {
    expect(BLEND_MODES).toHaveLength(15);
    const modes = BLEND_MODES.map(([mode]) => mode);
    expect(modes).toContain('source-over');
    expect(modes).toContain('multiply');
    expect(modes).toContain('screen');
    expect(modes).toContain('overlay');
    expect(modes).toContain('luminosity');
  });

  it('computes horizontal, vertical, uniform, and zero outpaint expansion accurately', () => {
    // Square 512x512 -> 16:9 expands left/right only
    const wide = computeOutpaintExpandForRatio(512, 512, '16:9');
    expect(wide.top).toBe(0);
    expect(wide.bottom).toBe(0);
    expect(wide.left).toBeGreaterThan(0);
    expect(wide.right).toBeGreaterThan(0);
    expect((512 + wide.left + wide.right) / 512).toBeCloseTo(16 / 9, 1);

    // Landscape 800x450 -> 9:16 expands top/bottom only
    const tall = computeOutpaintExpandForRatio(800, 450, '9:16');
    expect(tall.left).toBe(0);
    expect(tall.right).toBe(0);
    expect(tall.top).toBeGreaterThan(0);
    expect(tall.bottom).toBeGreaterThan(0);
    expect(800 / (450 + tall.top + tall.bottom)).toBeCloseTo(9 / 16, 1);

    // Matching ratio expands evenly on all 4 sides
    const same = computeOutpaintExpandForRatio(512, 512, '1:1');
    expect(same.left).toBeGreaterThan(0);
    expect(same.right).toBe(same.left);
    expect(same.top).toBeGreaterThan(0);
    expect(same.bottom).toBe(same.top);

    // Free/invalid ratio returns zero expansion
    expect(computeOutpaintExpandForRatio(512, 512, '自由')).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
  });
});

function buildCubeText(
  size: number,
  mapFn: (r: number, g: number, b: number) => [number, number, number],
  title = 'Test LUT',
): string {
  const lines = [
    `# Synthetic ${size}x${size}x${size} LUT`,
    `TITLE "${title}"`,
    `LUT_3D_SIZE ${size}`,
    'DOMAIN_MIN 0 0 0',
    'DOMAIN_MAX 1 1 1',
  ];
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const [or, og, ob] = mapFn(r / (size - 1), g / (size - 1), b / (size - 1));
        lines.push(`${or.toFixed(6)} ${og.toFixed(6)} ${ob.toFixed(6)}`);
      }
    }
  }
  return lines.join('\n');
}

describe('pro color grading suite (3D LUT, RGB curves, color wheels, spatial optics, scopes)', () => {
  it('parses valid 2x2x2 and 3x3x3 .cube 3D LUTs and rejects invalid or 1D LUTs', () => {
    const cube2 = parseCubeLut(
      buildCubeText(2, (r, g, b) => [1 - r, g, b], 'Invert Red'),
      'fallback.cube',
    );
    expect(cube2.name).toBe('Invert Red');
    expect(cube2.size).toBe(2);
    expect(cube2.table.length).toBe(2 * 2 * 2 * 3);

    const cube3 = parseCubeLut(buildCubeText(3, (r, g, b) => [b, g, r], 'Swap RB'));
    expect(cube3.size).toBe(3);
    expect(cube3.table.length).toBe(3 * 3 * 3 * 3);

    // Reject 1D-only LUT
    expect(() => parseCubeLut('LUT_1D_SIZE 4\n0 0 0\n0.3 0.3 0.3\n0.7 0.7 0.7\n1 1 1')).toThrow(/1D LUT/);
    // Reject invalid size
    expect(() => parseCubeLut('LUT_3D_SIZE 1\n0 0 0')).toThrow(/尺寸无效/);
    // Reject mismatched entry count
    expect(() => parseCubeLut('LUT_3D_SIZE 2\n0 0 0\n1 1 1')).toThrow(/数量不匹配/);
  });

  it('applies 3D .cube LUT with trilinear interpolation and strength blending', () => {
    // Channel-swap LUT: R <-> B
    const swapLut = parseCubeLut(buildCubeText(3, (r, g, b) => [b, g, r], 'SwapRB'));

    // Midpoint test with strength = 1: (200, 100, 50) -> (50, 100, 200)
    const fullPixels = new Uint8ClampedArray([200, 100, 50, 255, 10, 20, 30, 0]);
    applyCubeLutToImageData(fullPixels, swapLut, 1);
    expect(fullPixels[0]).toBeCloseTo(50, 0);
    expect(fullPixels[1]).toBeCloseTo(100, 0);
    expect(fullPixels[2]).toBeCloseTo(200, 0);
    // Transparent pixel untouched
    expect(Array.from(fullPixels.slice(4, 8))).toEqual([10, 20, 30, 0]);

    // 50% strength blend: (200, 100, 50) -> (125, 100, 125)
    const halfPixels = new Uint8ClampedArray([200, 100, 50, 255]);
    applyCubeLutToImageData(halfPixels, swapLut, 0.5);
    expect(Math.abs(halfPixels[0] - 125)).toBeLessThanOrEqual(1);
    expect(Math.abs(halfPixels[1] - 100)).toBeLessThanOrEqual(1);
    expect(Math.abs(halfPixels[2] - 125)).toBeLessThanOrEqual(1);
  });

  it('samples monotonic free curves accurately and applies 4-channel RGB curves independently', () => {
    expect(CURVE_PRESETS.length).toBe(4);

    // Monotonicity check on S-contrast curve
    const sCurve = CURVE_PRESETS.find((p) => p.id === 's-contrast')?.points ?? [];
    let prev = -1;
    for (let x = 0; x <= 255; x += 5) {
      const y = sampleFreeCurve(sCurve, x);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-6);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(255);
      prev = y;
    }

    // Independent Red channel curve lift leaves Green and Blue untouched
    const pixels = new Uint8ClampedArray([128, 128, 128, 255]);
    const params = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    params.curves.r = [
      { x: 0, y: 0 },
      { x: 128, y: 196 },
      { x: 255, y: 255 },
    ];
    expect(isDefaultColorGrading(params)).toBe(false);

    applyColorGradingToImageData(pixels, params);
    expect(pixels[0]).toBeGreaterThan(185);
    expect(pixels[1]).toBe(128);
    expect(pixels[2]).toBe(128);
  });

  it('tints shadows and highlights independently with 3-way color wheels', () => {
    // Pixel 0: dark shadow (40, 40, 40); Pixel 1: bright highlight (210, 210, 210)
    const pixels = new Uint8ClampedArray([40, 40, 40, 255, 210, 210, 210, 255]);
    const params = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    params.wheels.shadows = { hue: 220, saturation: 70, luminance: 0 }; // Cool blue shadows
    params.wheels.highlights = { hue: 30, saturation: 70, luminance: 0 }; // Warm orange highlights

    applyColorGradingToImageData(pixels, params);
    // Shadow pixel shifts cooler (blue > red)
    expect(pixels[2]).toBeGreaterThan(pixels[0] + 15);
    // Highlight pixel shifts warmer (red > blue)
    expect(pixels[0 + 4]).toBeGreaterThan(pixels[2 + 4] + 15);
  });

  it('applies spatial optics: vignette darkens corners, grain adds deterministic variance, and clarity/sharpen/dehaze/bloom run cleanly', () => {
    const width = 16;
    const height = 16;
    const makeFlatGray = () => {
      const buf = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = 140;
        buf[i + 1] = 140;
        buf[i + 2] = 140;
        buf[i + 3] = 255;
      }
      return buf;
    };

    // Vignette: negative amount darkens corners vs center
    const vigPixels = makeFlatGray();
    const vigParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    vigParams.vignetteAmount = -80;
    vigParams.vignetteFeather = 60;
    applyColorGradingToImageData(vigPixels, vigParams, { width, height });
    const cornerLuma = vigPixels[0];
    const centerIdx = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
    const centerLuma = vigPixels[centerIdx];
    expect(cornerLuma).toBeLessThan(centerLuma - 20);

    // Film grain: adds deterministic variance on flat surface
    const grainPixelsA = makeFlatGray();
    const grainPixelsB = makeFlatGray();
    const grainParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    grainParams.grainAmount = 75;
    grainParams.grainSize = 1.5;
    applyColorGradingToImageData(grainPixelsA, grainParams, { width, height });
    applyColorGradingToImageData(grainPixelsB, grainParams, { width, height });
    expect(Array.from(grainPixelsA)).toEqual(Array.from(grainPixelsB));
    const uniqueValues = new Set<number>();
    for (let i = 0; i < grainPixelsA.length; i += 4) {
      uniqueValues.add(grainPixelsA[i]);
    }
    expect(uniqueValues.size).toBeGreaterThan(5);

    // Dehaze + Clarity + Sharpen + Bloom on checkerboard/bright edge pattern
    const optPixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        const bright = (x + y) % 2 === 0 ? 245 : 70;
        optPixels[idx] = bright;
        optPixels[idx + 1] = bright;
        optPixels[idx + 2] = bright;
        optPixels[idx + 3] = x === 0 && y === 0 ? 0 : 255;
      }
    }
    const optParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    optParams.dehaze = 35;
    optParams.clarity = 45;
    optParams.sharpen = 50;
    optParams.bloomAmount = 40;
    applyColorGradingToImageData(optPixels, optParams, { width, height });
    // Transparent corner untouched
    expect(optPixels[3]).toBe(0);
    // All values valid uint8
    for (let i = 0; i < optPixels.length; i += 1) {
      expect(Number.isFinite(optPixels[i])).toBe(true);
      expect(optPixels[i]).toBeGreaterThanOrEqual(0);
      expect(optPixels[i]).toBeLessThanOrEqual(255);
    }
  });

  it('computes normalized histogram with clipping ratios and paints clipping overlay accurately', () => {
    // 4 opaque pixels: 1 shadow clipped (1,1,1), 1 highlight clipped (254,254,254), 2 midtones + 1 transparent
    const pixels = new Uint8ClampedArray([
      1, 1, 1, 255, 254, 254, 254, 255, 128, 128, 128, 255, 128, 128, 128, 255, 255, 255, 255, 0,
    ]);

    const hist = computeHistogram(pixels, 32);
    expect(hist.bins).toBe(32);
    expect(hist.r).toHaveLength(32);
    expect(hist.luma).toHaveLength(32);
    expect(Math.max(...hist.r)).toBe(1);
    expect(Math.max(...hist.luma)).toBe(1);
    expect(hist.clippedHighRatio).toBeCloseTo(0.25, 4);
    expect(hist.clippedLowRatio).toBeCloseTo(0.25, 4);

    // Apply clipping overlay for both high and low
    applyClippingOverlay(pixels, true, true);
    // Low clipped -> #0a84ff (10, 132, 255)
    expect(Array.from(pixels.slice(0, 3))).toEqual([10, 132, 255]);
    // High clipped -> #ff3b30 (255, 59, 48)
    expect(Array.from(pixels.slice(4, 7))).toEqual([255, 59, 48]);
    // Midtone untouched
    expect(Array.from(pixels.slice(8, 11))).toEqual([128, 128, 128]);
    // Transparent pixel untouched
    expect(Array.from(pixels.slice(16, 20))).toEqual([255, 255, 255, 0]);
  });

  it('computes neutralizing white balance from warm/cool samples and auto-tone parameters', () => {
    const warmCorrection = computeWhiteBalanceFromSample(170, 140, 110);
    expect(warmCorrection.temperature).toBeLessThan(-20);

    const coolCorrection = computeWhiteBalanceFromSample(110, 140, 175);
    expect(coolCorrection.temperature).toBeGreaterThan(20);

    const neutralCorrection = computeWhiteBalanceFromSample(128, 128, 128);
    expect(neutralCorrection).toEqual({ temperature: 0, tint: 0 });

    // Underexposed low-contrast image -> auto-tone lifts exposure and contrast
    const darkLowContrast = new Uint8ClampedArray(64 * 4);
    for (let i = 0; i < darkLowContrast.length; i += 4) {
      const v = 35 + ((i / 4) % 30);
      darkLowContrast[i] = v;
      darkLowContrast[i + 1] = v;
      darkLowContrast[i + 2] = v;
      darkLowContrast[i + 3] = 255;
    }
    const autoParams = computeAutoToneParams(darkLowContrast, DEFAULT_COLOR_GRADING);
    expect(autoParams.exposure).toBeGreaterThan(10);
    expect(autoParams.contrast).toBeGreaterThan(0);
    expect(autoParams.whites).toBeGreaterThan(0);
  });

  it('applies Gaussian blurAmount smoothing, dofBlur focus-band preservation, and RGB invert preserving alpha', () => {
    // 1. Gaussian blur smooths a sharp 0/255 vertical step edge
    const width = 16;
    const height = 16;
    const stepPixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        const v = x < 8 ? 0 : 255;
        stepPixels[idx] = v;
        stepPixels[idx + 1] = v;
        stepPixels[idx + 2] = v;
        stepPixels[idx + 3] = 255;
      }
    }
    const blurParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    blurParams.blurAmount = 45;
    expect(isDefaultColorGrading(blurParams)).toBe(false);
    applyColorGradingToImageData(stepPixels, blurParams, { width, height });
    const leftOfEdge = stepPixels[(8 * width + 7) * 4];
    const rightOfEdge = stepPixels[(8 * width + 8) * 4];
    expect(leftOfEdge).toBeGreaterThan(30);
    expect(leftOfEdge).toBeLessThan(220);
    expect(rightOfEdge).toBeGreaterThan(30);
    expect(rightOfEdge).toBeLessThan(220);
    expect(rightOfEdge - leftOfEdge).toBeLessThan(120);

    // 2. DoF blur preserves center focus band while blurring top & bottom stripes
    const dofW = 16;
    const dofH = 20;
    const stripePixels = new Uint8ClampedArray(dofW * dofH * 4);
    for (let y = 0; y < dofH; y += 1) {
      for (let x = 0; x < dofW; x += 1) {
        const idx = (y * dofW + x) * 4;
        const v = x % 2 === 0 ? 0 : 255;
        stripePixels[idx] = v;
        stripePixels[idx + 1] = v;
        stripePixels[idx + 2] = v;
        stripePixels[idx + 3] = 255;
      }
    }
    const dofParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    dofParams.dofBlur = 70;
    dofParams.dofFocusY = 50;
    expect(isDefaultColorGrading(dofParams)).toBe(false);
    applyColorGradingToImageData(stripePixels, dofParams, { width: dofW, height: dofH });
    const centerContrast = Math.abs(stripePixels[(10 * dofW + 5) * 4] - stripePixels[(10 * dofW + 4) * 4]);
    const topContrast = Math.abs(stripePixels[(0 * dofW + 5) * 4] - stripePixels[(0 * dofW + 4) * 4]);
    const bottomContrast = Math.abs(
      stripePixels[((dofH - 1) * dofW + 5) * 4] - stripePixels[((dofH - 1) * dofW + 4) * 4],
    );
    expect(centerContrast).toBe(255);
    expect(topContrast).toBeLessThan(40);
    expect(bottomContrast).toBeLessThan(40);

    // 3. Invert flips RGB while preserving opaque/semi-transparent alpha and skipping alpha=0
    const invertPixels = new Uint8ClampedArray([10, 128, 250, 255, 55, 100, 200, 128, 99, 88, 77, 0]);
    const invertParams = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
    invertParams.invert = true;
    expect(isDefaultColorGrading(invertParams)).toBe(false);
    applyColorGradingToImageData(invertPixels, invertParams);
    expect(Array.from(invertPixels.slice(0, 4))).toEqual([245, 127, 5, 255]);
    expect(Array.from(invertPixels.slice(4, 8))).toEqual([200, 155, 55, 128]);
    expect(Array.from(invertPixels.slice(8, 12))).toEqual([99, 88, 77, 0]);
  });
});

describe('document geometry transforms (flip & 90° rotate)', () => {
  const makePixelDoc = () => {
    // 3x2 document with unique RGB markers at every pixel:
    // Row 0: (10,0,0) (20,0,0) (30,0,0)
    // Row 1: (40,0,0) (50,0,0) (60,0,0)
    const baseData = new Uint8ClampedArray([
      10, 0, 0, 255, 20, 0, 0, 255, 30, 0, 0, 255, 40, 0, 0, 255, 50, 0, 0, 255, 60, 0, 0, 255,
    ]);
    // 1x1 offset overlay layer at (0, 0) -> red marker (255, 1, 2, 255)
    const overlayData = new Uint8ClampedArray([255, 1, 2, 255]);
    return {
      width: 3,
      height: 2,
      activeId: 'base',
      layers: [
        { id: 'base', name: '原图', x: 0, y: 0, pixels: { data: baseData, width: 3, height: 2 } },
        { id: 'overlay', name: '贴纸', x: 0, y: 0, pixels: { data: overlayData, width: 1, height: 1 } },
      ],
    };
  };

  const pixelR = (buf: { data: Uint8ClampedArray; width: number }, x: number, y: number) =>
    buf.data[(y * buf.width + x) * 4];

  it('flips all layers horizontally and vertically while mirroring layer offsets', () => {
    const doc = makePixelDoc();

    const hFlipped = flipDocumentPixels(doc, 'horizontal');
    expect(hFlipped.width).toBe(3);
    expect(hFlipped.height).toBe(2);
    expect(pixelR(hFlipped.layers[0].pixels, 0, 0)).toBe(30);
    expect(pixelR(hFlipped.layers[0].pixels, 2, 0)).toBe(10);
    expect(pixelR(hFlipped.layers[0].pixels, 0, 1)).toBe(60);
    expect(pixelR(hFlipped.layers[0].pixels, 2, 1)).toBe(40);
    expect(hFlipped.layers[1].x).toBe(2);
    expect(hFlipped.layers[1].y).toBe(0);

    const vFlipped = flipDocumentPixels(doc, 'vertical');
    expect(vFlipped.width).toBe(3);
    expect(vFlipped.height).toBe(2);
    expect(pixelR(vFlipped.layers[0].pixels, 0, 0)).toBe(40);
    expect(pixelR(vFlipped.layers[0].pixels, 2, 0)).toBe(60);
    expect(pixelR(vFlipped.layers[0].pixels, 0, 1)).toBe(10);
    expect(pixelR(vFlipped.layers[0].pixels, 2, 1)).toBe(30);
    expect(vFlipped.layers[1].x).toBe(0);
    expect(vFlipped.layers[1].y).toBe(1);
  });

  it('rotates all layers 90° CW and CCW, swapping dimensions and mapping corners accurately', () => {
    const doc = makePixelDoc();

    const cw = rotateDocument90(doc, 'cw');
    expect(cw.width).toBe(2);
    expect(cw.height).toBe(3);
    expect(cw.layers[0].pixels.width).toBe(2);
    expect(cw.layers[0].pixels.height).toBe(3);
    // Original TL(10)->TR(1,0), TR(30)->BR(1,2), BL(40)->TL(0,0), BR(60)->BL(0,2)
    expect(pixelR(cw.layers[0].pixels, 1, 0)).toBe(10);
    expect(pixelR(cw.layers[0].pixels, 1, 2)).toBe(30);
    expect(pixelR(cw.layers[0].pixels, 0, 0)).toBe(40);
    expect(pixelR(cw.layers[0].pixels, 0, 2)).toBe(60);
    expect(cw.layers[1].x).toBe(1);
    expect(cw.layers[1].y).toBe(0);

    const ccw = rotateDocument90(doc, 'ccw');
    expect(ccw.width).toBe(2);
    expect(ccw.height).toBe(3);
    // Original TL(10)->BL(0,2), TR(30)->TL(0,0), BL(40)->BR(1,2), BR(60)->TR(1,0)
    expect(pixelR(ccw.layers[0].pixels, 0, 2)).toBe(10);
    expect(pixelR(ccw.layers[0].pixels, 0, 0)).toBe(30);
    expect(pixelR(ccw.layers[0].pixels, 1, 2)).toBe(40);
    expect(pixelR(ccw.layers[0].pixels, 1, 0)).toBe(60);
    expect(ccw.layers[1].x).toBe(0);
    expect(ccw.layers[1].y).toBe(2);

    // CW followed by CCW restores original dimensions and pixels
    const restored = rotateDocument90(cw, 'ccw');
    expect(restored.width).toBe(3);
    expect(restored.height).toBe(2);
    expect(Array.from(restored.layers[0].pixels.data)).toEqual(Array.from(doc.layers[0].pixels.data));
    expect(restored.layers[1].x).toBe(0);
    expect(restored.layers[1].y).toBe(0);
  });
});

describe('magic wand selection & invert selection mask', () => {
  it('performs contiguous and non-contiguous flood fill with tight bounding box and mask', () => {
    // 6x3 image:
    // Columns 0..1: Red (220, 40, 40)
    // Columns 2..3: Blue wall (40, 40, 220)
    // Columns 4..5: Slightly warmer Red (230, 45, 42)
    const width = 6;
    const height = 3;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        if (x < 2) {
          data[idx] = 220;
          data[idx + 1] = 40;
          data[idx + 2] = 40;
        } else if (x < 4) {
          data[idx] = 40;
          data[idx + 1] = 40;
          data[idx + 2] = 220;
        } else {
          data[idx] = 230;
          data[idx + 1] = 45;
          data[idx + 2] = 42;
        }
        data[idx + 3] = 255;
      }
    }

    // Contiguous click at (0, 1): only selects left 2x3 red island
    const contiguousSel = magicWandSelect({ data, width, height }, 0, 1, 20, true);
    expect(contiguousSel).not.toBeNull();
    expect(contiguousSel?.shape).toBe('mask');
    expect(contiguousSel?.x).toBe(0);
    expect(contiguousSel?.y).toBe(0);
    expect(contiguousSel?.width).toBe(2);
    expect(contiguousSel?.height).toBe(3);
    expect(contiguousSel?.mask?.length).toBe(6);
    expect(Array.from(contiguousSel?.mask ?? [])).toEqual([255, 255, 255, 255, 255, 255]);

    // Non-contiguous click at (0, 1): selects both red islands (columns 0..1 and 4..5)
    const globalSel = magicWandSelect({ data, width, height }, 0, 1, 20, false);
    expect(globalSel).not.toBeNull();
    expect(globalSel?.x).toBe(0);
    expect(globalSel?.y).toBe(0);
    expect(globalSel?.width).toBe(6);
    expect(globalSel?.height).toBe(3);
    const mask = globalSel?.mask;
    expect(mask?.[0]).toBe(255); // col 0
    expect(mask?.[1]).toBe(255); // col 1
    expect(mask?.[2]).toBe(0); // col 2 (blue)
    expect(mask?.[3]).toBe(0); // col 3 (blue)
    expect(mask?.[4]).toBe(255); // col 4 (right red)
    expect(mask?.[5]).toBe(255); // col 5 (right red)

    // Out-of-bounds returns null
    expect(magicWandSelect({ data, width, height }, -1, 0, 20, true)).toBeNull();
  });

  it('inverts rectangle and mask selections across canvas dimensions', () => {
    // 4x4 canvas with 2x2 top-left rectangle selection
    const rectSel = { shape: 'rectangle' as const, x: 0, y: 0, width: 2, height: 2 };
    const inverted = invertSelectionMask(rectSel, 4, 4);
    expect(inverted).not.toBeNull();
    expect(inverted?.shape).toBe('mask');
    expect(inverted?.x).toBe(0);
    expect(inverted?.y).toBe(0);
    expect(inverted?.width).toBe(4);
    expect(inverted?.height).toBe(4);
    const mask = inverted?.mask;
    // Top-left 2x2 is now unselected (0)
    expect(mask?.[0 * 4 + 0]).toBe(0);
    expect(mask?.[1 * 4 + 1]).toBe(0);
    // Outside top-left 2x2 is now selected (255)
    expect(mask?.[0 * 4 + 2]).toBe(255);
    expect(mask?.[3 * 4 + 3]).toBe(255);

    // Double invert restores exact top-left 2x2 bounding box
    const doubleInverted = inverted ? invertSelectionMask(inverted, 4, 4) : null;
    expect(doubleInverted?.x).toBe(0);
    expect(doubleInverted?.y).toBe(0);
    expect(doubleInverted?.width).toBe(2);
    expect(doubleInverted?.height).toBe(2);
    expect(Array.from(doubleInverted?.mask ?? [])).toEqual([255, 255, 255, 255]);

    // Inverting a full-canvas rectangle clears the selection (null)
    expect(invertSelectionMask({ shape: 'rectangle', x: 0, y: 0, width: 4, height: 4 }, 4, 4)).toBeNull();
  });
});
