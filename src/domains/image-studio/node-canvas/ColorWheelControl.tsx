import { ArrowCounterClockwise } from '@phosphor-icons/react';
import { type PointerEvent, useRef, useState } from 'react';
import { RangeInput } from '@/ui/FormPrimitives';
import type { ColorWheelsParams, WheelGrade } from './colorGrading';

export interface ColorWheelControlProps {
  wheels: ColorWheelsParams;
  disabled?: boolean;
  onChange: (nextWheels: ColorWheelsParams) => void;
}

type WheelZoneKey = keyof ColorWheelsParams;

const WHEEL_SIZE = 136;
const WHEEL_CENTER = WHEEL_SIZE / 2;
const MAX_RADIUS = WHEEL_CENTER - 8;

const WHEEL_ZONES: ReadonlyArray<{ key: WheelZoneKey; label: string }> = [
  { key: 'shadows', label: '阴影' },
  { key: 'midtones', label: '中间调' },
  { key: 'highlights', label: '高光' },
];

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : Math.min(value, max);
}

function isWheelModified(wheel: WheelGrade): boolean {
  return wheel.saturation > 0 || Math.abs(wheel.luminance) > 0;
}

function wheelDotColor(wheel: WheelGrade): string {
  if (wheel.saturation > 0) {
    return `hsl(${Math.round(wheel.hue)}, ${Math.max(45, Math.round(wheel.saturation))}%, 56%)`;
  }
  return 'var(--color-accent, #0a84ff)';
}

