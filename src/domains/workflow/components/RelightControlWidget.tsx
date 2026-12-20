import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { RelightConfig } from '@/domains/workflow/lib/nodeExtensionActions';

export interface RelightPresetOption {
  id: string;
  label: string;
  config: RelightConfig;
}

export const RELIGHT_PRESETS: ReadonlyArray<RelightPresetOption> = [
  {
    id: 'rembrandt',
    label: '伦勃朗光',
    config: { azimuth: 45, elevation: 45, colorTemp: 4200, intensity: 78, preset: 'rembrandt' },
  },
  {
    id: 'rim',
    label: '轮廓逆光',
    config: { azimuth: 165, elevation: 18, colorTemp: 6800, intensity: 88, preset: 'rim' },
  },
  {
    id: 'neon-dual',
    label: '霓虹双色',
    config: { azimuth: 300, elevation: 12, colorTemp: 8200, intensity: 92, preset: 'neon-dual' },
  },
  {
    id: 'window',
    label: '自然窗光',
    config: { azimuth: 285, elevation: 38, colorTemp: 5600, intensity: 65, preset: 'window' },
  },
  {
    id: 'golden-hour',
    label: '黄金时刻',
    config: { azimuth: 65, elevation: 14, colorTemp: 3100, intensity: 82, preset: 'golden-hour' },
  },
];

export const DEFAULT_RELIGHT_CONFIG: RelightConfig = {
  azimuth: 45,
  elevation: 45,
  colorTemp: 5500,
  intensity: 75,
  preset: 'rembrandt',
};

const ELEVATION_MIN = -20;
const ELEVATION_MAX = 85;
const ELEVATION_SPAN = ELEVATION_MAX - ELEVATION_MIN;
const COLOR_TEMP_MIN = 2500;
const COLOR_TEMP_MAX = 9000;
const INTENSITY_MIN = 10;
const INTENSITY_MAX = 100;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeRelightConfig(raw?: Partial<RelightConfig> | null): RelightConfig {
  const azimuthRaw =
    typeof raw?.azimuth === 'number' && Number.isFinite(raw.azimuth) ? raw.azimuth : DEFAULT_RELIGHT_CONFIG.azimuth;
  const elevationRaw =
    typeof raw?.elevation === 'number' && Number.isFinite(raw.elevation)
      ? raw.elevation
      : DEFAULT_RELIGHT_CONFIG.elevation;
  const colorTempRaw =
    typeof raw?.colorTemp === 'number' && Number.isFinite(raw.colorTemp)
      ? raw.colorTemp
      : DEFAULT_RELIGHT_CONFIG.colorTemp;
  const intensityRaw =
    typeof raw?.intensity === 'number' && Number.isFinite(raw.intensity)
      ? raw.intensity
      : DEFAULT_RELIGHT_CONFIG.intensity;

  return {
    azimuth: ((Math.round(azimuthRaw) % 360) + 360) % 360,
    elevation: Math.round(clamp(elevationRaw, ELEVATION_MIN, ELEVATION_MAX)),
    colorTemp: Math.round(clamp(colorTempRaw, COLOR_TEMP_MIN, COLOR_TEMP_MAX)),
    intensity: Math.round(clamp(intensityRaw, INTENSITY_MIN, INTENSITY_MAX)),
    ...(typeof raw?.preset === 'string' && raw.preset.trim() ? { preset: raw.preset.trim() } : {}),
  };
}

export function getRelightPresetLabel(preset?: string): string | undefined {
  if (!preset) return undefined;
  return RELIGHT_PRESETS.find((item) => item.id === preset)?.label;
}

/**
 * Convert color temperature (2500K..9000K) into an intuitive RGB tint for the virtual 3D sphere.
 */
