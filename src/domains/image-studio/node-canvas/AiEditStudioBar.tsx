import { ArrowClockwise, ArrowCounterClockwise, Eraser, PaintBrush, Sparkle, Trash } from '@phosphor-icons/react';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { Button, RangeInput, SegmentedControl, TextInput } from '@/ui/FormPrimitives';
import { GlassHost } from '@/ui/GlassSurface';
import { computeOutpaintDimensions, exceedsCanvasLimits } from './canvasDocument';
import { type CanvasDimensions, MAX_BRUSH_SIZE, MIN_BRUSH_SIZE, type OutpaintExpand, type ToolMode } from './types';

const OUTPAINT_RATIO_PRESETS = ['自由', '16:9', '9:16', '4:3', '3:4', '1:1', '21:9'] as const;

interface AiEditStudioBarProps {
  mode: 'inpaint' | 'outpaint';
  inpaintTaskMode: 'inpaint' | 'erase';
  onChangeInpaintTaskMode: (mode: 'inpaint' | 'erase') => void;
  tool: ToolMode;
  onSelectMaskTool: (tool: 'brush' | 'eraser') => void;
  brushSize: number;
  onChangeBrushSize: (size: number) => void;
  prompt: string;
  onChangePrompt: (prompt: string) => void;
  hasMaskPixels: boolean;
  onClearMask: () => void;
  outpaintRatio: string;
  outpaintExpand: OutpaintExpand;
  imageDimensions: CanvasDimensions | null;
  onSelectOutpaintRatio: (ratio: string) => void;
  onChangeOutpaintExpand: (next: OutpaintExpand) => void;
  onResetOutpaintExpand: () => void;
  canRunAiEdit: boolean;
  isRunningAiEdit: boolean;
  disabled: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onStepHistory?: (direction: -1 | 1) => void;
  onRunAiEdit: () => void;
}

