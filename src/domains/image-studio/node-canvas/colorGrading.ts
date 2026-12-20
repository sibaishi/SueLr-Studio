import { applyCubeLutToImageData, type CubeLutState } from './cubeLut';

export type HslBandKey = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';

export type HslBandAdjustment = {
  hue: number;
  saturation: number;
  lightness: number;
};

export type ToneCurvePoints = [number, number, number, number, number];

export type CurveControlPoint = {
  x: number;
  y: number;
};

export type CurveChannelKey = 'rgb' | 'r' | 'g' | 'b';

export type ColorCurvesParams = Record<CurveChannelKey, CurveControlPoint[]>;

export type WheelGrade = {
  hue: number;
  saturation: number;
  luminance: number;
};

export type ColorWheelsParams = {
  shadows: WheelGrade;
  midtones: WheelGrade;
  highlights: WheelGrade;
};

export interface HistogramData {
  bins: number;
  r: number[];
  g: number[];
  b: number[];
  luma: number[];
  clippedHighRatio: number;
  clippedLowRatio: number;
}

export interface ColorGradingParams {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
  saturation: number;
  vibrance: number;
  levelsBlack: number;
  levelsGamma: number;
  levelsWhite: number;
  curve: ToneCurvePoints;
  curves: ColorCurvesParams;
  wheels: ColorWheelsParams;
  hsl: Record<HslBandKey, HslBandAdjustment>;
  clarity: number;
  dehaze: number;
  sharpen: number;
  vignetteAmount: number;
  vignetteFeather: number;
  grainAmount: number;
  grainSize: number;
  bloomAmount: number;
  blurAmount: number;
  dofBlur: number;
  dofFocusY: number;
  invert: boolean;
}

export interface ColorGradingPreset {
  id: string;
  name: string;
  params: ColorGradingParams;
}

export interface ColorTransferStats {
  meanL: number;
  stdL: number;
  meanA: number;
  stdA: number;
  meanC: number;
  stdC: number;
  pixelCount: number;
}

export interface ReferenceColorTransfer {
  stats: ColorTransferStats;
  strength: number;
}

export interface ColorGradingCanvasOptions {
  refTransfer?: ReferenceColorTransfer | null;
  cubeLut?: CubeLutState | null;
}

export const HSL_BANDS: ReadonlyArray<{
  key: HslBandKey;
  label: string;
  center: number;
  color: string;
}> = [
  { key: 'red', label: '红', center: 0, color: '#ef4444' },
  { key: 'orange', label: '橙', center: 30, color: '#f97316' },
  { key: 'yellow', label: '黄', center: 60, color: '#eab308' },
  { key: 'green', label: '绿', center: 120, color: '#22c55e' },
  { key: 'aqua', label: '青', center: 180, color: '#06b6d4' },
  { key: 'blue', label: '蓝', center: 240, color: '#3b82f6' },
  { key: 'purple', label: '紫', center: 280, color: '#8b5cf6' },
  { key: 'magenta', label: '洋红', center: 320, color: '#ec4899' },
];

export const CURVE_PRESETS: ReadonlyArray<{
  id: string;
  name: string;
  points: CurveControlPoint[];
}> = [
  {
    id: 'linear',
    name: '线性',
    points: [
      { x: 0, y: 0 },
      { x: 255, y: 255 },
    ],
  },
  {
    id: 's-contrast',
    name: 'S型反差',
    points: [
      { x: 0, y: 0 },
      { x: 64, y: 48 },
      { x: 128, y: 128 },
      { x: 192, y: 208 },
      { x: 255, y: 255 },
    ],
  },
  {
    id: 'film-fade',
    name: '胶片褪黑',
    points: [
      { x: 0, y: 24 },
      { x: 64, y: 66 },
      { x: 140, y: 142 },
      { x: 255, y: 242 },
    ],
  },
  {
    id: 'soft-air',
    name: '空气柔光',
    points: [
      { x: 0, y: 14 },
      { x: 80, y: 92 },
      { x: 175, y: 186 },
      { x: 255, y: 250 },
    ],
  },
];

const DEFAULT_CURVE: ToneCurvePoints = [0, 64, 128, 192, 255];
const CURVE_STOPS: readonly number[] = [0, 64, 128, 192, 255];
const CURVE_CHANNEL_KEYS: readonly CurveChannelKey[] = ['rgb', 'r', 'g', 'b'];

function createIdentityCurvePoints(): CurveControlPoint[] {
  return [
    { x: 0, y: 0 },
    { x: 255, y: 255 },
  ];
}

function createDefaultCurves(): ColorCurvesParams {
  return {
    rgb: createIdentityCurvePoints(),
    r: createIdentityCurvePoints(),
    g: createIdentityCurvePoints(),
    b: createIdentityCurvePoints(),
  };
}

function createDefaultWheels(): ColorWheelsParams {
  return {
    shadows: { hue: 0, saturation: 0, luminance: 0 },
    midtones: { hue: 0, saturation: 0, luminance: 0 },
    highlights: { hue: 0, saturation: 0, luminance: 0 },
  };
}

function createDefaultHsl(): Record<HslBandKey, HslBandAdjustment> {
  return {
    red: { hue: 0, saturation: 0, lightness: 0 },
    orange: { hue: 0, saturation: 0, lightness: 0 },
    yellow: { hue: 0, saturation: 0, lightness: 0 },
    green: { hue: 0, saturation: 0, lightness: 0 },
    aqua: { hue: 0, saturation: 0, lightness: 0 },
    blue: { hue: 0, saturation: 0, lightness: 0 },
    purple: { hue: 0, saturation: 0, lightness: 0 },
    magenta: { hue: 0, saturation: 0, lightness: 0 },
  };
}

export const DEFAULT_COLOR_GRADING: ColorGradingParams = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
  levelsBlack: 0,
  levelsGamma: 1,
  levelsWhite: 255,
  curve: [...DEFAULT_CURVE] as ToneCurvePoints,
  curves: createDefaultCurves(),
  wheels: createDefaultWheels(),
  hsl: createDefaultHsl(),
  clarity: 0,
  dehaze: 0,
  sharpen: 0,
  vignetteAmount: 0,
  vignetteFeather: 60,
  grainAmount: 0,
  grainSize: 1.5,
  bloomAmount: 0,
  blurAmount: 0,
  dofBlur: 0,
  dofFocusY: 50,
  invert: false,
};

function cloneCurvePoints(points: readonly CurveControlPoint[] | undefined): CurveControlPoint[] {
  if (!Array.isArray(points) || points.length === 0) {
    return createIdentityCurvePoints();
  }
  return points.map((pt) => ({ x: pt.x, y: pt.y }));
}

export function cloneColorGradingParams(params: ColorGradingParams): ColorGradingParams {
  const curves = params.curves ?? createDefaultCurves();
  const wheels = params.wheels ?? createDefaultWheels();
  return {
    ...DEFAULT_COLOR_GRADING,
    ...params,
    curve: [...(params.curve ?? DEFAULT_CURVE)] as ToneCurvePoints,
    curves: {
      rgb: cloneCurvePoints(curves.rgb),
      r: cloneCurvePoints(curves.r),
      g: cloneCurvePoints(curves.g),
      b: cloneCurvePoints(curves.b),
    },
    wheels: {
      shadows: { ...DEFAULT_COLOR_GRADING.wheels.shadows, ...wheels.shadows },
      midtones: { ...DEFAULT_COLOR_GRADING.wheels.midtones, ...wheels.midtones },
      highlights: { ...DEFAULT_COLOR_GRADING.wheels.highlights, ...wheels.highlights },
    },
    hsl: {
      red: { ...params.hsl.red },
      orange: { ...params.hsl.orange },
      yellow: { ...params.hsl.yellow },
      green: { ...params.hsl.green },
      aqua: { ...params.hsl.aqua },
      blue: { ...params.hsl.blue },
      purple: { ...params.hsl.purple },
      magenta: { ...params.hsl.magenta },
    },
  };
}

