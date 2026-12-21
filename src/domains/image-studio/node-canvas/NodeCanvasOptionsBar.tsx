import { Check, Copy, Scissors, SelectionInverse } from '@phosphor-icons/react';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { Checkbox, ColorInput, RangeInput, Select } from '@/ui/FormPrimitives';
import type { Marquee, SelectionMode } from '../nodeCanvasSelection';
import { SHAPE_LABELS, type ShapeDraft, type ShapeKind } from '../nodeCanvasShapes';
import type { CanvasTransform } from '../nodeCanvasTransform';
import { CommitNumber } from './CommitNumber';
import {
  type CanvasLayer,
  MAX_BRUSH_SIZE,
  MAX_IMAGE_SIDE,
  MIN_BRUSH_OPACITY,
  MIN_BRUSH_SIZE,
  STUDIO_COLOR_SWATCHES,
  type ToolMode,
  type TransformSession,
  type ViewMode,
} from './types';

function ColorSwatchRow({
  value,
  disabled,
  onSelect,
}: {
  value: string;
  disabled: boolean;
  onSelect: (hex: string) => void;
}) {
  const normalized = value.toLowerCase();
  return (
    <div className="canvas-color-swatches" role="group" aria-label="快捷色板">
      {STUDIO_COLOR_SWATCHES.map((swatch) => {
        const isActive = normalized === swatch;
        return (
          <button
            key={swatch}
            type="button"
            className={`canvas-color-swatch${isActive ? ' is-active' : ''}`}
            style={{ backgroundColor: swatch }}
            title={`颜色 ${swatch}`}
            aria-label={`选择颜色 ${swatch}`}
            aria-pressed={isActive}
            disabled={disabled}
            onClick={() => onSelect(swatch)}
          />
        );
      })}
    </div>
  );
}

interface NodeCanvasOptionsBarProps {
  tool: ToolMode;
  viewMode: ViewMode;
  isShapeTool: boolean;
  isBrushTool: boolean;
  isDrawing: boolean;
  isBusy: boolean;
  activeLayer?: CanvasLayer;
  shapeKind: ShapeKind;
  onChangeShapeKind: (kind: ShapeKind) => void;
  shapeDraft: ShapeDraft | null;
  onChangeShapeDraft: (draft: ShapeDraft | null) => void;
  shapeStroke: number;
  onChangeShapeStroke: (stroke: number) => void;
  shapeFill: boolean;
  onChangeShapeFill: (fill: boolean) => void;
  shapeFillColor: string;
  onChangeShapeFillColor: (color: string) => void;
  onEditFrame: (frame: CanvasTransform) => void;
  onEndShape: (apply: boolean) => void;
  transform: TransformSession | null;
  onEditTransform: (frame: CanvasTransform) => void;
  onEndTransform: (apply: boolean) => void;
  brushSize: number;
  onChangeBrushSize: (size: number) => void;
  brushOpacity: number;
  onChangeBrushOpacity: (opacity: number) => void;
  stabilization: number;
  onChangeStabilization: (value: number) => void;
  paintColor: string;
  onChangePaintColor: (color: string) => void;
  eyedropperHoverColor: string | null;
  gradientEndColor: string;
  onChangeGradientEndColor: (color: string) => void;
  onFillLayer: () => void;
  selection: Marquee | null;
  selectionOverlapsCanvas: boolean;
  selectionMode: SelectionMode;
  onChangeSelectionMode: (mode: SelectionMode) => void;
  marqueeShape: Exclude<Marquee['shape'], 'mask'>;
  feather: number;
  onChangeFeather: (feather: number) => void;
  magicWandTolerance: number;
  onChangeMagicWandTolerance: (tolerance: number) => void;
  magicWandContiguous: boolean;
  onChangeMagicWandContiguous: (contiguous: boolean) => void;
  onInvertSelection: () => void;
  onKeepSelectionOnly: () => void;
  onDuplicateLayer: () => void;
  onClearLayer: () => void;
  onCropToSelection: () => void;
  onClearSelection: () => void;
}