export function OutpaintInspectorPanel({
  outpaintRatio,
  outpaintExpand,
  imageDimensions,
  prompt,
  onChangePrompt,
  onSelectOutpaintRatio,
  onChangeOutpaintExpand,
  onResetOutpaintExpand,
  canRunAiEdit,
  isRunningAiEdit,
  disabled,
  onRunAiEdit,
}: Pick<
  AiEditStudioBarProps,
  | 'outpaintRatio'
  | 'outpaintExpand'
  | 'imageDimensions'
  | 'prompt'
  | 'onChangePrompt'
  | 'onSelectOutpaintRatio'
  | 'onChangeOutpaintExpand'
  | 'onResetOutpaintExpand'
  | 'canRunAiEdit'
  | 'isRunningAiEdit'
  | 'disabled'
  | 'onRunAiEdit'
>) {
  const outDims = imageDimensions
    ? computeOutpaintDimensions(imageDimensions.width, imageDimensions.height, outpaintExpand)
    : null;
  const totalExpand = outpaintExpand.top + outpaintExpand.right + outpaintExpand.bottom + outpaintExpand.left;
  const overLimit = outDims ? exceedsCanvasLimits(outDims.width, outDims.height) : false;
  const canExecute = canRunAiEdit && !disabled && !isRunningAiEdit && totalExpand > 0 && !overLimit;

  const updateEdge = (edge: keyof OutpaintExpand, raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const value = Number.isFinite(parsed) ? Math.max(0, Math.min(2048, parsed)) : 0;
    onChangeOutpaintExpand({ ...outpaintExpand, [edge]: value });
  };

  return (
    <aside className="canvas-inspector canvas-inspector--outpaint" aria-label="自由扩图面板">
      <GlassHost as="section" className="canvas-panel outpaint-panel">
        <div className="canvas-panel__heading">
          <h3>自由扩图</h3>
          {outDims && (
            <span className={`canvas-ai-bar__dims${overLimit ? ' is-error' : ''}`}>
              {outDims.width} × {outDims.height}
            </span>
          )}
        </div>
        <div className="outpaint-panel__scroll">
          <section className="color-grading-section">
            <div className="color-grading-section__title">目标画幅比例</div>
            <div className="outpaint-panel__ratios" role="group" aria-label="扩图画幅比例">
              {OUTPAINT_RATIO_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="color-grading-preset-chip"
                  aria-pressed={outpaintRatio === preset}
                  disabled={disabled}
                  onClick={() => onSelectOutpaintRatio(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
          </section>

          <section className="color-grading-section">
            <div className="color-grading-section__title">扩展边距（像素）</div>
            <div className="outpaint-panel__edges">
              {(
                [
                  ['top', '上'],
                  ['right', '右'],
                  ['bottom', '下'],
                  ['left', '左'],
                ] as const
              ).map(([edge, label]) => (
                <label key={edge} className="outpaint-panel__edge-field">
                  <span>向{label}</span>
                  <input
                    type="number"
                    min={0}
                    max={2048}
                    step={16}
                    value={outpaintExpand[edge]}
                    disabled={disabled}
                    aria-label={`向${label}扩展像素`}
                    onChange={(event) => updateEdge(edge, event.target.value)}
                  />
                </label>
              ))}
            </div>
            <p className="outpaint-panel__hint">也可直接在画布上拖动四条虚线边缘手柄微调扩图范围。</p>
          </section>

          <section className="color-grading-section">
            <div className="color-grading-section__title">扩图提示词（可选）</div>
            <textarea
              className="outpaint-panel__prompt"
              rows={4}
              value={prompt}
              disabled={disabled || isRunningAiEdit}
              aria-label="扩图提示词（可选）"
              placeholder="描述向外延展的画面内容；留空将自动延续原图风格与构图..."
              onChange={(event) => onChangePrompt(event.target.value)}
            />
          </section>
        </div>
        <div className="color-grading-panel__footer">
          <Button
            small
            disabled={!canExecute}
            title={
              !canRunAiEdit
                ? '此处无法新建 AI 节点'
                : overLimit
                  ? '扩图尺寸超出限制，请缩小扩展范围。'
                  : totalExpand === 0
                    ? '请选择比例或填写边距。'
                    : '新建节点并运行 AI 扩图'
            }
            onClick={onRunAiEdit}
          >
            <Sparkle size={14} weight="fill" />
            {isRunningAiEdit ? '正在运行…' : '运行 AI 扩图'}
          </Button>
          <Button small variant="secondary" disabled={disabled || totalExpand === 0} onClick={onResetOutpaintExpand}>
            重置边距
          </Button>
        </div>
      </GlassHost>
    </aside>
  );
}

export function AiEditStudioBar({
  mode,
  inpaintTaskMode,
  onChangeInpaintTaskMode,
  tool,
  onSelectMaskTool,
  brushSize,
  onChangeBrushSize,
  prompt,
  onChangePrompt,
  hasMaskPixels,
  onClearMask,
  outpaintRatio,
  outpaintExpand,
  imageDimensions,
  onSelectOutpaintRatio,
  onChangeOutpaintExpand,
  onResetOutpaintExpand,
  canRunAiEdit,
  isRunningAiEdit,
  disabled,
  canUndo = false,
  canRedo = false,
  onStepHistory,
  onRunAiEdit,
}: AiEditStudioBarProps) {
  if (mode === 'inpaint') {
    const canExecute = canRunAiEdit && !disabled && !isRunningAiEdit && hasMaskPixels;
    return (
      <div className="studio-floating-inpaint-bar" role="region" aria-label="局部重绘控制栏">
        <div className="studio-floating-inpaint-bar__controls">
          <SegmentedControl
            label="重绘模式"
            value={inpaintTaskMode}
            onChange={onChangeInpaintTaskMode}
            options={[
              { value: 'inpaint', label: '局部重绘' },
              { value: 'erase', label: '智能消除' },
            ]}
          />

          <span className="studio-floating-inpaint-bar__sep" aria-hidden="true" />

          <div className="studio-floating-inpaint-bar__group" role="group" aria-label="蒙版工具">
            <button
              type="button"
              className="studio-hud-btn"
              aria-pressed={tool === 'brush'}
              disabled={disabled}
              onClick={() => onSelectMaskTool('brush')}
              title="涂抹蒙版"
            >
              <PaintBrush size={14} />
              <span>涂抹</span>
            </button>
            <button
              type="button"
              className="studio-hud-btn"
              aria-pressed={tool === 'eraser'}
              disabled={disabled}
              onClick={() => onSelectMaskTool('eraser')}
              title="擦除蒙版"
            >
              <Eraser size={14} />
              <span>擦除</span>
            </button>
            {onStepHistory && (
              <>
                <button
                  type="button"
                  className="studio-hud-btn studio-hud-btn--icon"
                  disabled={disabled || !canUndo}
                  onClick={() => onStepHistory(-1)}
                  aria-label="撤销"
                  title={`撤销（${formatPrimaryShortcut('Z')}）`}
                >
                  <ArrowCounterClockwise size={14} />
                </button>
                <button
                  type="button"
                  className="studio-hud-btn studio-hud-btn--icon"
                  disabled={disabled || !canRedo}
                  onClick={() => onStepHistory(1)}
                  aria-label="重做"
                  title={`重做（${formatPrimaryShortcut('Z', true)}）`}
                >
                  <ArrowClockwise size={14} />
                </button>
              </>
            )}
          </div>

          <span className="studio-floating-inpaint-bar__sep" aria-hidden="true" />

          <label className="studio-floating-inpaint-bar__slider">
            <span>笔刷 {brushSize}px</span>
            <RangeInput
              min={MIN_BRUSH_SIZE}
              max={MAX_BRUSH_SIZE}
              value={brushSize}
              disabled={disabled}
              aria-label="蒙版画笔大小"
              onChange={onChangeBrushSize}
            />
          </label>

          <button
            type="button"
            className="studio-hud-btn"
            disabled={disabled || !hasMaskPixels}
            title="清空蒙版"
            onClick={onClearMask}
          >
            <Trash size={14} />
            <span>清空</span>
          </button>
        </div>

        <div className="studio-floating-inpaint-bar__action-row">
          <div className="studio-floating-inpaint-bar__prompt">
            <TextInput
              value={prompt}
              onChange={onChangePrompt}
              disabled={disabled || isRunningAiEdit}
              aria-label={inpaintTaskMode === 'erase' ? '消除提示词（可选）' : '重绘提示词'}
              placeholder={
                inpaintTaskMode === 'erase'
                  ? '可选：补充消除说明（留空将自动无痕消除并补全背景）'
                  : '描述蒙版区域要重绘的内容，例如：替换为一束白色百合花...'
              }
            />
          </div>
          <Button
            small
            disabled={!canExecute}
            title={
              !canRunAiEdit
                ? '此处无法新建 AI 节点'
                : !hasMaskPixels
                  ? '请涂抹要编辑的区域。'
                  : '新建节点并运行 AI 编辑'
            }
            onClick={onRunAiEdit}
          >
            <Sparkle size={14} weight="fill" />
            {isRunningAiEdit ? '正在运行…' : '运行 AI 编辑'}
          </Button>
        </div>
      </div>
    );
  }

  const outDims = imageDimensions
    ? computeOutpaintDimensions(imageDimensions.width, imageDimensions.height, outpaintExpand)
    : null;
  const totalExpand = outpaintExpand.top + outpaintExpand.right + outpaintExpand.bottom + outpaintExpand.left;
  const overLimit = outDims ? exceedsCanvasLimits(outDims.width, outDims.height) : false;
  const canExecute = canRunAiEdit && !disabled && !isRunningAiEdit && totalExpand > 0 && !overLimit;

  const updateEdge = (edge: keyof OutpaintExpand, raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const value = Number.isFinite(parsed) ? Math.max(0, Math.min(2048, parsed)) : 0;
    onChangeOutpaintExpand({ ...outpaintExpand, [edge]: value });
  };

  return (
    <div className="canvas-options canvas-ai-bar canvas-ai-bar--outpaint" role="region" aria-label="自由扩图控制栏">
      <div className="canvas-ai-bar__ratios" role="group" aria-label="扩图画幅比例">
        {OUTPAINT_RATIO_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className={outpaintRatio === preset ? 'canvas-options__apply' : ''}
            disabled={disabled}
            onClick={() => onSelectOutpaintRatio(preset)}
          >
            {preset}
          </button>
        ))}
      </div>
      <div className="canvas-ai-bar__edges">
        {(
          [
            ['top', '上'],
            ['right', '右'],
            ['bottom', '下'],
            ['left', '左'],
          ] as const
        ).map(([edge, label]) => (
          <label key={edge} className="canvas-ai-bar__edge-input">
            <span>{label}</span>
            <input
              type="number"
              min={0}
              max={2048}
              step={16}
              value={outpaintExpand[edge]}
              disabled={disabled}
              aria-label={`向${label}扩展像素`}
              onChange={(event) => updateEdge(edge, event.target.value)}
            />
          </label>
        ))}
      </div>
      {outDims && (
        <span className={`canvas-ai-bar__dims${overLimit ? ' is-error' : ''}`}>
          {outDims.width} × {outDims.height} px
        </span>
      )}
      <div className="canvas-ai-bar__prompt">
        <TextInput
          value={prompt}
          onChange={onChangePrompt}
          disabled={disabled || isRunningAiEdit}
          aria-label="扩图提示词（可选）"
          placeholder="可选：描述向外延展的画面内容（留空将自然延展场景）"
        />
      </div>
      <button type="button" disabled={disabled || totalExpand === 0} onClick={onResetOutpaintExpand}>
        重置边距
      </button>
      <Button
        small
        disabled={!canExecute}
        title={
          !canRunAiEdit
            ? '此处无法新建 AI 节点'
            : overLimit
              ? '扩图尺寸超出限制，请缩小扩展范围。'
              : totalExpand === 0
                ? '请选择比例或填写边距。'
                : '新建节点并运行 AI 扩图'
        }
        onClick={onRunAiEdit}
      >
        <Sparkle size={14} weight="fill" />
        {isRunningAiEdit ? '正在运行…' : '运行 AI 扩图'}
      </Button>
    </div>
  );
}