/**
 * Safely merges a potentially partial or older serialized ColorGradingParams object with defaults.
 */
export function normalizeColorGradingParams(raw: Partial<ColorGradingParams> | null | undefined): ColorGradingParams {
  const base = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
  if (!raw || typeof raw !== 'object') return base;

  const numericKeys = [
    'exposure',
    'contrast',
    'highlights',
    'shadows',
    'whites',
    'blacks',
    'temperature',
    'tint',
    'saturation',
    'vibrance',
    'levelsBlack',
    'levelsGamma',
    'levelsWhite',
    'clarity',
    'dehaze',
    'sharpen',
    'vignetteAmount',
    'vignetteFeather',
    'grainAmount',
    'grainSize',
    'bloomAmount',
    'blurAmount',
    'dofBlur',
    'dofFocusY',
  ] as const;

  for (const key of numericKeys) {
    const val = raw[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      base[key] = val;
    }
  }

  if (typeof raw.invert === 'boolean') {
    base.invert = raw.invert;
  }

  if (Array.isArray(raw.curve) && raw.curve.length === 5 && raw.curve.every((v) => typeof v === 'number')) {
    base.curve = [...raw.curve] as ToneCurvePoints;
  }

  if (raw.curves && typeof raw.curves === 'object') {
    for (const ch of CURVE_CHANNEL_KEYS) {
      const pts = raw.curves[ch];
      if (Array.isArray(pts) && pts.length >= 2) {
        const sanitized = pts
          .filter((p) => p && typeof p.x === 'number' && typeof p.y === 'number')
          .map((p) => ({ x: clamp(p.x, 0, 255), y: clamp(p.y, 0, 255) }));
        if (sanitized.length >= 2) {
          base.curves[ch] = sanitized;
        }
      }
    }
  }

  if (raw.wheels && typeof raw.wheels === 'object') {
    for (const zone of ['shadows', 'midtones', 'highlights'] as const) {
      const w = raw.wheels[zone];
      if (w && typeof w === 'object') {
        base.wheels[zone] = {
          hue: typeof w.hue === 'number' && Number.isFinite(w.hue) ? ((w.hue % 360) + 360) % 360 : 0,
          saturation:
            typeof w.saturation === 'number' && Number.isFinite(w.saturation) ? clamp(w.saturation, 0, 100) : 0,
          luminance: typeof w.luminance === 'number' && Number.isFinite(w.luminance) ? clamp(w.luminance, -50, 50) : 0,
        };
      }
    }
  }

  if (raw.hsl && typeof raw.hsl === 'object') {
    for (const band of HSL_BANDS) {
      const adj = raw.hsl[band.key];
      if (adj && typeof adj === 'object') {
        base.hsl[band.key] = {
          hue: typeof adj.hue === 'number' && Number.isFinite(adj.hue) ? adj.hue : 0,
          saturation: typeof adj.saturation === 'number' && Number.isFinite(adj.saturation) ? adj.saturation : 0,
          lightness: typeof adj.lightness === 'number' && Number.isFinite(adj.lightness) ? adj.lightness : 0,
        };
      }
    }
  }

  return base;
}

function makePresetParams(
  patch: Partial<Omit<ColorGradingParams, 'hsl' | 'curves' | 'wheels'>> & {
    hsl?: Partial<Record<HslBandKey, Partial<HslBandAdjustment>>>;
    curves?: Partial<ColorCurvesParams>;
    wheels?: Partial<ColorWheelsParams>;
  },
): ColorGradingParams {
  const base = cloneColorGradingParams(DEFAULT_COLOR_GRADING);
  const { hsl, curve, curves, wheels, ...rest } = patch;
  Object.assign(base, rest);
  if (curve) {
    base.curve = [...curve] as ToneCurvePoints;
  }
  if (curves) {
    for (const ch of CURVE_CHANNEL_KEYS) {
      if (curves[ch]) {
        base.curves[ch] = cloneCurvePoints(curves[ch]);
      }
    }
  }
  if (wheels) {
    if (wheels.shadows) base.wheels.shadows = { ...base.wheels.shadows, ...wheels.shadows };
    if (wheels.midtones) base.wheels.midtones = { ...base.wheels.midtones, ...wheels.midtones };
    if (wheels.highlights) base.wheels.highlights = { ...base.wheels.highlights, ...wheels.highlights };
  }
  if (hsl) {
    for (const band of HSL_BANDS) {
      const override = hsl[band.key];
      if (override) {
        base.hsl[band.key] = { ...base.hsl[band.key], ...override };
      }
    }
  }
  return base;
}

export const COLOR_GRADING_PRESETS: readonly ColorGradingPreset[] = [
  {
    id: 'original',
    name: '原片',
    params: makePresetParams({}),
  },
  {
    id: 'cinema-teal',
    name: '电影冷青',
    params: makePresetParams({
      contrast: 18,
      highlights: -14,
      shadows: 10,
      blacks: -8,
      temperature: -16,
      tint: -6,
      vibrance: 14,
      curve: [10, 56, 126, 198, 248],
      wheels: {
        shadows: { hue: 200, saturation: 18, luminance: -2 },
        highlights: { hue: 34, saturation: 14, luminance: 2 },
      },
      hsl: {
        orange: { hue: -4, saturation: 18, lightness: 4 },
        aqua: { hue: -8, saturation: 24, lightness: -6 },
        blue: { hue: -14, saturation: 20, lightness: -10 },
      },
    }),
  },
  {
    id: 'film-warm',
    name: '胶片暖调',
    params: makePresetParams({
      exposure: 6,
      contrast: 8,
      highlights: -18,
      shadows: 14,
      blacks: 8,
      temperature: 22,
      tint: 6,
      saturation: -6,
      vibrance: 12,
      curve: [18, 66, 130, 192, 244],
      grainAmount: 14,
      bloomAmount: 12,
      hsl: {
        red: { hue: 6, saturation: 10, lightness: 0 },
        yellow: { hue: -6, saturation: 12, lightness: 4 },
        blue: { hue: -8, saturation: -18, lightness: 6 },
      },
    }),
  },
  {
    id: 'fuji-clear',
    name: '富士清透',
    params: makePresetParams({
      exposure: 8,
      contrast: 10,
      highlights: -10,
      shadows: 16,
      whites: 8,
      temperature: -6,
      tint: -4,
      vibrance: 18,
      curve: [6, 64, 132, 198, 255],
      clarity: 8,
      hsl: {
        green: { hue: 10, saturation: 16, lightness: 4 },
        aqua: { hue: -4, saturation: 14, lightness: 6 },
        blue: { hue: -6, saturation: 12, lightness: 4 },
      },
    }),
  },
  {
    id: 'bw-contrast',
    name: '黑白高反差',
    params: makePresetParams({
      contrast: 36,
      highlights: 12,
      shadows: -16,
      whites: 18,
      blacks: -18,
      saturation: -100,
      clarity: 22,
      curve: [0, 48, 128, 210, 255],
    }),
  },
  {
    id: 'cyber-neon',
    name: '赛博霓虹',
    params: makePresetParams({
      contrast: 26,
      highlights: 10,
      shadows: 8,
      blacks: -12,
      temperature: -18,
      tint: 20,
      saturation: 14,
      vibrance: 28,
      bloomAmount: 24,
      curve: [4, 54, 126, 204, 255],
      hsl: {
        aqua: { hue: -6, saturation: 34, lightness: 8 },
        blue: { hue: 8, saturation: 28, lightness: -4 },
        purple: { hue: 10, saturation: 32, lightness: 6 },
        magenta: { hue: -8, saturation: 36, lightness: 8 },
      },
    }),
  },
  {
    id: 'japanese-soft',
    name: '日系柔和',
    params: makePresetParams({
      exposure: 12,
      contrast: -14,
      highlights: -20,
      shadows: 24,
      blacks: 14,
      temperature: -8,
      tint: -4,
      saturation: -14,
      vibrance: 10,
      bloomAmount: 16,
      curve: [20, 76, 138, 196, 246],
      hsl: {
        green: { hue: 8, saturation: -14, lightness: 8 },
        blue: { hue: -10, saturation: -10, lightness: 10 },
      },
    }),
  },
  {
    id: 'vintage-kodak',
    name: '复古柯达',
    params: makePresetParams({
      exposure: 4,
      contrast: 14,
      highlights: -16,
      shadows: 10,
      blacks: 10,
      temperature: 18,
      tint: 8,
      saturation: 6,
      grainAmount: 20,
      vignetteAmount: -18,
      curve: [16, 62, 128, 194, 242],
      hsl: {
        red: { hue: 8, saturation: 18, lightness: -2 },
        orange: { hue: 4, saturation: 14, lightness: 2 },
        yellow: { hue: -10, saturation: 18, lightness: 0 },
        green: { hue: -14, saturation: -12, lightness: -6 },
        blue: { hue: -12, saturation: -20, lightness: 4 },
      },
    }),
  },
];

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : Math.min(value, max);
}