export function ColorWheelControl({ wheels, disabled = false, onChange }: ColorWheelControlProps) {
  const [activeZone, setActiveZone] = useState<WheelZoneKey>('shadows');
  const discRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const currentWheel = wheels[activeZone];
  const modified = isWheelModified(currentWheel);

  const updateCurrentWheel = (patch: Partial<WheelGrade>) => {
    onChange({
      ...wheels,
      [activeZone]: {
        ...currentWheel,
        ...patch,
      },
    });
  };

  const applyPointerPosition = (clientX: number, clientY: number) => {
    const disc = discRef.current;
    if (!disc) return;
    const rect = disc.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const maxPx = Math.min(rect.width, rect.height) / 2 - 8;
    const dist = Math.hypot(dx, dy);

    if (dist < 2.5) {
      updateCurrentWheel({ hue: 0, saturation: 0 });
      return;
    }

    const angleDeg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    const saturation = Math.round(clamp((dist / Math.max(1, maxPx)) * 100, 0, 100));
    updateCurrentWheel({
      hue: Math.round(angleDeg) % 360,
      saturation,
    });
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return;
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    applyPointerPosition(event.clientX, event.clientY);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || !draggingRef.current) return;
    applyPointerPosition(event.clientX, event.clientY);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const rad = (currentWheel.hue * Math.PI) / 180;
  const radiusPx = (clamp(currentWheel.saturation, 0, 100) / 100) * MAX_RADIUS;
  const handleX = WHEEL_CENTER + Math.cos(rad) * radiusPx;
  const handleY = WHEEL_CENTER + Math.sin(rad) * radiusPx;

  return (
    <div className="color-grading-wheel" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div
        className="color-grading-wheel__zones"
        role="group"
        aria-label="分离色调区域"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '4px' }}
      >
        {WHEEL_ZONES.map((zone) => {
          const zWheel = wheels[zone.key];
          const zModified = isWheelModified(zWheel);
          const isSelected = activeZone === zone.key;
          return (
            <button
              key={zone.key}
              type="button"
              className={`color-grading-hsl-chip color-grading-wheel__zone-btn${zModified ? ' is-modified' : ''}`}
              aria-pressed={isSelected}
              disabled={disabled}
              onClick={() => setActiveZone(zone.key)}
            >
              {zModified && (
                <span
                  className="color-grading-hsl-chip__dot"
                  style={{ background: wheelDotColor(zWheel) }}
                  aria-hidden="true"
                />
              )}
              <span>{zone.label}</span>
            </button>
          );
        })}
      </div>

      <div
        className="color-grading-wheel__stage"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '6px',
          padding: '6px 0 2px',
        }}
      >
        <div
          ref={discRef}
          className="color-grading-wheel__disc"
          role="slider"
          aria-label={`${WHEEL_ZONES.find((z) => z.key === activeZone)?.label ?? '色轮'} 色轮偏移`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={currentWheel.saturation}
          tabIndex={disabled ? -1 : 0}
          title="拖动调节色偏，双击重置色相与饱和度"
          style={{
            position: 'relative',
            width: `${WHEEL_SIZE}px`,
            height: `${WHEEL_SIZE}px`,
            borderRadius: '50%',
            background:
              'radial-gradient(circle, rgba(255,255,255,0.88) 0%, rgba(255,255,255,0.18) 54%, rgba(0,0,0,0.08) 100%), conic-gradient(from 90deg, #ff3b30, #ffcc00, #34c759, #00c7be, #0a84ff, #af52de, #ff2d55, #ff3b30)',
            border: '1px solid var(--color-border-strong)',
            boxShadow: 'inset 0 0 12px rgba(0, 0, 0, 0.28)',
            cursor: disabled ? 'not-allowed' : 'crosshair',
            touchAction: 'none',
            userSelect: 'none',
            opacity: disabled ? 0.55 : 1,
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onDoubleClick={() => {
            if (!disabled) updateCurrentWheel({ hue: 0, saturation: 0 });
          }}
        >
          <svg
            viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`}
            width={WHEEL_SIZE}
            height={WHEEL_SIZE}
            aria-hidden="true"
            style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
          >
            <line
              x1={WHEEL_CENTER}
              y1="6"
              x2={WHEEL_CENTER}
              y2={WHEEL_SIZE - 6}
              stroke="rgba(0,0,0,0.28)"
              strokeWidth="1"
            />
            <line
              x1="6"
              y1={WHEEL_CENTER}
              x2={WHEEL_SIZE - 6}
              y2={WHEEL_CENTER}
              stroke="rgba(0,0,0,0.28)"
              strokeWidth="1"
            />
            <circle
              cx={WHEEL_CENTER}
              cy={WHEEL_CENTER}
              r={MAX_RADIUS * 0.5}
              fill="none"
              stroke="rgba(0,0,0,0.16)"
              strokeWidth="0.8"
              strokeDasharray="2 2"
            />
            {currentWheel.saturation > 0 && (
              <line
                x1={WHEEL_CENTER}
                y1={WHEEL_CENTER}
                x2={handleX}
                y2={handleY}
                stroke="rgba(255,255,255,0.9)"
                strokeWidth="1.5"
              />
            )}
          </svg>

          <span
            className="color-grading-wheel__handle"
            style={{
              position: 'absolute',
              left: `${handleX}px`,
              top: `${handleY}px`,
              width: '14px',
              height: '14px',
              marginLeft: '-7px',
              marginTop: '-7px',
              borderRadius: '50%',
              border: '2px solid #ffffff',
              background: currentWheel.saturation > 0 ? `hsl(${currentWheel.hue}, 85%, 52%)` : 'rgba(20,24,32,0.75)',
              boxShadow: '0 1px 4px rgba(0, 0, 0, 0.55)',
              pointerEvents: 'none',
            }}
          />
        </div>

        <div
          className="color-grading-wheel__readout"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            fontSize: '10px',
            color: 'var(--color-text-secondary)',
          }}
        >
          <span>
            {currentWheel.saturation > 0
              ? `色相 ${Math.round(currentWheel.hue)}° · 偏移 ${Math.round(currentWheel.saturation)}%`
              : '未偏移 · 双击色轮重置'}
          </span>
          <button
            type="button"
            className="color-grading-wheel__reset"
            disabled={disabled || !modified}
            onClick={() => updateCurrentWheel({ hue: 0, saturation: 0, luminance: 0 })}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px',
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              cursor: disabled || !modified ? 'default' : 'pointer',
              opacity: disabled || !modified ? 0.45 : 0.9,
              fontSize: '10px',
              padding: '2px 4px',
            }}
          >
            <ArrowCounterClockwise size={11} />
            <span>重置本轮</span>
          </button>
        </div>
      </div>

      <div className="color-grading-slider">
        <button
          type="button"
          className="color-grading-slider__head"
          title="双击重置明度"
          disabled={disabled}
          onDoubleClick={() => {
            if (!disabled) updateCurrentWheel({ luminance: 0 });
          }}
        >
          <span className={currentWheel.luminance !== 0 ? 'is-modified' : ''}>明度</span>
          <output>{currentWheel.luminance > 0 ? `+${currentWheel.luminance}` : `${currentWheel.luminance}`}</output>
        </button>
        <RangeInput
          min={-50}
          max={50}
          step={1}
          value={currentWheel.luminance}
          disabled={disabled}
          aria-label="色轮明度"
          onChange={(val) => updateCurrentWheel({ luminance: val })}
        />
      </div>
    </div>
  );
}
