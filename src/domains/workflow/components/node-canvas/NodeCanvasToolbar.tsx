import {
  ArrowClockwise,
  ArrowCounterClockwise,
  BoundingBox,
  CircleDashed,
  Eraser,
  Gradient,
  Hand,
  Lasso,
  Magnet,
  NotePencil,
  PaintBucket,
  ScribbleLoop,
  Selection,
  Shapes,
} from '@phosphor-icons/react';
import { GlassHost } from '@/ui/GlassSurface';
import { MenuItem } from '@/ui/MenuPrimitives';
import type { Marquee } from '../nodeCanvasSelection';
import type { CanvasLayer, ToolMode, ViewMode } from './types';

interface NodeCanvasToolbarProps {
  tool: ToolMode;
  marqueeShape: Exclude<Marquee['shape'], 'mask'>;
  viewMode: ViewMode;
  smartSnap: boolean;
  hasTransform: boolean;
  isBusy: boolean;
  hasSnapshot: boolean;
  activeLayer?: CanvasLayer;
  canUndo: boolean;
  canRedo: boolean;
  onSelectTool: (next: ToolMode, shape?: Exclude<Marquee['shape'], 'mask'>) => void;
  onTogglePanMode: () => void;
  onToggleSmartSnap: () => void;
  onBeginTransform: () => void;
  onStepHistory: (direction: number) => void;
}

export function NodeCanvasToolbar({
  tool,
  marqueeShape,
  viewMode,
  smartSnap,
  hasTransform,
  isBusy,
  hasSnapshot,
  activeLayer,
  canUndo,
  canRedo,
  onSelectTool,
  onTogglePanMode,
  onToggleSmartSnap,
  onBeginTransform,
  onStepHistory,
}: NodeCanvasToolbarProps) {
  return (
    <GlassHost as="nav" className="canvas-tools" aria-label="画板工具">
      <h3 className="canvas-tools__title">工具</h3>
      <div className="canvas-tools__list">
        {(
          [
            ['画笔', 'B', NotePencil, tool === 'brush', () => onSelectTool('brush')],
            ['形状', '', Shapes, tool === 'shape', () => onSelectTool('shape')],
            ['手绘识形', '', ScribbleLoop, tool === 'recognize', () => onSelectTool('recognize')],
            ['橡皮', 'E', Eraser, tool === 'eraser', () => onSelectTool('eraser')],
            ['纯色填充', 'Shift + G', PaintBucket, tool === 'fill', () => onSelectTool('fill')],
            ['渐变填充', 'G', Gradient, tool === 'gradient', () => onSelectTool('gradient')],
            [
              '矩形选区',
              'M',
              Selection,
              tool === 'selection' && marqueeShape === 'rectangle',
              () => onSelectTool('selection', 'rectangle'),
            ],
            [
              '椭圆选区',
              'Shift + M',
              CircleDashed,
              tool === 'selection' && marqueeShape === 'ellipse',
              () => onSelectTool('selection', 'ellipse'),
            ],
            [
              '套索选区',
              'L',
              Lasso,
              tool === 'selection' && marqueeShape === 'lasso',
              () => onSelectTool('selection', 'lasso'),
            ],
            ['平移', 'H / 空格', Hand, viewMode === 'pan', onTogglePanMode],
            ['智能对齐', '', Magnet, smartSnap, onToggleSmartSnap],
            ['自由变换', 'Ctrl / ⌘ T', BoundingBox, hasTransform, onBeginTransform],
          ] as const
        ).map(([label, shortcut, Icon, pressed, action]) => (
          <MenuItem
            key={label}
            className="canvas-icon"
            title={shortcut ? `${label} (${shortcut})` : label}
            aria-label={label}
            aria-pressed={
              pressed &&
              (label === '平移' ||
                label === '自由变换' ||
                label === '智能对齐' ||
                (!hasTransform && viewMode === 'draw'))
            }
            disabled={isBusy || !hasSnapshot || (label === '自由变换' && (!activeLayer?.visible || activeLayer.locked))}
            onClick={action}
          >
            <span className="canvas-tool-glyph">
              <Icon size={16} />
            </span>
            <span className="canvas-tool-label">{label}</span>
          </MenuItem>
        ))}
      </div>
      <div className="canvas-tool-history">
        <button
          type="button"
          className="canvas-icon"
          title="撤销 (Ctrl / ⌘ Z)"
          aria-label="撤销"
          disabled={isBusy || !canUndo}
          onClick={() => onStepHistory(-1)}
        >
          <ArrowCounterClockwise size={18} />
        </button>
        <button
          type="button"
          className="canvas-icon"
          title="重做 (Ctrl / ⌘ Shift Z)"
          aria-label="重做"
          disabled={isBusy || !canRedo}
          onClick={() => onStepHistory(1)}
        >
          <ArrowClockwise size={18} />
        </button>
      </div>
    </GlassHost>
  );
}