function isDefaultCurveChannel(points: readonly CurveControlPoint[] | undefined): boolean {
  if (!points || points.length === 0) return true;
  if (
    points.length === 2 &&
    Math.abs(points[0].x) < 1e-4 &&
    Math.abs(points[0].y) < 1e-4 &&
    Math.abs(points[1].x - 255) < 1e-4 &&
    Math.abs(points[1].y - 255) < 1e-4
  ) {
    return true;
  }
  return points.every((pt) => Math.abs(pt.x - pt.y) < 1e-3);
}

function hasAnyCurveAdjustment(curves: ColorCurvesParams | undefined): boolean {
  if (!curves) return false;
  return CURVE_CHANNEL_KEYS.some((key) => !isDefaultCurveChannel(curves[key]));
}

function isDefaultWheel(wheel: WheelGrade | undefined): boolean {
  if (!wheel) return true;
  return Math.abs(wheel.saturation) < 1e-4 && Math.abs(wheel.luminance) < 1e-4;
}

function hasAnyWheelAdjustment(wheels: ColorWheelsParams | undefined): boolean {
  if (!wheels) return false;
  return !isDefaultWheel(wheels.shadows) || !isDefaultWheel(wheels.midtones) || !isDefaultWheel(wheels.highlights);
}

function hasAnySpatialAdjustment(params: ColorGradingParams): boolean {
  return (
    params.clarity !== 0 ||
    params.sharpen > 0 ||
    (params.blurAmount ?? 0) > 0 ||
    (params.dofBlur ?? 0) > 0 ||
    params.vignetteAmount !== 0 ||
    params.grainAmount > 0 ||
    params.bloomAmount > 0
  );
}

export function isDefaultColorGrading(params: ColorGradingParams): boolean {
  if (
    params.exposure !== 0 ||
    params.contrast !== 0 ||
    params.highlights !== 0 ||
    params.shadows !== 0 ||
    params.whites !== 0 ||
    params.blacks !== 0 ||
    params.temperature !== 0 ||
    params.tint !== 0 ||
    params.saturation !== 0 ||
    params.vibrance !== 0 ||
    params.levelsBlack !== 0 ||
    Math.abs(params.levelsGamma - 1) > 1e-4 ||
    params.levelsWhite !== 255 ||
    (params.dehaze ?? 0) !== 0 ||
    params.invert ||
    hasAnySpatialAdjustment(params)
  ) {
    return false;
  }
  for (let i = 0; i < 5; i += 1) {
    if (params.curve[i] !== DEFAULT_CURVE[i]) return false;
  }
  if (hasAnyCurveAdjustment(params.curves)) return false;
  if (hasAnyWheelAdjustment(params.wheels)) return false;
  for (const band of HSL_BANDS) {
    const adj = params.hsl[band.key];
    if (adj.hue !== 0 || adj.saturation !== 0 || adj.lightness !== 0) return false;
  }
  return true;
}

function hasAnyHslAdjustment(hsl: Record<HslBandKey, HslBandAdjustment>): boolean {
  for (const band of HSL_BANDS) {
    const adj = hsl[band.key];
    if (adj.hue !== 0 || adj.saturation !== 0 || adj.lightness !== 0) return true;
  }
  return false;
}

/**
 * Monotone cubic Hermite (Fritsch-Carlson) interpolation across arbitrary sorted control points.
 */
export function sampleFreeCurve(points: CurveControlPoint[], input: number): number {
  const x = clamp(input, 0, 255);
  if (!points || points.length === 0) return x;
  if (points.length === 1) return clamp(points[0].y, 0, 255);

  const sorted = points.map((pt) => ({ x: clamp(pt.x, 0, 255), y: clamp(pt.y, 0, 255) })).sort((a, b) => a.x - b.x);

  const deduped: CurveControlPoint[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = deduped[deduped.length - 1];
    if (sorted[i].x - prev.x < 1e-3) {
      prev.y = sorted[i].y;
    } else {
      deduped.push(sorted[i]);
    }
  }

  const n = deduped.length;
  if (n === 1) return deduped[0].y;
  if (x <= deduped[0].x) return deduped[0].y;
  if (x >= deduped[n - 1].x) return deduped[n - 1].y;
  if (n === 2) {
    const t = (x - deduped[0].x) / (deduped[1].x - deduped[0].x);
    return clamp(deduped[0].y + (deduped[1].y - deduped[0].y) * t, 0, 255);
  }

  const dx: number[] = new Array(n - 1);
  const secant: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    const h = deduped[i + 1].x - deduped[i].x;
    dx[i] = h;
    secant[i] = (deduped[i + 1].y - deduped[i].y) / h;
  }

  const m: number[] = new Array(n).fill(0);
  m[0] = secant[0];
  m[n - 1] = secant[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    if (secant[i - 1] * secant[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      m[i] = (w1 + w2) / (w1 / secant[i - 1] + w2 / secant[i]);
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    if (Math.abs(secant[i]) < 1e-6) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const alpha = m[i] / secant[i];
      const beta = m[i + 1] / secant[i];
      const radiusSq = alpha * alpha + beta * beta;
      if (radiusSq > 9) {
        const scale = 3 / Math.sqrt(radiusSq);
        m[i] = scale * alpha * secant[i];
        m[i + 1] = scale * beta * secant[i];
      }
    }
  }

  let seg = n - 2;
  for (let i = 0; i < n - 1; i += 1) {
    if (x <= deduped[i + 1].x) {
      seg = i;
      break;
    }
  }

  const h = dx[seg];
  const t = (x - deduped[seg].x) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  return clamp(h00 * deduped[seg].y + h10 * h * m[seg] + h01 * deduped[seg + 1].y + h11 * h * m[seg + 1], 0, 255);
}

