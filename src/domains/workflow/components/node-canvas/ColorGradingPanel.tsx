import {
  ArrowCounterClockwise,
  CaretDown,
  CaretRight,
  Check,
  CircleHalf,
  Cube,
  Eyedropper,
  ImageSquare,
  MagicWand,
  Plus,
  Trash,
  X,
} from '@phosphor-icons/react';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { Button, RangeInput } from '@/ui/FormPrimitives';
import { GlassHost } from '@/ui/GlassSurface';
import { ColorWheelControl } from './ColorWheelControl';
import {
  COLOR_GRADING_PRESETS,
  type ColorGradingParams,
  type ColorTransferStats,
  cloneColorGradingParams,
  type HistogramData,
  HSL_BANDS,
  type HslBandKey,
  isDefaultColorGrading,
} from './colorGrading';
import {
  deleteCustomGradingPreset,
  loadCustomGradingPresets,
  type SavedColorPreset,
  saveCustomGradingPreset,
} from './colorGradingPresetsStorage';
import type { CubeLutState } from './cubeLut';
import { InteractiveCurveEditor } from './InteractiveCurveEditor';

export interface ReferenceTransferState {
  name: string;
  previewUrl: string;
  stats: ColorTransferStats;
  strength: number;
}

export interface ColorGradingPanelProps {
  params: ColorGradingParams;
  activePresetId: string | null;
  onChange: (next: ColorGradingParams, presetId?: string | null) => void;
  onReset: () => void;
  referenceTransfer: ReferenceTransferState | null;
  onUploadReferenceImage: (file: File) => Promise<void>;
  onChangeReferenceStrength: (strength: number) => void;
  onClearReference: () => void;
  cubeLut?: CubeLutState | null;
  onUploadCubeLut?: (file: File) => Promise<void>;
  onChangeCubeLutStrength?: (strength: number) => void;
  onClearCubeLut?: () => void;
  histogram?: HistogramData | null;
  showClipHigh?: boolean;
  showClipLow?: boolean;
  onToggleClipHigh?: () => void;
  onToggleClipLow?: () => void;
  wbPickerActive?: boolean;
  onToggleWbPicker?: () => void;
  onAutoTone?: () => void;
  onApplyToActiveLayer: () => void;
  onApplyToMergedCanvas: () => void;
  activeLayerLocked: boolean;
  disabled: boolean;
}

const HIST_W = 240;
const HIST_H = 62;

function buildHistogramPath(values: readonly number[]): string {
  const count = values.length;
  if (count < 2) return '';
  const parts: string[] = [`M0,${HIST_H}`];
  for (let i = 0; i < count; i += 1) {
    const x = (i / (count - 1)) * HIST_W;
    const h = Math.max(0, Math.min(1, values[i]));
    const y = HIST_H - h * (HIST_H - 4);
    parts.push(`L${x.toFixed(1)},${y.toFixed(1)}`);
  }
  parts.push(`L${HIST_W},${HIST_H} Z`);
  return parts.join(' ');
}

function GradingSlider({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  disabled,
  formatValue,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  disabled: boolean;
  formatValue?: (val: number) => string;
  onChange: (val: number) => void;
}) {
  const display = formatValue ? formatValue(value) : value > 0 && min < 0 ? `+${value}` : `${value}`;
  const isModified = Math.abs(value - defaultValue) > 1e-4;
  return (
    <div className="color-grading-slider">
      <button
        type="button"
        className="color-grading-slider__head"
        title="双击重置此项"
        disabled={disabled}
        onDoubleClick={() => {
          if (!disabled) onChange(defaultValue);
        }}
      >
        <span className={isModified ? 'is-modified' : ''}>{label}</span>
        <output>{display}</output>
      </button>
      <RangeInput
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={onChange}
      />
    </div>
  );
}