function kelvinToRgb(kelvin: number): { r: number; g: number; b: number } {
  const temp = clamp(kelvin, COLOR_TEMP_MIN, COLOR_TEMP_MAX) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = clamp(99.4708025861 * Math.log(temp) - 161.1195681661, 0, 255);
    b = temp <= 19 ? 0 : clamp(138.5177312231 * Math.log(temp - 10) - 305.0447927307, 0, 255);
  } else {
    r = clamp(329.698727446 * (temp - 60) ** -0.1332047592, 0, 255);
    g = clamp(288.1221695283 * (temp - 60) ** -0.0755148492, 0, 255);
    b = 255;
  }

  return { r: Math.round(r), g: Math.round(g), b: Math.round(b) };
}

function describeAzimuth(azimuth: number): string {
  const normalized = ((azimuth % 360) + 360) % 360;
  if (normalized < 22.5 || normalized >= 337.5) return '正前';
  if (normalized < 67.5) return '右前';
  if (normalized < 112.5) return '右侧';
  if (normalized < 157.5) return '右后';
  if (normalized < 202.5) return '正后';
  if (normalized < 247.5) return '左后';
  if (normalized < 292.5) return '左侧';
  return '左前';
}

function describeColorTemp(colorTemp: number): string {
  if (colorTemp <= 3600) return '暖光';
  if (colorTemp <= 4800) return '柔暖';
  if (colorTemp <= 6200) return '自然光';
  if (colorTemp <= 7600) return '冷白';
  return '冷蓝光';
}

export function formatRelightSummary(config: RelightConfig): string {
  const normalized = normalizeRelightConfig(config);
  const dir = describeAzimuth(normalized.azimuth);
  let positionText: string;
  if (normalized.elevation >= 72) {
    positionText = `正顶光 ${normalized.elevation}°`;
  } else if (normalized.elevation >= 18) {
    positionText = `${dir}上方 ${normalized.elevation}°`;
  } else if (normalized.elevation >= 0) {
    positionText = `${dir}平光 ${normalized.elevation}°`;
  } else {
    positionText = `${dir}底光 ${normalized.elevation}°`;
  }
  return `${positionText} · ${normalized.colorTemp}K ${describeColorTemp(normalized.colorTemp)} · 强度 ${normalized.intensity}%`;
}

export interface RelightControlWidgetProps {
  value?: Partial<RelightConfig> | null;
  onChange: (next: RelightConfig) => void;
}