/**
 * Monotone cubic Hermite (Fritsch-Carlson) interpolation across the 5 tone curve control points.
 */
export function sampleToneCurve(curve: ToneCurvePoints, input: number): number {
  const points: CurveControlPoint[] = CURVE_STOPS.map((stop, idx) => ({
    x: stop,
    y: clamp(curve[idx], 0, 255),
  }));
  return sampleFreeCurve(points, input);
}

function buildChannelLuts(params: ColorGradingParams): { r: Uint8Array; g: Uint8Array; b: Uint8Array } | null {
  const black = clamp(params.levelsBlack, 0, 240);
  const white = clamp(params.levelsWhite, black + 1, 255);
  const gamma = clamp(params.levelsGamma, 0.2, 3);
  const invGamma = 1 / gamma;
  const range = white - black;
  const hasLevels = black !== 0 || white !== 255 || Math.abs(gamma - 1) > 1e-4;
  const hasLegacyCurve = params.curve.some((v, idx) => v !== DEFAULT_CURVE[idx]);
  const curves = params.curves;
  const hasRgbCurve = Boolean(curves && !isDefaultCurveChannel(curves.rgb));
  const hasRCurve = Boolean(curves && !isDefaultCurveChannel(curves.r));
  const hasGCurve = Boolean(curves && !isDefaultCurveChannel(curves.g));
  const hasBCurve = Boolean(curves && !isDefaultCurveChannel(curves.b));

  if (!hasLevels && !hasLegacyCurve && !hasRgbCurve && !hasRCurve && !hasGCurve && !hasBCurve) {
    return null;
  }

  const rLut = new Uint8Array(256);
  const gLut = new Uint8Array(256);
  const bLut = new Uint8Array(256);

  for (let i = 0; i < 256; i += 1) {
    let baseVal = i;
    if (hasLevels) {
      const normalized = clamp((baseVal - black) / range, 0, 1);
      baseVal = normalized ** invGamma * 255;
    }
    if (hasLegacyCurve) {
      baseVal = sampleToneCurve(params.curve, baseVal);
    }
    if (hasRgbCurve && curves) {
      baseVal = sampleFreeCurve(curves.rgb, baseVal);
    }

    const rVal = hasRCurve && curves ? sampleFreeCurve(curves.r, baseVal) : baseVal;
    const gVal = hasGCurve && curves ? sampleFreeCurve(curves.g, baseVal) : baseVal;
    const bVal = hasBCurve && curves ? sampleFreeCurve(curves.b, baseVal) : baseVal;

    rLut[i] = Math.round(clamp(rVal, 0, 255));
    gLut[i] = Math.round(clamp(gVal, 0, 255));
    bLut[i] = Math.round(clamp(bVal, 0, 255));
  }

  return { r: rLut, g: gLut, b: bLut };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  const d = max - min;
  if (d < 1e-6) return [0, 0, l];

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  return [h * 60, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let wrapped = t;
  if (wrapped < 0) wrapped += 1;
  if (wrapped > 1) wrapped -= 1;
  if (wrapped < 1 / 6) return p + (q - p) * 6 * wrapped;
  if (wrapped < 0.5) return q;
  if (wrapped < 2 / 3) return p + (q - p) * (2 / 3 - wrapped) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 1e-6) return [l, l, l];
  const hNorm = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hueToRgb(p, q, hNorm + 1 / 3), hueToRgb(p, q, hNorm), hueToRgb(p, q, hNorm - 1 / 3)];
}

function computeWheelOffset(wheel: WheelGrade): [number, number, number] {
  const sat = clamp(wheel.saturation, 0, 100) / 100;
  const lumDelta = (clamp(wheel.luminance, -50, 50) / 50) * 0.28;
  if (sat <= 1e-4) {
    return [lumDelta, lumDelta, lumDelta];
  }
  const [tr, tg, tb] = hslToRgb(wheel.hue, 1, 0.5);
  const tl = 0.2126 * tr + 0.7152 * tg + 0.0722 * tb;
  const strength = sat * 0.48;
  return [(tr - tl) * strength + lumDelta, (tg - tl) * strength + lumDelta, (tb - tl) * strength + lumDelta];
}

function applyHslBands(
  r: number,
  g: number,
  b: number,
  bandAdjustments: ReadonlyArray<HslBandAdjustment>,
): [number, number, number] {
  const [h, s, l] = rgbToHsl(r, g, b);
  if (s < 0.015) return [r, g, b];

  const count = HSL_BANDS.length;
  let lowerIdx = count - 1;
  let upperIdx = 0;
  let t = 0;

  for (let i = 0; i < count; i += 1) {
    const start = HSL_BANDS[i].center;
    const end = i === count - 1 ? 360 : HSL_BANDS[i + 1].center;
    if (h >= start && h < end) {
      lowerIdx = i;
      upperIdx = (i + 1) % count;
      t = (h - start) / (end - start);
      break;
    }
  }

  const w0 = 1 - t;
  const w1 = t;
  const a0 = bandAdjustments[lowerIdx];
  const a1 = bandAdjustments[upperIdx];

  const dH = (a0.hue * w0 + a1.hue * w1) * 0.6;
  const dS = (a0.saturation * w0 + a1.saturation * w1) * 0.01;
  const dL = (a0.lightness * w0 + a1.lightness * w1) * 0.005;

  if (Math.abs(dH) < 1e-4 && Math.abs(dS) < 1e-4 && Math.abs(dL) < 1e-4) {
    return [r, g, b];
  }

  const nextH = (h + dH + 360) % 360;
  const nextS = clamp(s * (1 + dS), 0, 1);
  const nextL = clamp(l + dL * Math.min(1, s * 2.5), 0, 1);
  return hslToRgb(nextH, nextS, nextL);
}

/**
 * Fast O(N) separable box blur on normalized RGB float buffer (3 floats per pixel).
 */
function boxBlurRgb(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(1, Math.floor(radius));
  const temp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  const windowSize = 2 * r + 1;
  const invWindow = 1 / windowSize;

  // Horizontal pass
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width * 3;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let k = -r; k <= r; k += 1) {
      const cx = clamp(k, 0, width - 1);
      const idx = rowOff + cx * 3;
      sumR += src[idx];
      sumG += src[idx + 1];
      sumB += src[idx + 2];
    }
    for (let x = 0; x < width; x += 1) {
      const outIdx = rowOff + x * 3;
      temp[outIdx] = sumR * invWindow;
      temp[outIdx + 1] = sumG * invWindow;
      temp[outIdx + 2] = sumB * invWindow;

      const removeX = clamp(x - r, 0, width - 1);
      const addX = clamp(x + r + 1, 0, width - 1);
      const remIdx = rowOff + removeX * 3;
      const addIdx = rowOff + addX * 3;
      sumR += src[addIdx] - src[remIdx];
      sumG += src[addIdx + 1] - src[remIdx + 1];
      sumB += src[addIdx + 2] - src[remIdx + 2];
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x += 1) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let k = -r; k <= r; k += 1) {
      const cy = clamp(k, 0, height - 1);
      const idx = (cy * width + x) * 3;
      sumR += temp[idx];
      sumG += temp[idx + 1];
      sumB += temp[idx + 2];
    }
    for (let y = 0; y < height; y += 1) {
      const outIdx = (y * width + x) * 3;
      dst[outIdx] = sumR * invWindow;
      dst[outIdx + 1] = sumG * invWindow;
      dst[outIdx + 2] = sumB * invWindow;

      const removeY = clamp(y - r, 0, height - 1);
      const addY = clamp(y + r + 1, 0, height - 1);
      const remIdx = (removeY * width + x) * 3;
      const addIdx = (addY * width + x) * 3;
      sumR += temp[addIdx] - temp[remIdx];
      sumG += temp[addIdx + 1] - temp[remIdx + 1];
      sumB += temp[addIdx + 2] - temp[remIdx + 2];
    }
  }

  return dst;
}