function GradingAccordion({
  title,
  open,
  modified,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  modified?: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="color-grading-section">
      <button type="button" className="color-grading-accordion-head" aria-expanded={open} onClick={onToggle}>
        <span className="color-grading-accordion-head__left">
          {open ? <CaretDown size={12} weight="bold" /> : <CaretRight size={12} weight="bold" />}
          <span>{title}</span>
          {modified && <span className="color-grading-accordion-dot" aria-hidden="true" title="已调整" />}
        </span>
      </button>
      {open && <div className="color-grading-accordion-body">{children}</div>}
    </div>
  );
}

function isCurvesModified(params: ColorGradingParams): boolean {
  const channels = ['rgb', 'r', 'g', 'b'] as const;
  return channels.some((ch) => {
    const pts = params.curves[ch];
    if (pts.length !== 2) return true;
    return (
      Math.abs(pts[0].x) > 1e-3 ||
      Math.abs(pts[0].y) > 1e-3 ||
      Math.abs(pts[1].x - 255) > 1e-3 ||
      Math.abs(pts[1].y - 255) > 1e-3
    );
  });
}

function isWheelsModified(params: ColorGradingParams): boolean {
  const { shadows, midtones, highlights } = params.wheels;
  return (
    shadows.saturation > 0 ||
    shadows.luminance !== 0 ||
    midtones.saturation > 0 ||
    midtones.luminance !== 0 ||
    highlights.saturation > 0 ||
    highlights.luminance !== 0
  );
}