export function RelightControlWidget({ value, onChange }: RelightControlWidgetProps) {
  const config = useMemo(() => normalizeRelightConfig(value), [value]);
  const sphereRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const updateFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const element = sphereRef.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const radius = Math.max(1, rect.width / 2);
      const nx = (clientX - (rect.left + radius)) / radius;
      const ny = (clientY - (rect.top + radius)) / radius;
      const dist = clamp(Math.hypot(nx, ny), 0, 1);

      const elevation = Math.round(ELEVATION_MAX - dist * ELEVATION_SPAN);
      const rad = Math.atan2(nx, ny);
      const azimuth = dist < 0.03 ? config.azimuth : ((Math.round((rad * 180) / Math.PI) % 360) + 360) % 360;

      onChange({
        ...config,
        azimuth,
        elevation,
        preset: undefined,
      });
    },
    [config, onChange],
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
      updateFromClientPoint(event.clientX, event.clientY);
    },
    [updateFromClientPoint],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      event.stopPropagation();
      updateFromClientPoint(event.clientX, event.clientY);
    },
    [dragging, updateFromClientPoint],
  );

  const handlePointerEnd = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
  }, []);

  const handleSphereKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? 15 : 5;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onChange({ ...config, azimuth: (config.azimuth + 360 - step) % 360, preset: undefined });
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        onChange({ ...config, azimuth: (config.azimuth + step) % 360, preset: undefined });
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        onChange({
          ...config,
          elevation: clamp(config.elevation + step, ELEVATION_MIN, ELEVATION_MAX),
          preset: undefined,
        });
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        onChange({
          ...config,
          elevation: clamp(config.elevation - step, ELEVATION_MIN, ELEVATION_MAX),
          preset: undefined,
        });
      }
    },
    [config, onChange],
  );

  const dist = clamp((ELEVATION_MAX - config.elevation) / ELEVATION_SPAN, 0, 1);
  const rad = (config.azimuth * Math.PI) / 180;
  const nx = Math.sin(rad) * dist;
  const ny = Math.cos(rad) * dist;

  // Keep the draggable handle slightly inside the outer bezel while representing full elevation range
  const handleX = 50 + nx * 43;
  const handleY = 50 + ny * 43;
  const oppositeX = 50 - nx * 42;
  const oppositeY = 50 - ny * 42;

  const rgb = useMemo(() => kelvinToRgb(config.colorTemp), [config.colorTemp]);
  const intensityFactor = clamp(config.intensity / 100, 0.1, 1);
  const rimFactor = clamp((20 - config.elevation) / 40, 0, 1) * intensityFactor;
  const isNeonPreset = config.preset === 'neon-dual';

  const sphereStyle = useMemo<CSSProperties>(() => {
    const lightColor = `${rgb.r}, ${rgb.g}, ${rgb.b}`;
    const auraAlpha = (0.14 + intensityFactor * 0.24).toFixed(3);
    const rimAlpha = (rimFactor * 0.34).toFixed(3);
    const neonBounce = isNeonPreset
      ? `, radial-gradient(circle at ${oppositeX.toFixed(1)}% ${oppositeY.toFixed(1)}%, rgba(236, 72, 153, 0.28) 0%, rgba(168, 85, 247, 0.1) 34%, transparent 62%)`
      : '';

    return {
      backgroundImage:
        [
          `radial-gradient(circle at ${handleX.toFixed(1)}% ${handleY.toFixed(1)}%, rgba(${lightColor}, ${auraAlpha}) 0%, rgba(${lightColor}, ${(Number(auraAlpha) * 0.35).toFixed(3)}) 34%, transparent 68%)`,
          `radial-gradient(circle at ${handleX.toFixed(1)}% ${handleY.toFixed(1)}%, rgba(${lightColor}, ${rimAlpha}) 0%, transparent 44%)`,
        ].join(', ') + neonBounce,
    };
  }, [handleX, handleY, intensityFactor, isNeonPreset, oppositeX, oppositeY, rgb.b, rgb.g, rgb.r, rimFactor]);

  const subjectStyle = useMemo<CSSProperties>(() => {
    const lightColor = `${rgb.r}, ${rgb.g}, ${rgb.b}`;
    const subSpecX = clamp(50 + nx * 36, 16, 84);
    const subSpecY = clamp(50 + ny * 36, 16, 84);
    const shadowX = clamp(50 - nx * 42, 10, 90);
    const shadowY = clamp(50 - ny * 42, 10, 90);
    const neonRim = isNeonPreset
      ? `, radial-gradient(circle at ${shadowX.toFixed(1)}% ${shadowY.toFixed(1)}%, rgba(236, 72, 153, 0.55) 0%, transparent 52%)`
      : '';

    return {
      backgroundImage:
        [
          `radial-gradient(circle at ${subSpecX.toFixed(1)}% ${subSpecY.toFixed(1)}%, rgba(255, 255, 255, ${(0.5 + intensityFactor * 0.44).toFixed(3)}) 0%, rgba(${lightColor}, ${(0.45 + intensityFactor * 0.45).toFixed(3)}) 24%, rgba(${lightColor}, ${(0.14 + intensityFactor * 0.24).toFixed(3)}) 52%, transparent 78%)`,
          `radial-gradient(circle at ${shadowX.toFixed(1)}% ${shadowY.toFixed(1)}%, rgba(15, 23, 42, ${(0.32 + intensityFactor * 0.34).toFixed(3)}) 0%, rgba(15, 23, 42, 0.14) 48%, transparent 78%)`,
        ].join(', ') + neonRim,
      boxShadow: `${(-nx * 5).toFixed(1)}px ${(-ny * 5).toFixed(1)}px 10px rgba(15, 23, 42, 0.22), inset 0 0 0 1px rgba(255, 255, 255, 0.28)`,
    };
  }, [intensityFactor, isNeonPreset, nx, ny, rgb.b, rgb.g, rgb.r]);

  const handleStyle = useMemo<CSSProperties>(
    () => ({
      left: `${handleX.toFixed(2)}%`,
      top: `${handleY.toFixed(2)}%`,
      backgroundColor: `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`,
      boxShadow: `0 0 ${Math.round(6 + intensityFactor * 10)}px rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${(0.45 + intensityFactor * 0.4).toFixed(2)}), 0 1px 4px rgba(15, 23, 42, 0.28), 0 0 0 2px #ffffff`,
    }),
    [handleX, handleY, intensityFactor, rgb.b, rgb.g, rgb.r],
  );

  const summary = useMemo(() => formatRelightSummary(config), [config]);

  return (
    <div
      className="relight-widget nodrag nowheel"
      onPointerDown={(event) => event.stopPropagation()}
      data-testid="relight-control-widget"
    >
      <div className="relight-widget__studio">
        <div
          ref={sphereRef}
          role="slider"
          tabIndex={0}
          aria-label="3D 虚拟光源方向"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={config.azimuth}
          aria-valuetext={summary}
          className="relight-widget__sphere"
          data-dragging={dragging || undefined}
          style={sphereStyle}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onKeyDown={handleSphereKeyDown}
        >
          <svg className="relight-widget__guides" viewBox="0 0 108 108" aria-hidden="true">
            <circle cx="54" cy="54" r="39" />
            <line x1="54" y1="13" x2="54" y2="95" />
            <line x1="13" y1="54" x2="95" y2="54" />
            <line
              x1="54"
              y1="54"
              x2={(handleX / 100) * 108}
              y2={(handleY / 100) * 108}
              className="relight-widget__ray"
            />
          </svg>

          <span className="relight-widget__subject" style={subjectStyle} aria-hidden="true" />

          <span className="relight-widget__compass relight-widget__compass--top" aria-hidden="true">
            后
          </span>
          <span className="relight-widget__compass relight-widget__compass--bottom" aria-hidden="true">
            前
          </span>
          <span className="relight-widget__compass relight-widget__compass--left" aria-hidden="true">
            左
          </span>
          <span className="relight-widget__compass relight-widget__compass--right" aria-hidden="true">
            右
          </span>

          <span className="relight-widget__orb" style={handleStyle} aria-hidden="true" />
        </div>

        <div className="relight-widget__controls">
          <p className="relight-widget__summary" role="status" aria-live="polite" title={summary}>
            {summary}
          </p>

          <div className="relight-widget__sliders">
            <label className="relight-widget__slider-row">
              <span className="relight-widget__slider-head">
                <span className="relight-widget__slider-label">
                  <span
                    className="relight-widget__temp-dot"
                    style={{ backgroundColor: `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})` }}
                    aria-hidden="true"
                  />
                  色温
                </span>
                <span className="relight-widget__slider-value">{config.colorTemp}K</span>
              </span>
              <input
                type="range"
                className="relight-widget__range relight-widget__range--temp"
                min={COLOR_TEMP_MIN}
                max={COLOR_TEMP_MAX}
                step={100}
                value={config.colorTemp}
                aria-label="光源色温"
                onChange={(event) =>
                  onChange({
                    ...config,
                    colorTemp: Number(event.target.value),
                    preset: undefined,
                  })
                }
              />
            </label>

            <label className="relight-widget__slider-row">
              <span className="relight-widget__slider-head">
                <span className="relight-widget__slider-label">强度</span>
                <span className="relight-widget__slider-value">{config.intensity}%</span>
              </span>
              <input
                type="range"
                className="relight-widget__range relight-widget__range--intensity"
                min={INTENSITY_MIN}
                max={INTENSITY_MAX}
                step={1}
                value={config.intensity}
                aria-label="光源强度"
                onChange={(event) =>
                  onChange({
                    ...config,
                    intensity: Number(event.target.value),
                    preset: undefined,
                  })
                }
              />
            </label>
          </div>
        </div>
      </div>

      <div className="relight-widget__presets" role="group" aria-label="快捷光效预设">
        {RELIGHT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="relight-widget__preset-btn"
            aria-pressed={config.preset === preset.id}
            onClick={() => onChange({ ...preset.config })}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>
  );
}