function deterministicHash01(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function applySpatialOpticsPass(
  data: Uint8ClampedArray,
  params: ColorGradingParams,
  width: number,
  height: number,
): void {
  const pixelCount = width * height;
  const needClarity = params.clarity !== 0;
  const needSharpen = params.sharpen > 0;
  const needBlur = (params.blurAmount ?? 0) > 0;
  const needDofBlur = (params.dofBlur ?? 0) > 0;
  const needBloom = params.bloomAmount > 0;
  const needVignette = params.vignetteAmount !== 0;
  const needGrain = params.grainAmount > 0;

  if (!needClarity && !needSharpen && !needBlur && !needDofBlur && !needBloom && !needVignette && !needGrain) return;

  const needRgbBuffer = needClarity || needSharpen || needBlur || needDofBlur || needBloom;
  const rgb = needRgbBuffer ? new Float32Array(pixelCount * 3) : null;

  if (rgb) {
    for (let p = 0; p < pixelCount; p += 1) {
      const i = p * 4;
      const j = p * 3;
      rgb[j] = data[i] / 255;
      rgb[j + 1] = data[i + 1] / 255;
      rgb[j + 2] = data[i + 2] / 255;
    }

    if (needClarity) {
      const clarityRadius = Math.max(2, Math.min(12, Math.round(Math.min(width, height) * 0.015)));
      const blurred = boxBlurRgb(rgb, width, height, clarityRadius);
      const strength = (clamp(params.clarity, -100, 100) / 100) * 0.85;
      for (let p = 0; p < pixelCount; p += 1) {
        if (data[p * 4 + 3] === 0) continue;
        const j = p * 3;
        const r = rgb[j];
        const g = rgb[j + 1];
        const b = rgb[j + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const midMask = 4 * lum * (1 - lum);
        const amt = strength * (0.35 + 0.65 * midMask);
        rgb[j] = clamp(r + (r - blurred[j]) * amt, 0, 1);
        rgb[j + 1] = clamp(g + (g - blurred[j + 1]) * amt, 0, 1);
        rgb[j + 2] = clamp(b + (b - blurred[j + 2]) * amt, 0, 1);
      }
    }

    if (needSharpen) {
      const fineBlur = boxBlurRgb(rgb, width, height, 1);
      const sharpAmt = (clamp(params.sharpen, 0, 100) / 100) * 1.4;
      for (let p = 0; p < pixelCount; p += 1) {
        if (data[p * 4 + 3] === 0) continue;
        const j = p * 3;
        const dr = rgb[j] - fineBlur[j];
        const dg = rgb[j + 1] - fineBlur[j + 1];
        const db = rgb[j + 2] - fineBlur[j + 2];
        if (Math.abs(dr) + Math.abs(dg) + Math.abs(db) < 0.012) continue;
        rgb[j] = clamp(rgb[j] + dr * sharpAmt, 0, 1);
        rgb[j + 1] = clamp(rgb[j + 1] + dg * sharpAmt, 0, 1);
        rgb[j + 2] = clamp(rgb[j + 2] + db * sharpAmt, 0, 1);
      }
    }

    if (needBlur) {
      const rawRadius = (clamp(params.blurAmount, 0, 100) / 100) * 16;
      const r1 = Math.max(1, Math.round(rawRadius));
      const r2 = Math.max(1, Math.round(rawRadius * 0.75));
      const pass1 = boxBlurRgb(rgb, width, height, r1);
      const pass2 = boxBlurRgb(pass1, width, height, r2);
      const blend = Math.min(1, rawRadius);
      if (blend >= 0.999) {
        rgb.set(pass2);
      } else {
        for (let j = 0; j < rgb.length; j += 1) {
          rgb[j] += (pass2[j] - rgb[j]) * blend;
        }
      }
    }

    if (needDofBlur) {
      const rawRadius = (clamp(params.dofBlur, 0, 100) / 100) * 14;
      const r1 = Math.max(1, Math.round(rawRadius));
      const r2 = Math.max(1, Math.round(rawRadius * 0.75));
      const pass1 = boxBlurRgb(rgb, width, height, r1);
      const dofBlurred = boxBlurRgb(pass1, width, height, r2);
      const focusY = clamp(params.dofFocusY ?? 50, 0, 100) / 100;
      const focusHalfBand = 0.12;
      const transitionWidth = 0.24;
      const strength = Math.min(1, rawRadius);
      for (let y = 0; y < height; y += 1) {
        const ny = height > 1 ? y / (height - 1) : 0.5;
        const dist = Math.abs(ny - focusY);
        const t = clamp((dist - focusHalfBand) / transitionWidth, 0, 1);
        const mix = t * t * (3 - 2 * t) * strength;
        if (mix <= 1e-4) continue;
        const rowStart = y * width;
        for (let x = 0; x < width; x += 1) {
          const j = (rowStart + x) * 3;
          rgb[j] += (dofBlurred[j] - rgb[j]) * mix;
          rgb[j + 1] += (dofBlurred[j + 1] - rgb[j + 1]) * mix;
          rgb[j + 2] += (dofBlurred[j + 2] - rgb[j + 2]) * mix;
        }
      }
    }

    if (needBloom) {
      const highlights = new Float32Array(pixelCount * 3);
      for (let p = 0; p < pixelCount; p += 1) {
        if (data[p * 4 + 3] === 0) continue;
        const j = p * 3;
        const r = rgb[j];
        const g = rgb[j + 1];
        const b = rgb[j + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (lum > 0.7) {
          const w = clamp((lum - 0.7) / 0.3, 0, 1) ** 1.4;
          highlights[j] = r * w * 1.05;
          highlights[j + 1] = g * w * 0.98;
          highlights[j + 2] = b * w * 0.92;
        }
      }
      const bloomRadius = Math.max(2, Math.min(18, Math.round(Math.min(width, height) * 0.02)));
      const glowPass1 = boxBlurRgb(highlights, width, height, bloomRadius);
      const glow = boxBlurRgb(glowPass1, width, height, Math.max(1, Math.round(bloomRadius * 0.6)));
      const bloomMix = (clamp(params.bloomAmount, 0, 100) / 100) * 0.8;
      for (let p = 0; p < pixelCount; p += 1) {
        if (data[p * 4 + 3] === 0) continue;
        const j = p * 3;
        const gr = glow[j] * bloomMix;
        const gg = glow[j + 1] * bloomMix;
        const gb = glow[j + 2] * bloomMix;
        // Soft screen blend for organic highlight halation
        rgb[j] = clamp(1 - (1 - rgb[j]) * (1 - gr), 0, 1);
        rgb[j + 1] = clamp(1 - (1 - rgb[j + 1]) * (1 - gg), 0, 1);
        rgb[j + 2] = clamp(1 - (1 - rgb[j + 2]) * (1 - gb), 0, 1);
      }
    }

    for (let p = 0; p < pixelCount; p += 1) {
      const i = p * 4;
      if (data[i + 3] === 0) continue;
      const j = p * 3;
      data[i] = Math.round(clamp(rgb[j] * 255, 0, 255));
      data[i + 1] = Math.round(clamp(rgb[j + 1] * 255, 0, 255));
      data[i + 2] = Math.round(clamp(rgb[j + 2] * 255, 0, 255));
    }
  }

  if (needVignette || needGrain) {
    const vigAmount = clamp(params.vignetteAmount, -100, 100) / 100;
    const feather = clamp(params.vignetteFeather, 0, 100) / 100;
    const inner = 0.25 + (1 - feather) * 0.65;
    const outer = Math.max(inner + 0.08, 1.38);
    const invSpan = 1 / (outer - inner);

    const grainStrength = (clamp(params.grainAmount, 0, 100) / 100) * 0.26;
    const grainCell = clamp(params.grainSize, 1, 3);

    for (let y = 0; y < height; y += 1) {
      const ny = ((y + 0.5) / height) * 2 - 1;
      const ny2 = ny * ny;
      const gy = Math.floor(y / grainCell);

      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        if (data[i + 3] === 0) continue;

        let r = data[i] / 255;
        let g = data[i + 1] / 255;
        let b = data[i + 2] / 255;

        if (needVignette) {
          const nx = ((x + 0.5) / width) * 2 - 1;
          const dist = Math.sqrt(nx * nx + ny2);
          const t = clamp((dist - inner) * invSpan, 0, 1);
          const falloff = t * t * (3 - 2 * t);
          if (vigAmount < 0) {
            const gain = 1 - falloff * -vigAmount * 0.85;
            r *= gain;
            g *= gain;
            b *= gain;
          } else {
            const lift = falloff * vigAmount * 0.75;
            r += (1 - r) * lift;
            g += (1 - g) * lift;
            b += (1 - b) * lift;
          }
        }

        if (needGrain) {
          const gx = Math.floor(x / grainCell);
          const n1 = deterministicHash01(gx, gy, 17);
          const n2 = deterministicHash01(gx + 31, gy + 59, 97);
          const triNoise = n1 + n2 - 1;
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const midWeight = 0.45 + 0.55 * (4 * lum * (1 - lum));
          const delta = triNoise * grainStrength * midWeight;
          r += delta;
          g += delta;
          b += delta;
        }

        data[i] = Math.round(clamp(r * 255, 0, 255));
        data[i + 1] = Math.round(clamp(g * 255, 0, 255));
        data[i + 2] = Math.round(clamp(b * 255, 0, 255));
      }
    }
  }
}

/**
 * Applies full pro color grading in-place to RGBA ImageData pixels.
 */
export function applyColorGradingToImageData(
  data: Uint8ClampedArray,
  params: ColorGradingParams,
  dimensions?: { width: number; height: number },
): Uint8ClampedArray {
  if (isDefaultColorGrading(params)) return data;

  const channelLuts = buildChannelLuts(params);

  const hasExposure = params.exposure !== 0;
  const expScale = hasExposure ? 2 ** (clamp(params.exposure, -100, 100) / 50) : 1;

  const hasTempTint = params.temperature !== 0 || params.tint !== 0;
  const temp = clamp(params.temperature, -100, 100) / 100;
  const tint = clamp(params.tint, -100, 100) / 100;
  const wbR = 1 + temp * 0.28 + tint * 0.12;
  const wbG = 1 - tint * 0.22;
  const wbB = 1 - temp * 0.28 + tint * 0.12;

  const hasTone = params.highlights !== 0 || params.shadows !== 0 || params.whites !== 0 || params.blacks !== 0;
  const hiAmt = clamp(params.highlights, -100, 100) * 0.0045;
  const shAmt = clamp(params.shadows, -100, 100) * 0.0045;
  const whAmt = clamp(params.whites, -100, 100) * 0.0035;
  const bkAmt = clamp(params.blacks, -100, 100) * 0.0035;

  const hasContrast = params.contrast !== 0;
  const contrastSlope = 1 + clamp(params.contrast, -100, 100) / 100;

  const dehazeVal = clamp(params.dehaze ?? 0, -100, 100) / 100;
  const hasDehaze = Math.abs(dehazeVal) > 1e-4;

  const hasWheels = hasAnyWheelAdjustment(params.wheels);
  const [sR, sG, sB] = hasWheels ? computeWheelOffset(params.wheels.shadows) : [0, 0, 0];
  const [mR, mG, mB] = hasWheels ? computeWheelOffset(params.wheels.midtones) : [0, 0, 0];
  const [hR, hG, hB] = hasWheels ? computeWheelOffset(params.wheels.highlights) : [0, 0, 0];

  const hasSat = params.saturation !== 0;
  const satScale = 1 + clamp(params.saturation, -100, 100) / 100;
  const hasVib = params.vibrance !== 0;
  const vibAmt = clamp(params.vibrance, -100, 100) / 100;

  const hasHsl = hasAnyHslAdjustment(params.hsl);
  const bandAdjustments = hasHsl ? HSL_BANDS.map((band) => params.hsl[band.key]) : null;
  const hasInvert = Boolean(params.invert);

  const hasPerPixelWork =
    hasExposure ||
    hasTempTint ||
    hasTone ||
    hasContrast ||
    hasDehaze ||
    Boolean(channelLuts) ||
    hasWheels ||
    hasVib ||
    hasSat ||
    hasHsl ||
    hasInvert;

  if (hasPerPixelWork) {
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;

      let r = data[i] / 255;
      let g = data[i + 1] / 255;
      let b = data[i + 2] / 255;

      if (hasExposure) {
        r *= expScale;
        g *= expScale;
        b *= expScale;
      }

      if (hasTempTint) {
        r *= wbR;
        g *= wbG;
        b *= wbB;
      }

      r = clamp(r, 0, 1);
      g = clamp(g, 0, 1);
      b = clamp(b, 0, 1);

      if (hasTone) {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const hiMask = lum * lum;
        const shMask = (1 - lum) * (1 - lum);
        const whMask = lum > 0.6 ? (lum - 0.6) * 2.5 : 0;
        const bkMask = lum < 0.4 ? (0.4 - lum) * 2.5 : 0;
        const delta = hiAmt * hiMask + shAmt * shMask + whAmt * whMask + bkAmt * bkMask;
        r = clamp(r + delta, 0, 1);
        g = clamp(g + delta, 0, 1);
        b = clamp(b + delta, 0, 1);
      }

      if (hasContrast) {
        r = clamp((r - 0.5) * contrastSlope + 0.5, 0, 1);
        g = clamp((g - 0.5) * contrastSlope + 0.5, 0, 1);
        b = clamp((b - 0.5) * contrastSlope + 0.5, 0, 1);
      }

      if (hasDehaze) {
        if (dehazeVal > 0) {
          const veil = dehazeVal * 0.16;
          const gain = 1 / (1 - dehazeVal * 0.28);
          r = clamp((r - veil * (1 - 0.35 * r)) * gain, 0, 1);
          g = clamp((g - veil * (1 - 0.35 * g)) * gain, 0, 1);
          b = clamp((b - veil * (1 - 0.35 * b)) * gain, 0, 1);
          const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const dehazeSat = 1 + dehazeVal * 0.22;
          r = clamp(gray + (r - gray) * dehazeSat, 0, 1);
          g = clamp(gray + (g - gray) * dehazeSat, 0, 1);
          b = clamp(gray + (b - gray) * dehazeSat, 0, 1);
        } else {
          const haze = -dehazeVal * 0.45;
          r = clamp(r * (1 - haze) + 0.86 * haze, 0, 1);
          g = clamp(g * (1 - haze) + 0.86 * haze, 0, 1);
          b = clamp(b * (1 - haze) + 0.86 * haze, 0, 1);
        }
      }

      if (channelLuts) {
        r = channelLuts.r[Math.round(r * 255)] / 255;
        g = channelLuts.g[Math.round(g * 255)] / 255;
        b = channelLuts.b[Math.round(b * 255)] / 255;
      }

      if (hasWheels) {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const wS = (1 - lum) * (1 - lum);
        const wH = lum * lum;
        const wM = 4 * lum * (1 - lum);
        r = clamp(r + wS * sR + wM * mR + wH * hR, 0, 1);
        g = clamp(g + wS * sG + wM * mG + wH * hG, 0, 1);
        b = clamp(b + wS * sB + wM * mB + wH * hB, 0, 1);
      }

      if (hasVib) {
        const maxCh = Math.max(r, g, b);
        const minCh = Math.min(r, g, b);
        const chroma = maxCh - minCh;
        const avg = (r + g + b) / 3;
        const skinDamp = r > g && g > b ? 0.55 : 1;
        const boost = vibAmt * (1 - chroma) * skinDamp;
        r = clamp(avg + (r - avg) * (1 + boost), 0, 1);
        g = clamp(avg + (g - avg) * (1 + boost), 0, 1);
        b = clamp(avg + (b - avg) * (1 + boost), 0, 1);
      }

      if (hasSat) {
        const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = clamp(gray + (r - gray) * satScale, 0, 1);
        g = clamp(gray + (g - gray) * satScale, 0, 1);
        b = clamp(gray + (b - gray) * satScale, 0, 1);
      }

      if (bandAdjustments) {
        [r, g, b] = applyHslBands(r, g, b, bandAdjustments);
      }

      if (hasInvert) {
        r = 1 - r;
        g = 1 - g;
        b = 1 - b;
      }

      data[i] = Math.round(clamp(r * 255, 0, 255));
      data[i + 1] = Math.round(clamp(g * 255, 0, 255));
      data[i + 2] = Math.round(clamp(b * 255, 0, 255));
    }
  }

  if (
    dimensions &&
    dimensions.width > 0 &&
    dimensions.height > 0 &&
    data.length >= dimensions.width * dimensions.height * 4 &&
    hasAnySpatialAdjustment(params)
  ) {
    applySpatialOpticsPass(data, params, dimensions.width, dimensions.height);
  }

  return data;
}

/**
 * Computes normalized RGB + Luma histogram bins (0..1) and highlight/shadow clipping ratios.
 */
export function computeHistogram(data: Uint8ClampedArray, bins = 64): HistogramData {
  const binCount = Math.max(4, Math.min(256, Math.floor(bins)));
  const rCounts = new Uint32Array(binCount);
  const gCounts = new Uint32Array(binCount);
  const bCounts = new Uint32Array(binCount);
  const lumaCounts = new Uint32Array(binCount);

  let opaqueCount = 0;
  let clippedHighCount = 0;
  let clippedLowCount = 0;
  const binScale = binCount / 256;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luma = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);

    rCounts[Math.min(binCount - 1, Math.floor(r * binScale))] += 1;
    gCounts[Math.min(binCount - 1, Math.floor(g * binScale))] += 1;
    bCounts[Math.min(binCount - 1, Math.floor(b * binScale))] += 1;
    lumaCounts[Math.min(binCount - 1, Math.floor(luma * binScale))] += 1;

    opaqueCount += 1;
    if (Math.max(r, g, b) >= 253) clippedHighCount += 1;
    if (Math.min(r, g, b) <= 2) clippedLowCount += 1;
  }

  if (opaqueCount === 0) {
    return {
      bins: binCount,
      r: new Array(binCount).fill(0),
      g: new Array(binCount).fill(0),
      b: new Array(binCount).fill(0),
      luma: new Array(binCount).fill(0),
      clippedHighRatio: 0,
      clippedLowRatio: 0,
    };
  }

  let maxRgb = 1;
  let maxLuma = 1;
  for (let i = 0; i < binCount; i += 1) {
    if (rCounts[i] > maxRgb) maxRgb = rCounts[i];
    if (gCounts[i] > maxRgb) maxRgb = gCounts[i];
    if (bCounts[i] > maxRgb) maxRgb = bCounts[i];
    if (lumaCounts[i] > maxLuma) maxLuma = lumaCounts[i];
  }

  const rNorm = new Array<number>(binCount);
  const gNorm = new Array<number>(binCount);
  const bNorm = new Array<number>(binCount);
  const lumaNorm = new Array<number>(binCount);
  for (let i = 0; i < binCount; i += 1) {
    rNorm[i] = rCounts[i] / maxRgb;
    gNorm[i] = gCounts[i] / maxRgb;
    bNorm[i] = bCounts[i] / maxRgb;
    lumaNorm[i] = lumaCounts[i] / maxLuma;
  }

  return {
    bins: binCount,
    r: rNorm,
    g: gNorm,
    b: bNorm,
    luma: lumaNorm,
    clippedHighRatio: clippedHighCount / opaqueCount,
    clippedLowRatio: clippedLowCount / opaqueCount,
  };
}