export function NodeCanvasOptionsBar({
  tool,
  viewMode,
  isShapeTool,
  isBrushTool,
  isDrawing,
  isBusy,
  activeLayer,
  shapeKind,
  onChangeShapeKind,
  shapeDraft,
  onChangeShapeDraft,
  shapeStroke,
  onChangeShapeStroke,
  shapeFill,
  onChangeShapeFill,
  shapeFillColor,
  onChangeShapeFillColor,
  onEditFrame,
  onEndShape,
  transform,
  onEditTransform,
  onEndTransform,
  brushSize,
  onChangeBrushSize,
  brushOpacity,
  onChangeBrushOpacity,
  stabilization,
  onChangeStabilization,
  paintColor,
  onChangePaintColor,
  eyedropperHoverColor,
  gradientEndColor,
  onChangeGradientEndColor,
  onFillLayer,
  selection,
  selectionOverlapsCanvas,
  selectionMode,
  onChangeSelectionMode,
  marqueeShape,
  feather,
  onChangeFeather,
  magicWandTolerance,
  onChangeMagicWandTolerance,
  magicWandContiguous,
  onChangeMagicWandContiguous,
  onInvertSelection,
  onKeepSelectionOnly,
  onDuplicateLayer,
  onClearLayer,
  onCropToSelection,
  onClearSelection,
}: NodeCanvasOptionsBarProps) {
  return (
    <div className="canvas-options" role="group" aria-label="工具选项">
      {isShapeTool ? (
        <>
          {(tool === 'shape' || (shapeDraft && !isDrawing)) && (
            <label>
              形状
              <Select
                value={shapeDraft?.kind ?? shapeKind}
                disabled={isDrawing}
                onChange={(value) => {
                  const kind = value as ShapeKind;
                  onChangeShapeKind(kind);
                  if (shapeDraft) onChangeShapeDraft({ ...shapeDraft, kind });
                }}
              >
                {shapeDraft?.kind === 'freehand' && <option value="freehand">未识别 · 手绘轨迹</option>}
                {Object.entries(SHAPE_LABELS).map(([kind, name]) => (
                  <option key={kind} value={kind}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label>
            描边颜色 <ColorInput compact disabled={isDrawing} value={paintColor} onChange={onChangePaintColor} />
          </label>
          <ColorSwatchRow value={paintColor} disabled={isDrawing} onSelect={onChangePaintColor} />
          <label>
            描边宽度{' '}
            <CommitNumber value={shapeStroke} min={1} max={256} disabled={isDrawing} onCommit={onChangeShapeStroke} />
          </label>
          {shapeDraft && !isDrawing && !['line', 'arrow', 'freehand'].includes(shapeDraft.kind) && (
            <>
              <label>
                <Checkbox checked={shapeFill} onChange={onChangeShapeFill} /> 填充
              </label>
              {shapeFill && (
                <label>
                  填充颜色 <ColorInput compact value={shapeFillColor} onChange={onChangeShapeFillColor} />
                </label>
              )}
            </>
          )}
          {shapeDraft && !isDrawing && (
            <>
              {(
                [
                  ['x', 'X'],
                  ['y', 'Y'],
                  ['width', '宽'],
                  ['height', '高'],
                  ['angle', '角度'],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <CommitNumber
                    value={Math.round(
                      key === 'angle' ? (shapeDraft.frame.angle * 180) / Math.PI : shapeDraft.frame[key],
                    )}
                    min={key === 'width' || key === 'height' ? 1 : key === 'angle' ? -360 : -MAX_IMAGE_SIDE}
                    max={key === 'angle' ? 360 : MAX_IMAGE_SIDE}
                    disabled={isDrawing}
                    onCommit={(value) =>
                      onEditFrame({ ...shapeDraft.frame, [key]: key === 'angle' ? (value * Math.PI) / 180 : value })
                    }
                  />
                </label>
              ))}
              {shapeDraft.kind === 'rounded' && (
                <label>
                  圆角{' '}
                  <CommitNumber
                    value={shapeDraft.corner}
                    min={0}
                    max={MAX_IMAGE_SIDE}
                    onCommit={(corner) => onChangeShapeDraft({ ...shapeDraft, corner })}
                  />
                </label>
              )}
              {shapeDraft.kind === 'polygon' && (
                <label>
                  边数{' '}
                  <CommitNumber
                    value={shapeDraft.sides}
                    min={3}
                    max={12}
                    onCommit={(sides) => onChangeShapeDraft({ ...shapeDraft, sides })}
                  />
                </label>
              )}
              <button type="button" onClick={() => onEndShape(false)}>
                取消形状
              </button>
              <button
                type="button"
                className="canvas-options__apply"
                disabled={isDrawing}
                onClick={() => onEndShape(true)}
              >
                {shapeDraft.kind === 'freehand' ? '保留手绘' : '应用形状'}
              </button>
            </>
          )}
          {(!shapeDraft || isDrawing) && (
            <span>{tool === 'recognize' ? '徒手勾勒，松开识别' : '拖动绘制形状，Shift 约束比例或方向'}</span>
          )}
        </>
      ) : transform ? (
        <>
          <strong>自由变换</strong>
          {(
            [
              ['x', 'X', -MAX_IMAGE_SIDE, MAX_IMAGE_SIDE],
              ['y', 'Y', -MAX_IMAGE_SIDE, MAX_IMAGE_SIDE],
              ['width', '宽', 1, MAX_IMAGE_SIDE],
              ['height', '高', 1, MAX_IMAGE_SIDE],
              ['angle', '角度', -360, 360],
            ] as const
          ).map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              <CommitNumber
                value={Math.round(
                  key === 'angle' ? ((transform.frame.angle * 180) / Math.PI) % 360 : transform.frame[key],
                )}
                min={min}
                max={max}
                onCommit={(value) =>
                  onEditTransform({ ...transform.frame, [key]: key === 'angle' ? (value * Math.PI) / 180 : value })
                }
              />
            </label>
          ))}
          <button type="button" onClick={() => onEndTransform(false)}>
            取消变换
          </button>
          <button type="button" className="canvas-options__apply" onClick={() => onEndTransform(true)}>
            <Check size={15} /> 应用变换
          </button>
        </>
      ) : (
        <>
          {tool !== 'selection' && tool !== 'magic-wand' && viewMode === 'draw' && (
            <>
              {isBrushTool && (
                <>
                  <label className="node-canvas-editor-modal__slider">
                    <span>笔刷 {brushSize}px</span>
                    <RangeInput
                      aria-label="笔刷大小"
                      min={MIN_BRUSH_SIZE}
                      max={MAX_BRUSH_SIZE}
                      step={1}
                      disabled={isBusy}
                      value={brushSize}
                      onChange={onChangeBrushSize}
                    />
                  </label>

                  <label className="node-canvas-editor-modal__slider">
                    <span>不透明度 {brushOpacity}%</span>
                    <RangeInput
                      aria-label="笔刷不透明度"
                      min={MIN_BRUSH_OPACITY}
                      max={100}
                      step={1}
                      disabled={isBusy}
                      value={brushOpacity}
                      onChange={onChangeBrushOpacity}
                    />
                  </label>

                  <label className="node-canvas-editor-modal__slider">
                    <span>防抖 {stabilization}</span>
                    <RangeInput
                      aria-label="防抖"
                      min={0}
                      max={100}
                      value={stabilization}
                      disabled={isBusy}
                      onChange={onChangeStabilization}
                    />
                  </label>
                </>
              )}

              {tool === 'text' && (
                <>
                  <label className="node-canvas-editor-modal__slider">
                    <span>字号 {Math.max(12, brushSize)}px</span>
                    <RangeInput
                      aria-label="文字大小"
                      min={12}
                      max={MAX_BRUSH_SIZE}
                      step={1}
                      disabled={isBusy}
                      value={Math.max(12, brushSize)}
                      onChange={onChangeBrushSize}
                    />
                  </label>
                  <label className="node-canvas-editor-modal__slider">
                    <span>不透明度 {brushOpacity}%</span>
                    <RangeInput
                      aria-label="文字不透明度"
                      min={MIN_BRUSH_OPACITY}
                      max={100}
                      step={1}
                      disabled={isBusy}
                      value={brushOpacity}
                      onChange={onChangeBrushOpacity}
                    />
                  </label>
                </>
              )}

              <label className="node-canvas-editor-modal__color-picker">
                <span>{tool === 'gradient' ? '起始颜色' : '颜色'}</span>
                <ColorInput disabled={isBusy} value={paintColor} onChange={onChangePaintColor} />
              </label>
              <ColorSwatchRow value={paintColor} disabled={isBusy} onSelect={onChangePaintColor} />

              {tool === 'gradient' && (
                <label className="node-canvas-editor-modal__color-picker">
                  <span>结束颜色</span>
                  <ColorInput disabled={isBusy} value={gradientEndColor} onChange={onChangeGradientEndColor} />
                </label>
              )}
              {tool === 'fill' && (
                <button
                  type="button"
                  disabled={isBusy || !activeLayer?.visible || activeLayer.locked}
                  onClick={onFillLayer}
                >
                  {selection ? '填充选区' : '填充画布'}
                </button>
              )}
              {tool === 'gradient' && <span>拖拽设定渐变方向和长度</span>}
              {tool === 'text' && <span>点击画布放置文字 · Enter 盖章 · Esc 取消</span>}
              {tool === 'eyedropper' && (
                <span className="canvas-eyedropper-readout">
                  {eyedropperHoverColor ? (
                    <>
                      <span
                        className="canvas-eyedropper-readout__chip"
                        style={{ backgroundColor: eyedropperHoverColor }}
                        aria-hidden="true"
                      />
                      {eyedropperHoverColor.toUpperCase()} · 点击吸取
                    </>
                  ) : (
                    '点击画布吸取颜色（完成后返回上一工具）'
                  )}
                </span>
              )}
            </>
          )}
          {viewMode === 'pan' && <span>拖动画布以平移视图</span>}
          {(tool === 'selection' || tool === 'magic-wand') && viewMode === 'draw' && (
            <>
              <label>
                选区模式
                <Select
                  value={selectionMode}
                  disabled={isBusy}
                  onChange={(value) => onChangeSelectionMode(value as SelectionMode)}
                >
                  <option value="replace">新建</option>
                  <option value="add">添加</option>
                  <option value="subtract">减去</option>
                  <option value="intersect">相交</option>
                </Select>
              </label>
              {tool === 'magic-wand' && (
                <>
                  <label className="node-canvas-editor-modal__slider">
                    <span>容差 {magicWandTolerance}</span>
                    <RangeInput
                      aria-label="魔棒容差"
                      min={0}
                      max={100}
                      step={1}
                      disabled={isBusy}
                      value={magicWandTolerance}
                      onChange={onChangeMagicWandTolerance}
                    />
                  </label>
                  <label>
                    <Checkbox checked={magicWandContiguous} disabled={isBusy} onChange={onChangeMagicWandContiguous} />{' '}
                    连续区域
                  </label>
                </>
              )}
              <label>
                羽化 (px)
                <CommitNumber value={feather} min={0} max={256} disabled={isBusy} onCommit={onChangeFeather} />
              </label>
            </>
          )}
          {tool === 'selection' && !selection && viewMode === 'draw' && (
            <span>
              {marqueeShape === 'lasso'
                ? '按住鼠标勾勒轮廓，松开闭合'
                : `拖出选区 · Shift 等比 · ${formatPrimaryShortcut('A')} 全选`}
            </span>
          )}
          {tool === 'magic-wand' && !selection && viewMode === 'draw' && <span>点击画面选区</span>}
          {selection && (
            <>
              <span className="canvas-selection-info">
                {selection.shape === 'mask'
                  ? '选区'
                  : selection.shape === 'lasso'
                    ? '套索'
                    : selection.shape === 'ellipse'
                      ? '椭圆'
                      : '矩形'}{' '}
                · {selection.width} × {selection.height} px
              </span>
              <button type="button" disabled={isBusy} title="反转当前选区" onClick={onInvertSelection}>
                <SelectionInverse size={14} /> 反选
              </button>
              <button
                type="button"
                disabled={isBusy || !activeLayer?.visible || activeLayer.locked}
                title={
                  activeLayer?.locked ? '当前图层已锁定，请先解锁后再抠出' : '一键抠出：保留选区内像素并删除选区外像素'
                }
                onClick={onKeepSelectionOnly}
              >
                <Scissors size={14} /> 一键抠出
              </button>
              <button type="button" disabled={isBusy} onClick={onDuplicateLayer}>
                <Copy size={14} /> 复制选区
              </button>
              <button
                type="button"
                disabled={isBusy || !activeLayer?.visible || activeLayer.locked}
                onClick={onClearLayer}
              >
                清除像素
              </button>
              <button type="button" disabled={isBusy || !selectionOverlapsCanvas} onClick={onCropToSelection}>
                裁切画布
              </button>
              <button type="button" disabled={isBusy} onClick={onClearSelection}>
                取消选区
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
