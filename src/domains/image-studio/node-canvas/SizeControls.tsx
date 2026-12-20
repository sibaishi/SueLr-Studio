import { useState } from 'react';
import { Button, Checkbox, Select, TextInput } from '@/ui/FormPrimitives';
import {
  type CanvasDimensions,
  MAX_CANVAS_PIXELS,
  MAX_IMAGE_SIDE,
  MAX_SKETCH_SIDE,
  MIN_SKETCH_SIDE,
  SKETCH_RATIOS,
} from './types';

export function CanvasSizeControls({
  dimensions,
  disabled,
  isSketch,
  onApply,
}: {
  dimensions: CanvasDimensions;
  disabled: boolean;
  isSketch: boolean;
  onApply: (dimensions: CanvasDimensions, anchorX: number, anchorY: number) => void;
}) {
  const [width, setWidth] = useState(String(dimensions.width));
  const [height, setHeight] = useState(String(dimensions.height));
  const [anchor, setAnchor] = useState('0.5,0.5');
  const maxSide = isSketch ? MAX_SKETCH_SIDE : MAX_IMAGE_SIDE;
  const pixelWidth = Number(width);
  const pixelHeight = Number(height);
  const validSize =
    [pixelWidth, pixelHeight].every((side) => Number.isInteger(side) && side >= MIN_SKETCH_SIDE && side <= maxSide) &&
    pixelWidth * pixelHeight <= MAX_CANVAS_PIXELS;
  const ratio = SKETCH_RATIOS.find(([x, y]) => pixelWidth > 0 && pixelWidth * y === pixelHeight * x);

  return (
    <form
      className="canvas-size-form"
      onSubmit={(event) => {
        event.preventDefault();
        const [anchorX, anchorY] = anchor.split(',').map(Number);
        if (!disabled && validSize) onApply({ width: pixelWidth, height: pixelHeight }, anchorX, anchorY);
      }}
    >
      <label>
        画布比例
        <Select
          value={ratio?.join(':') ?? ''}
          disabled={disabled}
          onChange={(value) => {
            if (!value) return;
            const [x, y] = value.split(':').map(Number);
            const longest = Math.max(dimensions.width, dimensions.height);
            const fit = isSketch
              ? Math.floor(longest / Math.max(x, y))
              : Math.ceil(Math.max(dimensions.width / x, dimensions.height / y));
            const unit = Math.max(Math.ceil(MIN_SKETCH_SIDE / Math.min(x, y)), fit);
            setWidth(String(unit * x));
            setHeight(String(unit * y));
          }}
        >
          <option value="">自定义</option>
          {SKETCH_RATIOS.map(([x, y]) => (
            <option key={`${x}:${y}`}>
              {x}:{y}
            </option>
          ))}
        </Select>
      </label>
      <label>
        宽度 (px)
        <TextInput
          type="number"
          min={MIN_SKETCH_SIDE}
          max={maxSide}
          value={width}
          disabled={disabled}
          onChange={setWidth}
        />
      </label>
      <label>
        高度 (px)
        <TextInput
          type="number"
          min={MIN_SKETCH_SIDE}
          max={maxSide}
          value={height}
          disabled={disabled}
          onChange={setHeight}
        />
      </label>
      <fieldset className="canvas-anchor">
        <legend>原图锚点</legend>
        <div>
          {[
            ['0,0', '左上'],
            ['0.5,0', '上'],
            ['1,0', '右上'],
            ['0,0.5', '左'],
            ['0.5,0.5', '居中'],
            ['1,0.5', '右'],
            ['0,1', '左下'],
            ['0.5,1', '下'],
            ['1,1', '右下'],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-label={label}
              aria-pressed={anchor === value}
              title={label}
              disabled={disabled}
              onClick={() => setAnchor(value)}
            >
              <span />
            </button>
          ))}
        </div>
      </fieldset>
      <Button
        small
        variant="secondary"
        type="submit"
        className="canvas-size-submit"
        disabled={disabled || !validSize || (pixelWidth === dimensions.width && pixelHeight === dimensions.height)}
      >
        应用尺寸
      </Button>
      {!validSize && (
        <span role="status">
          宽高需为 {MIN_SKETCH_SIDE}–{maxSide} px 的整数，且总像素不超过 3200 万
        </span>
      )}
    </form>
  );
}

export function PixelSizeControls({
  dimensions,
  label,
  maxSide,
  disabled,
  message,
  onApply,
}: {
  dimensions: CanvasDimensions;
  label: '图像' | '图层';
  maxSide: number;
  disabled: boolean;
  message?: string;
  onApply: (dimensions: CanvasDimensions) => void;
}) {
  const [size, setSize] = useState({ width: String(dimensions.width), height: String(dimensions.height) });
  const [linked, setLinked] = useState(true);
  const width = Number(size.width);
  const height = Number(size.height);
  const valid =
    [width, height].every((side) => Number.isInteger(side) && side >= 1 && side <= maxSide) &&
    width * height <= MAX_CANVAS_PIXELS;

  function edit(axis: 'width' | 'height', value: string) {
    const other = axis === 'width' ? 'height' : 'width';
    setSize((current) => {
      const next = { ...current, [axis]: value };
      if (linked && Number(value) > 0) {
        next[other] = String(Math.max(1, Math.round((Number(value) * dimensions[other]) / dimensions[axis])));
      }
      return next;
    });
  }

  return (
    <form
      className="canvas-size-form canvas-size-form--pixels"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !disabled && (width !== dimensions.width || height !== dimensions.height))
          onApply({ width, height });
      }}
    >
      {(['width', 'height'] as const).map((axis) => (
        <label key={axis}>
          {label}
          {axis === 'width' ? '宽度' : '高度'} (px)
          <TextInput
            type="number"
            min={1}
            max={maxSide}
            value={size[axis]}
            disabled={disabled}
            onChange={(value) => edit(axis, value)}
          />
        </label>
      ))}
      <label className="canvas-size-link">
        <Checkbox checked={linked} disabled={disabled} onChange={setLinked} />
        保持比例
      </label>
      <Button
        small
        variant="secondary"
        type="submit"
        className="canvas-size-submit"
        disabled={disabled || !valid || (width === dimensions.width && height === dimensions.height)}
      >
        应用{label}大小
      </Button>
      {message && <span className="canvas-size-message">{message}</span>}
      {!valid && <span role="status">宽高需为 1–{maxSide} px 的整数，总像素不超过 3200 万。</span>}
    </form>
  );
}