/**
 * Paints clipped highlight pixels (>=253) solid #ff3b30 and clipped shadow pixels (<=2) solid #0a84ff.
 */
export function applyClippingOverlay(data: Uint8ClampedArray, showHigh: boolean, showLow: boolean): Uint8ClampedArray {
  if (!showHigh && !showLow) return data;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    if (showHigh && Math.max(r, g, b) >= 253) {
      data[i] = 255;
      data[i + 1] = 59;
      data[i + 2] = 48;
    } else if (showLow && Math.min(r, g, b) <= 2) {
      data[i] = 10;
      data[i + 1] = 132;
      data[i + 2] = 255;
    }
  }

  return data;
}

/**
 * Computes neutralizing white balance { temperature, tint } (-100..100) from a sampled neutral pixel.
 */
export function computeWhiteBalanceFromSample(r: number, g: number, b: number): { temperature: number; tint: number } {
  const safeR = Math.max(1, clamp(r, 0, 255));
  const safeG = Math.max(1, clamp(g, 0, 255));
  const safeB = Math.max(1, clamp(b, 0, 255));
  const avg = (safeR + safeG + safeB) / 3;

  const tr = avg / safeR;
  const tg = avg / safeG;
  const tb = avg / safeB;

  const tempNorm = (tr - tb) / 0.56;
  const tintNorm = ((tr + tb) * 0.5 - tg) / 0.34;

  return {
    temperature: Math.round(clamp(tempNorm * 100, -100, 100)),
    tint: Math.round(clamp(tintNorm * 100, -100, 100)),
  };
}

