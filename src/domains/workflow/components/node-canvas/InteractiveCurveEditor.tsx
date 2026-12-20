import { ArrowCounterClockwise } from '@phosphor-icons/react';
import { type MouseEvent, type PointerEvent, useMemo, useRef, useState } from 'react';
import {
  type ColorCurvesParams,
  CURVE_PRESETS,
  type CurveChannelKey,
  type CurveControlPoint,
  type HistogramData,
  sampleFreeCurve,
} from './colorGrading';

export interface InteractiveCurveEditorProps {
  curves: ColorCurvesParams;
  histogram?: HistogramData | null;
  disabled?: boolean;
  onChange: (nextCurves: ColorCurvesParams) => void;
}

const VB_W = 220;
const VB_H = 140;
const MAX_POINTS = 10;
const MIN_X_GAP = 4;
const HIT_RADIUS_SVG = 12;

const CHANNEL_META: ReadonlyArray<{
  key: CurveChannelKey;
  label: string;
  stroke: string;
  histFill: string;
  dotColor: string;
}> = [
  {
    key: 'rgb',
    label: 'RGB',
    stroke: 'var(--color-text-primary, #f5f5f7)',
    histFill: 'color-mix(in srgb, var(--color-text-primary, #f5f5f7) 16%, transparent)',
    dotColor: 'var(--color-text-primary, #e5e7eb)',
  },
  { key: 'r', label: '红', stroke: '#ff453a', histFill: 'rgba(255,69,58,0.2)', dotColor: '#ff453a' },
  { key: 'g', label: '绿', stroke: '#30d158', histFill: 'rgba(48,209,88,0.2)', dotColor: '#30d158' },
  { key: 'b', label: '蓝', stroke: '#0a84ff', histFill: 'rgba(10,132,255,0.2)', dotColor: '#0a84ff' },
];

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : Math.min(value, max);
}

function toSvgX(x: number): number {
  return (clamp(x, 0, 255) / 255) * VB_W;
}

function toSvgY(y: number): number {
  return VB_H - (clamp(y, 0, 255) / 255) * VB_H;
}

function isChannelModified(points: readonly CurveControlPoint[]): boolean {
  if (points.length !== 2) return true;
  return (
    Math.abs(points[0].x) > 1e-3 ||
    Math.abs(points[0].y) > 1e-3 ||
    Math.abs(points[1].x - 255) > 1e-3 ||
    Math.abs(points[1].y - 255) > 1e-3
  );
}

function buildHistogramAreaPath(values: readonly number[]): string {
  const count = values.length;
  if (count < 2) return '';
  const parts: string[] = [`M0,${VB_H}`];
  for (let i = 0; i < count; i += 1) {
    const x = (i / (count - 1)) * VB_W;
    const y = VB_H - clamp(values[i], 0, 1) * (VB_H * 0.88);
    parts.push(`L${x.toFixed(1)},${y.toFixed(1)}`);
  }
  parts.push(`L${VB_W},${VB_H} Z`);
  return parts.join(' ');
}