export function ColorGradingPanel({
  params,
  activePresetId,
  onChange,
  onReset,
  referenceTransfer,
  onUploadReferenceImage,
  onChangeReferenceStrength,
  onClearReference,
  cubeLut = null,
  onUploadCubeLut,
  onChangeCubeLutStrength,
  onClearCubeLut,
  histogram = null,
  showClipHigh = false,
  showClipLow = false,
  onToggleClipHigh,
  onToggleClipLow,
  wbPickerActive = false,
  onToggleWbPicker,
  onAutoTone,
  onApplyToActiveLayer,
  onApplyToMergedCanvas,
  activeLayerLocked,
  disabled,
}: ColorGradingPanelProps) {
  const [selectedBand, setSelectedBand] = useState<HslBandKey>('red');
  const [isLoadingRef, setIsLoadingRef] = useState(false);
  const [isLoadingLut, setIsLoadingLut] = useState(false);
  const [lutError, setLutError] = useState<string | null>(null);
  const [customPresets, setCustomPresets] = useState<SavedColorPreset[]>(() => loadCustomGradingPresets());
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  const [presetDraftName, setPresetDraftName] = useState('');

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    presets: true,
    basic: true,
    curve: false,
    wheels: false,
    levels: false,
    hsl: false,
    optics: false,
  });
  const toggleSection = (key: string) => setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const refInput = useRef<HTMLInputElement | null>(null);
  const lutInput = useRef<HTMLInputElement | null>(null);

  const basicModified =
    params.exposure !== 0 ||
    params.contrast !== 0 ||
    params.highlights !== 0 ||
    params.shadows !== 0 ||
    params.whites !== 0 ||
    params.blacks !== 0 ||
    params.temperature !== 0 ||
    params.tint !== 0 ||
    params.saturation !== 0 ||
    params.vibrance !== 0;

  const levelsModified =
    params.levelsBlack !== 0 || params.levelsWhite !== 255 || Math.abs(params.levelsGamma - 1) > 0.01;
  const curveModified = isCurvesModified(params);
  const wheelsModified = isWheelsModified(params);
  const hslModified = HSL_BANDS.some((b) => {
    const adj = params.hsl[b.key];
    return adj.hue !== 0 || adj.saturation !== 0 || adj.lightness !== 0;
  });
  const opticsModified =
    params.clarity !== 0 ||
    params.dehaze !== 0 ||
    params.sharpen > 0 ||
    params.blurAmount > 0 ||
    params.dofBlur > 0 ||
    params.invert ||
    params.vignetteAmount !== 0 ||
    params.grainAmount > 0 ||
    params.bloomAmount > 0;

  const hasGradingChanges =
    !isDefaultColorGrading(params) ||
    Boolean(referenceTransfer && referenceTransfer.strength > 0) ||
    Boolean(cubeLut && cubeLut.strength > 0);

  const histogramPaths = useMemo(() => {
    if (!histogram) return null;
    return {
      r: buildHistogramPath(histogram.r),
      g: buildHistogramPath(histogram.g),
      b: buildHistogramPath(histogram.b),
      luma: buildHistogramPath(histogram.luma),
    };
  }, [histogram]);

  const updateParam = <K extends keyof ColorGradingParams>(key: K, value: ColorGradingParams[K]) => {
    onChange({ ...params, [key]: value }, null);
  };

  const updateBand = (field: 'hue' | 'saturation' | 'lightness', value: number) => {
    onChange(
      {
        ...params,
        hsl: {
          ...params.hsl,
          [selectedBand]: {
            ...params.hsl[selectedBand],
            [field]: value,
          },
        },
      },
      null,
    );
  };

  const handleConfirmSavePreset = () => {
    const nextName = presetDraftName.trim() || `我的预设 ${customPresets.length + 1}`;
    const updated = saveCustomGradingPreset(nextName, params);
    setCustomPresets(updated);
    setPresetDraftName('');
    setIsSavingPreset(false);
    if (updated[0]) {
      onChange(cloneColorGradingParams(params), updated[0].id);
    }
  };

  const handleDeleteCustomPreset = (id: string) => {
    const updated = deleteCustomGradingPreset(id);
    setCustomPresets(updated);
    if (activePresetId === id) {
      onChange(params, null);
    }
  };

  const bandAdj = params.hsl[selectedBand];
  const hasClipLowWarning = Boolean(histogram && histogram.clippedLowRatio > 0.005);
  const hasClipHighWarning = Boolean(histogram && histogram.clippedHighRatio > 0.005);

  return (
    <aside className="canvas-inspector canvas-inspector--color" aria-label="专业调色面板">
      <GlassHost as="section" className="canvas-panel color-grading-panel">
        <div className="canvas-panel__heading">
          <h3>专业调色</h3>
          <span>实时预览</span>
        </div>

        <div
          className="color-grading-histogram-wrap"
          style={{
            padding: '0 var(--ui-space-3) var(--ui-space-2)',
            borderBottom: '1px solid var(--color-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div
            className="color-grading-histogram"
            style={{
              position: 'relative',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-border)',
              background: 'color-mix(in srgb, var(--color-bg-tertiary) 82%, #000000)',
              padding: '4px 4px 2px',
              overflow: 'hidden',
            }}
          >
            <svg
              viewBox={`0 0 ${HIST_W} ${HIST_H}`}
              className="color-grading-histogram__svg"
              role="img"
              aria-label="实时 RGB 与亮度直方图"
              style={{ display: 'block', width: '100%', height: '58px' }}
            >
              <line x1={HIST_W * 0.25} y1="0" x2={HIST_W * 0.25} y2={HIST_H} className="color-grading-curve__grid" />
              <line x1={HIST_W * 0.5} y1="0" x2={HIST_W * 0.5} y2={HIST_H} className="color-grading-curve__grid" />
              <line x1={HIST_W * 0.75} y1="0" x2={HIST_W * 0.75} y2={HIST_H} className="color-grading-curve__grid" />
              {histogramPaths ? (
                <>
                  <path
                    d={histogramPaths.luma}
                    fill="rgba(220, 224, 232, 0.2)"
                    stroke="rgba(220, 224, 232, 0.55)"
                    strokeWidth="0.9"
                  />
                  <path
                    d={histogramPaths.r}
                    fill="rgba(255, 69, 58, 0.34)"
                    stroke="rgba(255, 69, 58, 0.85)"
                    strokeWidth="0.9"
                    style={{ mixBlendMode: 'screen' }}
                  />
                  <path
                    d={histogramPaths.g}
                    fill="rgba(48, 209, 88, 0.32)"
                    stroke="rgba(48, 209, 88, 0.85)"
                    strokeWidth="0.9"
                    style={{ mixBlendMode: 'screen' }}
                  />
                  <path
                    d={histogramPaths.b}
                    fill="rgba(10, 132, 255, 0.34)"
                    stroke="rgba(10, 132, 255, 0.85)"
                    strokeWidth="0.9"
                    style={{ mixBlendMode: 'screen' }}
                  />
                </>
              ) : (
                <text
                  x={HIST_W / 2}
                  y={HIST_H / 2 + 4}
                  textAnchor="middle"
                  fill="var(--color-text-secondary)"
                  fontSize="10"
                >
                  等待画面直方图…
                </text>
              )}
            </svg>
          </div>

          <div
            className="color-grading-tools-bar"
            role="toolbar"
            aria-label="调色辅助工具"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: '4px',
            }}
          >
            <button
              type="button"
              className={`color-grading-tool-btn color-grading-tool-btn--clip-low${showClipLow ? ' is-active' : ''}${hasClipLowWarning ? ' has-warning' : ''}`}
              aria-pressed={showClipLow}
              disabled={disabled || !onToggleClipLow}
              title={
                histogram ? `暗部死黑溢出预览（当前 ${(histogram.clippedLowRatio * 100).toFixed(1)}%）` : '暗部溢出预览'
              }
              onClick={onToggleClipLow}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '4px 4px',
                fontSize: '10px',
                fontWeight: 600,
                borderRadius: 'var(--radius-sm)',
                border: showClipLow ? '1px solid #0a84ff' : '1px solid var(--color-border)',
                background: showClipLow ? 'rgba(10, 132, 255, 0.18)' : 'var(--color-bg-secondary)',
                color: showClipLow || hasClipLowWarning ? '#0a84ff' : 'var(--color-text-secondary)',
                cursor: disabled || !onToggleClipLow ? 'default' : 'pointer',
              }}
            >
              <span>暗部溢出</span>
            </button>

            <button
              type="button"
              className={`color-grading-tool-btn color-grading-tool-btn--clip-high${showClipHigh ? ' is-active' : ''}${hasClipHighWarning ? ' has-warning' : ''}`}
              aria-pressed={showClipHigh}
              disabled={disabled || !onToggleClipHigh}
              title={
                histogram
                  ? `高光过曝溢出预览（当前 ${(histogram.clippedHighRatio * 100).toFixed(1)}%）`
                  : '高光溢出预览'
              }
              onClick={onToggleClipHigh}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '4px 4px',
                fontSize: '10px',
                fontWeight: 600,
                borderRadius: 'var(--radius-sm)',
                border: showClipHigh ? '1px solid #ff3b30' : '1px solid var(--color-border)',
                background: showClipHigh ? 'rgba(255, 59, 48, 0.18)' : 'var(--color-bg-secondary)',
                color: showClipHigh || hasClipHighWarning ? '#ff3b30' : 'var(--color-text-secondary)',
                cursor: disabled || !onToggleClipHigh ? 'default' : 'pointer',
              }}
            >
              <span>高光溢出</span>
            </button>

            <button
              type="button"
              className={`color-grading-tool-btn color-grading-tool-btn--wb${wbPickerActive ? ' is-active' : ''}`}
              aria-pressed={wbPickerActive}
              disabled={disabled || !onToggleWbPicker}
              title="点击画面中性灰/白色区域自动校正白平衡"
              onClick={onToggleWbPicker}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '4px 4px',
                fontSize: '10px',
                fontWeight: 600,
                borderRadius: 'var(--radius-sm)',
                border: wbPickerActive ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                background: wbPickerActive ? 'var(--canvas-selected)' : 'var(--color-bg-secondary)',
                color: wbPickerActive ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                cursor: disabled || !onToggleWbPicker ? 'default' : 'pointer',
              }}
            >
              <Eyedropper size={11} />
              <span>白平衡</span>
            </button>

            <button
              type="button"
              className="color-grading-tool-btn color-grading-tool-btn--auto"
              disabled={disabled || !onAutoTone}
              title="一键分析画面亮度分布并自动优化影调"
              onClick={onAutoTone}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '4px 4px',
                fontSize: '10px',
                fontWeight: 600,
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--color-border)',
                background: 'var(--color-bg-secondary)',
                color: 'var(--color-text-primary)',
                cursor: disabled || !onAutoTone ? 'default' : 'pointer',
              }}
            >
              <MagicWand size={11} />
              <span>自动影调</span>
            </button>
          </div>
        </div>

        <div className="color-grading-panel__scroll">
          <GradingAccordion
            title="预设 · 3D LUT · 追色"
            open={openSections.presets}
            modified={Boolean((activePresetId && activePresetId !== 'original') || cubeLut || referenceTransfer)}
            onToggle={() => toggleSection('presets')}
          >
            <div className="color-grading-presets">
              {COLOR_GRADING_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="color-grading-preset-chip"
                  aria-pressed={activePresetId === preset.id}
                  disabled={disabled}
                  onClick={() => onChange(cloneColorGradingParams(preset.params), preset.id)}
                >
                  {preset.name}
                </button>
              ))}
            </div>

            {customPresets.length > 0 && (
              <div
                className="color-grading-custom-presets"
                style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}
              >
                <span className="color-grading-section__title">自定义预设</span>
                <div className="color-grading-presets">
                  {customPresets.map((preset) => (
                    <div
                      key={preset.id}
                      className="color-grading-custom-preset-item"
                      style={{ display: 'flex', alignItems: 'center', gap: '2px', minWidth: 0 }}
                    >
                      <button
                        type="button"
                        className="color-grading-preset-chip"
                        aria-pressed={activePresetId === preset.id}
                        disabled={disabled}
                        title={preset.name}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        onClick={() => onChange(cloneColorGradingParams(preset.params), preset.id)}
                      >
                        {preset.name}
                      </button>
                      <button
                        type="button"
                        className="canvas-icon"
                        title={`删除预设「${preset.name}」`}
                        aria-label={`删除预设 ${preset.name}`}
                        disabled={disabled}
                        onClick={() => handleDeleteCustomPreset(preset.id)}
                        style={{ flexShrink: 0 }}
                      >
                        <Trash size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {isSavingPreset ? (
              <div
                className="color-grading-save-preset-form"
                style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <input
                  type="text"
                  value={presetDraftName}
                  maxLength={24}
                  placeholder="输入预设名称…"
                  aria-label="自定义预设名称"
                  disabled={disabled}
                  onChange={(e) => setPresetDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleConfirmSavePreset();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setIsSavingPreset(false);
                      setPresetDraftName('');
                    }
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: '26px',
                    padding: '2px 8px',
                    fontSize: '11px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border-strong)',
                    background: 'var(--color-bg-tertiary)',
                    color: 'var(--color-text-primary)',
                  }}
                />
                <button
                  type="button"
                  className="canvas-icon"
                  title="保存预设"
                  aria-label="保存预设"
                  disabled={disabled}
                  onClick={handleConfirmSavePreset}
                >
                  <Check size={13} />
                </button>
                <button
                  type="button"
                  className="canvas-icon"
                  title="取消"
                  aria-label="取消保存预设"
                  onClick={() => {
                    setIsSavingPreset(false);
                    setPresetDraftName('');
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="color-grading-ref__upload color-grading-save-preset-btn"
                disabled={disabled}
                onClick={() => setIsSavingPreset(true)}
                style={{ padding: '5px 8px' }}
              >
                <Plus size={13} />
                <span>存为预设</span>
              </button>
            )}

            <div className="color-grading-ref color-grading-lut">
              {cubeLut ? (
                <div className="color-grading-ref__card">
                  <div
                    className="color-grading-lut__badge"
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: 'var(--ui-radius-detail)',
                      border: '1px solid var(--color-border-strong)',
                      background: 'var(--color-bg-tertiary)',
                      display: 'inline-flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '9px',
                      fontWeight: 700,
                      color: 'var(--color-accent)',
                      flexShrink: 0,
                    }}
                  >
                    <Cube size={13} />
                    <span>{cubeLut.lut.size}³</span>
                  </div>
                  <div className="color-grading-ref__meta">
                    <span title={cubeLut.lut.name}>{cubeLut.lut.name}</span>
                    <button
                      type="button"
                      className="canvas-icon"
                      title="移除 3D LUT"
                      aria-label="移除 3D LUT"
                      disabled={disabled || !onClearCubeLut}
                      onClick={() => {
                        setLutError(null);
                        onClearCubeLut?.();
                      }}
                    >
                      <Trash size={14} />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="color-grading-ref__upload"
                  disabled={disabled || isLoadingLut || !onUploadCubeLut}
                  onClick={() => lutInput.current?.click()}
                >
                  <Cube size={15} />
                  <span>{isLoadingLut ? '解析 .cube LUT 中...' : '导入 3D LUT (.cube)'}</span>
                </button>
              )}
              <input
                ref={lutInput}
                type="file"
                accept=".cube,.CUBE"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file || !onUploadCubeLut) return;
                  setLutError(null);
                  setIsLoadingLut(true);
                  void onUploadCubeLut(file)
                    .catch((err: unknown) => {
                      setLutError(err instanceof Error ? err.message : '无法解析 .cube LUT 文件');
                    })
                    .finally(() => setIsLoadingLut(false));
                }}
              />
              {lutError && (
                <p
                  role="alert"
                  className="color-grading-lut__error"
                  style={{ margin: 0, fontSize: '10px', color: '#ff453a', lineHeight: 1.4 }}
                >
                  {lutError}
                </p>
              )}
              {cubeLut && onChangeCubeLutStrength && (
                <GradingSlider
                  label="LUT 强度"
                  value={Math.round(cubeLut.strength * 100)}
                  min={0}
                  max={100}
                  defaultValue={100}
                  disabled={disabled}
                  formatValue={(v) => `${v}%`}
                  onChange={(v) => onChangeCubeLutStrength(v / 100)}
                />
              )}
            </div>

            <div className="color-grading-ref">
              {referenceTransfer ? (
                <div className="color-grading-ref__card">
                  <img
                    src={referenceTransfer.previewUrl}
                    alt={referenceTransfer.name}
                    className="color-grading-ref__thumb"
                  />
                  <div className="color-grading-ref__meta">
                    <span title={referenceTransfer.name}>{referenceTransfer.name}</span>
                    <button
                      type="button"
                      className="canvas-icon"
                      title="移除参考图"
                      aria-label="移除参考图"
                      disabled={disabled}
                      onClick={onClearReference}
                    >
                      <Trash size={14} />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="color-grading-ref__upload"
                  disabled={disabled || isLoadingRef}
                  onClick={() => refInput.current?.click()}
                >
                  <ImageSquare size={15} />
                  <span>{isLoadingRef ? '分析参考图中...' : '上传参考图自动匹配色调'}</span>
                </button>
              )}
              <input
                ref={refInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  setIsLoadingRef(true);
                  void onUploadReferenceImage(file).finally(() => setIsLoadingRef(false));
                }}
              />
              {referenceTransfer && (
                <GradingSlider
                  label="追色强度"
                  value={Math.round(referenceTransfer.strength * 100)}
                  min={0}
                  max={100}
                  defaultValue={75}
                  disabled={disabled}
                  formatValue={(v) => `${v}%`}
                  onChange={(v) => onChangeReferenceStrength(v / 100)}
                />
              )}
            </div>
          </GradingAccordion>

          <GradingAccordion
            title="基础影调与色彩"
            open={openSections.basic}
            modified={basicModified}
            onToggle={() => toggleSection('basic')}
          >
            <GradingSlider
              label="曝光"
              value={params.exposure}
              min={-100}
              max={100}
              disabled={disabled}
              formatValue={(v) => `${v >= 0 ? '+' : ''}${(v / 50).toFixed(2)} EV`}
              onChange={(v) => updateParam('exposure', v)}
            />
            <GradingSlider
              label="对比度"
              value={params.contrast}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('contrast', v)}
            />
            <GradingSlider
              label="高光"
              value={params.highlights}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('highlights', v)}
            />
            <GradingSlider
              label="阴影"
              value={params.shadows}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('shadows', v)}
            />
            <GradingSlider
              label="白色"
              value={params.whites}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('whites', v)}
            />
            <GradingSlider
              label="黑色"
              value={params.blacks}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('blacks', v)}
            />
            <GradingSlider
              label="色温"
              value={params.temperature}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('temperature', v)}
            />
            <GradingSlider
              label="色调"
              value={params.tint}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('tint', v)}
            />
            <GradingSlider
              label="饱和度"
              value={params.saturation}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('saturation', v)}
            />
            <GradingSlider
              label="自然饱和度"
              value={params.vibrance}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('vibrance', v)}
            />
          </GradingAccordion>

          <GradingAccordion
            title="交互式 RGB 曲线"
            open={openSections.curve}
            modified={curveModified}
            onToggle={() => toggleSection('curve')}
          >
            <InteractiveCurveEditor
              curves={params.curves}
              histogram={histogram}
              disabled={disabled}
              onChange={(nextCurves) => updateParam('curves', nextCurves)}
            />
          </GradingAccordion>

          <GradingAccordion
            title="三轮色轮（分离色调）"
            open={openSections.wheels}
            modified={wheelsModified}
            onToggle={() => toggleSection('wheels')}
          >
            <ColorWheelControl
              wheels={params.wheels}
              disabled={disabled}
              onChange={(nextWheels) => updateParam('wheels', nextWheels)}
            />
          </GradingAccordion>

          <GradingAccordion
            title="色阶"
            open={openSections.levels}
            modified={levelsModified}
            onToggle={() => toggleSection('levels')}
          >
            <GradingSlider
              label="黑场"
              value={params.levelsBlack}
              min={0}
              max={Math.min(240, params.levelsWhite - 5)}
              defaultValue={0}
              disabled={disabled}
              onChange={(v) => updateParam('levelsBlack', v)}
            />
            <GradingSlider
              label="中间调"
              value={Number(params.levelsGamma.toFixed(2))}
              min={0.2}
              max={3}
              step={0.05}
              defaultValue={1}
              disabled={disabled}
              formatValue={(v) => v.toFixed(2)}
              onChange={(v) => updateParam('levelsGamma', Number(v.toFixed(2)))}
            />
            <GradingSlider
              label="白场"
              value={params.levelsWhite}
              min={Math.max(15, params.levelsBlack + 5)}
              max={255}
              defaultValue={255}
              disabled={disabled}
              onChange={(v) => updateParam('levelsWhite', v)}
            />
          </GradingAccordion>

          <GradingAccordion
            title="HSL 分色"
            open={openSections.hsl}
            modified={hslModified}
            onToggle={() => toggleSection('hsl')}
          >
            <div className="color-grading-hsl-bands" role="group" aria-label="色相通道">
              {HSL_BANDS.map((band) => {
                const adj = params.hsl[band.key];
                const active = selectedBand === band.key;
                const modified = adj.hue !== 0 || adj.saturation !== 0 || adj.lightness !== 0;
                return (
                  <button
                    key={band.key}
                    type="button"
                    className={`color-grading-hsl-chip${modified ? ' is-modified' : ''}`}
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={() => setSelectedBand(band.key)}
                  >
                    <span className="color-grading-hsl-chip__dot" style={{ background: band.color }} />
                    {band.label}
                  </button>
                );
              })}
            </div>
            <GradingSlider
              label="色相"
              value={bandAdj.hue}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateBand('hue', v)}
            />
            <GradingSlider
              label="饱和度"
              value={bandAdj.saturation}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateBand('saturation', v)}
            />
            <GradingSlider
              label="明度"
              value={bandAdj.lightness}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateBand('lightness', v)}
            />
          </GradingAccordion>

          <GradingAccordion
            title="质感与电影光学"
            open={openSections.optics}
            modified={opticsModified}
            onToggle={() => toggleSection('optics')}
          >
            <GradingSlider
              label="清晰度"
              value={params.clarity}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('clarity', v)}
            />
            <GradingSlider
              label="去雾"
              value={params.dehaze}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('dehaze', v)}
            />
            <GradingSlider
              label="锐化"
              value={params.sharpen}
              min={0}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('sharpen', v)}
            />
            <GradingSlider
              label="高斯模糊"
              value={params.blurAmount}
              min={0}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('blurAmount', v)}
            />
            <GradingSlider
              label="景深模糊"
              value={params.dofBlur}
              min={0}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('dofBlur', v)}
            />
            {params.dofBlur > 0 && (
              <GradingSlider
                label="焦点位置"
                value={params.dofFocusY}
                min={0}
                max={100}
                defaultValue={50}
                disabled={disabled}
                formatValue={(v) => `${v}%`}
                onChange={(v) => updateParam('dofFocusY', v)}
              />
            )}
            <button
              type="button"
              className={`color-grading-invert-btn${params.invert ? ' is-active' : ''}`}
              aria-pressed={params.invert}
              disabled={disabled}
              title="反相 RGB 通道（保留透明通道）"
              onClick={() => updateParam('invert', !params.invert)}
            >
              <CircleHalf size={13} />
              <span>色彩反相（Invert）</span>
              <span className="color-grading-invert-btn__state">{params.invert ? '已开启' : '关闭'}</span>
            </button>
            <GradingSlider
              label="暗角"
              value={params.vignetteAmount}
              min={-100}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('vignetteAmount', v)}
            />
            <GradingSlider
              label="暗角羽化"
              value={params.vignetteFeather}
              min={0}
              max={100}
              defaultValue={60}
              disabled={disabled}
              onChange={(v) => updateParam('vignetteFeather', v)}
            />
            <GradingSlider
              label="胶片颗粒"
              value={params.grainAmount}
              min={0}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('grainAmount', v)}
            />
            <GradingSlider
              label="颗粒大小"
              value={Number(params.grainSize.toFixed(1))}
              min={1}
              max={3}
              step={0.1}
              defaultValue={1.5}
              disabled={disabled}
              formatValue={(v) => v.toFixed(1)}
              onChange={(v) => updateParam('grainSize', Number(v.toFixed(1)))}
            />
            <GradingSlider
              label="高光辉光"
              value={params.bloomAmount}
              min={0}
              max={100}
              disabled={disabled}
              onChange={(v) => updateParam('bloomAmount', v)}
            />
          </GradingAccordion>
        </div>

        <div className="color-grading-panel__footer">
          <Button
            small
            disabled={disabled || !hasGradingChanges || activeLayerLocked}
            title={activeLayerLocked ? '当前图层已锁定，请先解锁或使用「应用到合并画面」' : '应用调色到当前图层'}
            onClick={onApplyToActiveLayer}
          >
            应用到当前图层
          </Button>
          <div className="color-grading-panel__footer-row">
            <Button small variant="secondary" disabled={disabled || !hasGradingChanges} onClick={onApplyToMergedCanvas}>
              应用到合并画面
            </Button>
            <Button small variant="secondary" disabled={disabled || !hasGradingChanges} onClick={onReset}>
              <ArrowCounterClockwise size={13} /> 重置
            </Button>
          </div>
        </div>
      </GlassHost>
    </aside>
  );
}