/**
 * Automatically computes balanced exposure/tone/contrast/vibrance adjustments from pixel luminance distribution.
 */
export function computeAutoToneParams(data: Uint8ClampedArray, current: ColorGradingParams): ColorGradingParams {
  const next = cloneColorGradingParams(current);
  const lumaHist = new Uint32Array(256);
  let opaqueCount = 0;
  let chromaSum = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
    lumaHist[lum] += 1;
    chromaSum += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    opaqueCount += 1;
  }

  if (opaqueCount === 0) return next;

  const percentile = (ratio: number): number => {
    const target = Math.max(1, Math.floor(opaqueCount * ratio));
    let acc = 0;
    for (let v = 0; v < 256; v += 1) {
      acc += lumaHist[v];
      if (acc >= target) return v;
    }
    return 255;
  };

  const p01 = percentile(0.01);
  const p05 = percentile(0.05);
  const p50 = percentile(0.5);
  const p95 = percentile(0.95);
  const p99 = percentile(0.99);
  const meanChroma = chromaSum / opaqueCount;

  next.exposure = Math.round(clamp(((124 - p50) / 128) * 38, -35, 35));

  if (p01 > 12) {
    next.blacks = -Math.round(clamp((p01 - 8) * 0.7, 0, 45));
  } else if (p01 <= 3 && p05 < 18) {
    next.blacks = Math.round(clamp((18 - p05) * 0.6, 0, 18));
  } else {
    next.blacks = 0;
  }

  if (p99 < 242) {
    next.whites = Math.round(clamp((246 - p99) * 0.7, 0, 45));
  } else {
    next.whites = 0;
  }

  if (p99 >= 252 && p95 > 225) {
    next.highlights = -Math.round(clamp((p95 - 215) * 1.1, 0, 45));
  } else if (p95 < 190) {
    next.highlights = Math.round(clamp((195 - p95) * 0.3, 0, 22));
  } else {
    next.highlights = 0;
  }

  if (p05 < 32 && p50 < 110) {
    next.shadows = Math.round(clamp((36 - p05) * 0.9, 0, 35));
  } else if (p05 > 65) {
    next.shadows = -Math.round(clamp((p05 - 60) * 0.35, 0, 20));
  } else {
    next.shadows = 0;
  }

  const dynamicRange = p95 - p05;
  if (dynamicRange < 155) {
    next.contrast = Math.round(clamp((165 - dynamicRange) * 0.25, 0, 32));
  } else if (dynamicRange > 225) {
    next.contrast = -Math.round(clamp((dynamicRange - 220) * 0.3, 0, 15));
  } else {
    next.contrast = 0;
  }

  next.vibrance = meanChroma < 0.28 ? Math.round(clamp((0.28 - meanChroma) * 75, 4, 22)) : 0;

  return next;
}