export function InteractiveCurveEditor({ curves, histogram, disabled = false, onChange }: InteractiveCurveEditorProps) {
  const [channel, setChannel] = useState<CurveChannelKey>('rgb');
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragIndexRef = useRef<number | null>(null);

  const activePoints = curves[channel];
  const channelMeta = CHANNEL_META.find((item) => item.key === channel) ?? CHANNEL_META[0];
  const activeChannelModified = isChannelModified(activePoints);

  const curvePath = useMemo(() => {
    const samples = 64;
    const segments: string[] = [];
    for (let i = 0; i <= samples; i += 1) {
      const input = (i / samples) * 255;
      const out = sampleFreeCurve(activePoints, input);
      segments.push(`${i === 0 ? 'M' : 'L'}${toSvgX(input).toFixed(1)},${toSvgY(out).toFixed(1)}`);
    }
    return segments.join(' ');
  }, [activePoints]);

  const ghostHistogramPath = useMemo(() => {
    if (!histogram) return '';
    const series = channel === 'rgb' ? histogram.luma : histogram[channel];
    return buildHistogramAreaPath(series);
  }, [channel, histogram]);

  const commitChannelPoints = (nextPoints: CurveControlPoint[]) => {
    onChange({
      ...curves,
      [channel]: nextPoints,
    });
  };

  const clientToCurvePoint = (clientX: number, clientY: number): CurveControlPoint | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    return {
      x: Math.round(nx * 255),
      y: Math.round(ny * 255),
    };
  };

  const findHitPointIndex = (pt: CurveControlPoint): number => {
    const px = toSvgX(pt.x);
    const py = toSvgY(pt.y);
    let bestIdx = -1;
    let bestDist = HIT_RADIUS_SVG;
    for (let i = 0; i < activePoints.length; i += 1) {
      const dx = toSvgX(activePoints[i].x) - px;
      const dy = toSvgY(activePoints[i].y) - py;
      const dist = Math.hypot(dx, dy);
      if (dist <= bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (disabled || event.button !== 0) return;
    const pt = clientToCurvePoint(event.clientX, event.clientY);
    if (!pt) return;

    const hitIdx = findHitPointIndex(pt);
    if (hitIdx >= 0) {
      dragIndexRef.current = hitIdx;
      setActiveIndex(hitIdx);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (activePoints.length >= MAX_POINTS) return;

    // Avoid inserting right on top of an existing point's X coordinate
    const nearXIdx = activePoints.findIndex((existing) => Math.abs(existing.x - pt.x) < MIN_X_GAP);
    if (nearXIdx >= 0) {
      const next = activePoints.map((existing, idx) => (idx === nearXIdx ? { x: existing.x, y: pt.y } : existing));
      commitChannelPoints(next);
      dragIndexRef.current = nearXIdx;
      setActiveIndex(nearXIdx);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    const inserted = [...activePoints, pt].sort((a, b) => a.x - b.x);
    const newIdx = inserted.indexOf(pt);
    commitChannelPoints(inserted);
    dragIndexRef.current = newIdx;
    setActiveIndex(newIdx);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const dragIdx = dragIndexRef.current;
    if (disabled || dragIdx === null || dragIdx < 0 || dragIdx >= activePoints.length) return;
    const pt = clientToCurvePoint(event.clientX, event.clientY);
    if (!pt) return;

    const minX = dragIdx === 0 ? 0 : Math.min(255, activePoints[dragIdx - 1].x + MIN_X_GAP);
    const maxX = dragIdx === activePoints.length - 1 ? 255 : Math.max(0, activePoints[dragIdx + 1].x - MIN_X_GAP);
    const clampedX = clamp(pt.x, minX, maxX);
    const clampedY = clamp(pt.y, 0, 255);

    const next = activePoints.map((existing, idx) => (idx === dragIdx ? { x: clampedX, y: clampedY } : existing));
    commitChannelPoints(next);
  };

  const handlePointerEnd = (event: PointerEvent<SVGSVGElement>) => {
    if (dragIndexRef.current === null) return;
    dragIndexRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleDoubleClick = (event: MouseEvent<SVGSVGElement>) => {
    if (disabled) return;
    const pt = clientToCurvePoint(event.clientX, event.clientY);
    if (!pt) return;

    const hitIdx = findHitPointIndex(pt);
    if (hitIdx < 0) return;

    if (hitIdx > 0 && hitIdx < activePoints.length - 1) {
      const next = activePoints.filter((_, idx) => idx !== hitIdx);
      commitChannelPoints(next);
      setActiveIndex(null);
      return;
    }

    // Double-clicking an endpoint resets it to its corner default
    const next = activePoints.map((existing, idx) => {
      if (idx === 0 && hitIdx === 0) return { x: 0, y: 0 };
      if (idx === activePoints.length - 1 && hitIdx === activePoints.length - 1) return { x: 255, y: 255 };
      return existing;
    });
    commitChannelPoints(next);
  };

  const handleResetChannel = () => {
    if (disabled) return;
    commitChannelPoints([
      { x: 0, y: 0 },
      { x: 255, y: 255 },
    ]);
    setActiveIndex(null);
  };

  const selectedPoint = activeIndex !== null ? (activePoints[activeIndex] ?? null) : null;

  return (
    <div className="color-grading-curve-editor" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div
        className="color-grading-curve-editor__channels"
        role="group"
        aria-label="曲线通道"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '4px' }}
      >
        {CHANNEL_META.map((item) => {
          const isActive = channel === item.key;
          const modified = isChannelModified(curves[item.key]);
          return (
            <button
              key={item.key}
              type="button"
              className={`color-grading-hsl-chip color-grading-curve-channel${modified ? ' is-modified' : ''}`}
              aria-pressed={isActive}
              disabled={disabled}
              onClick={() => {
                setChannel(item.key);
                setActiveIndex(null);
              }}
            >
              <span className="color-grading-hsl-chip__dot" style={{ background: item.dotColor }} aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div
        className="color-grading-curve color-grading-curve--interactive"
        style={{ padding: '8px', touchAction: 'none', userSelect: 'none' }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${VB_W} ${VB_H}`}
          className="color-grading-curve__svg color-grading-curve__svg--interactive"
          role="img"
          aria-label={`交互式 ${channelMeta.label} 通道曲线编辑器`}
          style={{
            display: 'block',
            width: '100%',
            height: '140px',
            overflow: 'visible',
            cursor: disabled ? 'not-allowed' : 'crosshair',
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onDoubleClick={handleDoubleClick}
        >
          <line x1={VB_W * 0.25} y1="0" x2={VB_W * 0.25} y2={VB_H} className="color-grading-curve__grid" />
          <line x1={VB_W * 0.5} y1="0" x2={VB_W * 0.5} y2={VB_H} className="color-grading-curve__grid" />
          <line x1={VB_W * 0.75} y1="0" x2={VB_W * 0.75} y2={VB_H} className="color-grading-curve__grid" />
          <line x1="0" y1={VB_H * 0.25} x2={VB_W} y2={VB_H * 0.25} className="color-grading-curve__grid" />
          <line x1="0" y1={VB_H * 0.5} x2={VB_W} y2={VB_H * 0.5} className="color-grading-curve__grid" />
          <line x1="0" y1={VB_H * 0.75} x2={VB_W} y2={VB_H * 0.75} className="color-grading-curve__grid" />
          <line x1="0" y1={VB_H} x2={VB_W} y2="0" className="color-grading-curve__diag" />

          {ghostHistogramPath && (
            <path
              d={ghostHistogramPath}
              className="color-grading-curve__ghost-hist"
              fill={channelMeta.histFill}
              stroke="none"
            />
          )}

          <path d={curvePath} className="color-grading-curve__path" style={{ stroke: channelMeta.stroke }} />

          {activePoints.map((pt, idx) => {
            const isSelected = activeIndex === idx;
            return (
              <circle
                key={`${channel}-${idx}`}
                cx={toSvgX(pt.x)}
                cy={toSvgY(pt.y)}
                r={isSelected ? 5 : 4}
                className={`color-grading-curve__dot${isSelected ? ' is-active' : ''}`}
                style={{
                  stroke: channelMeta.stroke,
                  fill: isSelected ? channelMeta.stroke : 'var(--color-bg-primary, #111318)',
                  cursor: disabled ? 'not-allowed' : 'grab',
                }}
              />
            );
          })}
        </svg>
      </div>

      <div
        className="color-grading-curve-editor__meta"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '6px',
          fontSize: '10px',
          color: 'var(--color-text-secondary)',
        }}
      >
        <span>
          {selectedPoint ? `输入 ${selectedPoint.x} → 输出 ${selectedPoint.y}` : '单击加点 · 拖动调节 · 双击删点'}
        </span>
        <button
          type="button"
          className="color-grading-curve-editor__reset"
          disabled={disabled || !activeChannelModified}
          onClick={handleResetChannel}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '3px',
            border: 'none',
            background: 'transparent',
            color: 'inherit',
            cursor: disabled || !activeChannelModified ? 'default' : 'pointer',
            opacity: disabled || !activeChannelModified ? 0.45 : 0.9,
            fontSize: '10px',
            padding: '2px 4px',
          }}
        >
          <ArrowCounterClockwise size={11} />
          <span>重置当前通道</span>
        </button>
      </div>

      <div
        className="color-grading-curve-editor__presets"
        role="group"
        aria-label="曲线快捷预设"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '4px' }}
      >
        {CURVE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="color-grading-preset-chip color-grading-curve-preset"
            disabled={disabled}
            onClick={() => {
              commitChannelPoints(preset.points.map((p) => ({ x: p.x, y: p.y })));
              setActiveIndex(null);
            }}
            style={{ fontSize: '10px', padding: '4px 4px' }}
          >
            {preset.id === 'soft-air' ? '空气感' : preset.name}
          </button>
        ))}
      </div>
    </div>
  );
}