/**
 * Computes perceptual opponent-space (L, a, c) mean and standard deviation for Reinhard color transfer.
 */
export function computeColorTransferStats(data: Uint8ClampedArray): ColorTransferStats {
  let sumL = 0;
  let sumA = 0;
  let sumC = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    sumL += 0.299 * r + 0.587 * g + 0.114 * b;
    sumA += r - g;
    sumC += 0.5 * (r + g) - b;
    count += 1;
  }

  if (count === 0) {
    return { meanL: 128, stdL: 1, meanA: 0, stdA: 1, meanC: 0, stdC: 1, pixelCount: 0 };
  }

  const meanL = sumL / count;
  const meanA = sumA / count;
  const meanC = sumC / count;

  let varL = 0;
  let varA = 0;
  let varC = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const dL = 0.299 * r + 0.587 * g + 0.114 * b - meanL;
    const dA = r - g - meanA;
    const dC = 0.5 * (r + g) - b - meanC;
    varL += dL * dL;
    varA += dA * dA;
    varC += dC * dC;
  }

  return {
    meanL,
    stdL: Math.sqrt(varL / count),
    meanA,
    stdA: Math.sqrt(varA / count),
    meanC,
    stdC: Math.sqrt(varC / count),
    pixelCount: count,
  };
}

/**
 * Applies Reinhard mean/stddev color transfer in perceptual opponent space (exact analytical inverse).
 */
export function applyReferenceColorTransfer(
  target: Uint8ClampedArray,
  sourceStats: ColorTransferStats,
  targetStats: ColorTransferStats,
  strength: number,
): Uint8ClampedArray {
  const mix = clamp(strength, 0, 1);
  if (mix <= 0 || sourceStats.pixelCount === 0 || targetStats.pixelCount === 0) {
    return target;
  }

  const scaleL = targetStats.stdL > 1e-3 ? clamp(sourceStats.stdL / targetStats.stdL, 0.35, 3) : 1;
  const scaleA = targetStats.stdA > 1e-3 ? clamp(sourceStats.stdA / targetStats.stdA, 0.35, 3) : 1;
  const scaleC = targetStats.stdC > 1e-3 ? clamp(sourceStats.stdC / targetStats.stdC, 0.35, 3) : 1;

  for (let i = 0; i < target.length; i += 4) {
    if (target[i + 3] === 0) continue;
    const r = target[i];
    const g = target[i + 1];
    const b = target[i + 2];

    const curL = 0.299 * r + 0.587 * g + 0.114 * b;
    const curA = r - g;
    const curC = 0.5 * (r + g) - b;

    const matchedL = (curL - targetStats.meanL) * scaleL + sourceStats.meanL;
    const matchedA = (curA - targetStats.meanA) * scaleA + sourceStats.meanA;
    const matchedC = (curC - targetStats.meanC) * scaleC + sourceStats.meanC;

    const nextL = curL + (matchedL - curL) * mix;
    const nextA = curA + (matchedA - curA) * mix;
    const nextC = curC + (matchedC - curC) * mix;

    const nextR = nextL + 0.644 * nextA + 0.114 * nextC;
    const nextG = nextL - 0.356 * nextA + 0.114 * nextC;
    const nextB = nextL + 0.144 * nextA - 0.886 * nextC;

    target[i] = Math.round(clamp(nextR, 0, 255));
    target[i + 1] = Math.round(clamp(nextG, 0, 255));
    target[i + 2] = Math.round(clamp(nextB, 0, 255));
  }

  return target;
}

function isLegacyRefTransfer(
  options: ColorGradingCanvasOptions | ReferenceColorTransfer | null | undefined,
): options is ReferenceColorTransfer {
  return Boolean(options && typeof options === 'object' && 'stats' in options && 'strength' in options);
}

export function applyColorGradingToCanvas(
  source: HTMLCanvasElement,
  params: ColorGradingParams,
  options?: ColorGradingCanvasOptions | ReferenceColorTransfer | null,
): HTMLCanvasElement {
  const output = document.createElement('canvas');
  output.width = source.width;
  output.height = source.height;
  const context = output.getContext('2d');
  if (!context) return output;
  context.drawImage(source, 0, 0);

  const normalized: ColorGradingCanvasOptions = isLegacyRefTransfer(options)
    ? { refTransfer: options, cubeLut: null }
    : (options ?? {});
  const refTransfer = normalized.refTransfer ?? null;
  const cubeLut = normalized.cubeLut ?? null;

  const hasRef = Boolean(refTransfer && refTransfer.strength > 0 && refTransfer.stats.pixelCount > 0);
  const hasLut = Boolean(cubeLut && cubeLut.strength > 0);
  const hasGrading = !isDefaultColorGrading(params);

  if (!hasRef && !hasLut && !hasGrading) return output;

  const imageData = context.getImageData(0, 0, output.width, output.height);
  if (hasRef && refTransfer) {
    const targetStats = computeColorTransferStats(imageData.data);
    applyReferenceColorTransfer(imageData.data, refTransfer.stats, targetStats, refTransfer.strength);
  }
  if (hasLut && cubeLut) {
    applyCubeLutToImageData(imageData.data, cubeLut.lut, cubeLut.strength);
  }
  if (hasGrading) {
    applyColorGradingToImageData(imageData.data, params, { width: output.width, height: output.height });
  }
  context.putImageData(imageData, 0, 0);
  return output;
}
