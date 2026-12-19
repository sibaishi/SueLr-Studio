import {
  ArrowClockwise,
  ArrowCounterClockwise,
  BoundingBox,
  CircleDashed,
  Eraser,
  Eyedropper,
  Gradient,
  Hand,
  Lasso,
  Magnet,
  NotePencil,
  PaintBucket,
  ScribbleLoop,
  Selection,
  Shapes,
  TextT,
} from '@phosphor-icons/react';
import type { ComponentType } from 'react';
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

type ToolItemDef = {
  label: string;
  shortcut: string;
  Icon: ComponentType<{ size?: number }>;
  pressed: boolean;
  disabled?: boolean;
  action: () => void;
};

type ToolGroupDef = {
  title: string;
  items: ToolItemDef[];
};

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
  const isDrawToolActive = !hasTransform && viewMode === 'draw';

  const toolGroups: ToolGroupDef[] = [
    {
      title: '绘图',
      items: [
        {
          label: '画笔',
          shortcut: 'B',
          Icon: NotePencil,
          pressed: isDrawToolActive && tool === 'brush',
          action: () => onSelectTool('brush'),
        },
        {
          label: '橡皮',
          shortcut: 'E',
          Icon: Eraser,
          pressed: isDrawToolActive && tool === 'eraser',
          action: () => onSelectTool('eraser'),
        },
        {
          label: '吸色',
          shortcut: 'I',
          Icon: Eyedropper,
          pressed: isDrawToolActive && tool === 'eyedropper',
          action: () => onSelectTool('eyedropper'),
        },
        {
          label: '文字',
          shortcut: 'T',
          Icon: TextT,
          pressed: isDrawToolActive && tool === 'text',
          action: () => onSelectTool('text'),
        },
        {
          label: '形状',
          shortcut: '',
          Icon: Shapes,
          pressed: isDrawToolActive && tool === 'shape',
          action: () => onSelectTool('shape'),
        },
        {
          label: '手绘识形',
          shortcut: '',
          Icon: ScribbleLoop,
          pressed: isDrawToolActive && tool === 'recognize',
          action: () => onSelectTool('recognize'),
        },
        {
          label: '纯色填充',
          shortcut: 'Shift + G',
          Icon: PaintBucket,
          pressed: isDrawToolActive && tool === 'fill',
          action: () => onSelectTool('fill'),
        },
        {
          label: '渐变填充',
          shortcut: 'G',
          Icon: Gradient,
          pressed: isDrawToolActive && tool === 'gradient',
          action: () => onSelectTool('gradient'),
        },
      ],
    },
    {
      title: '选区与视图',
      items: [
        {
          label: '矩形选区',
          shortcut: 'M',
          Icon: Selection,
          pressed: isDrawToolActive && tool === 'selection' && marqueeShape === 'rectangle',
          action: () => onSelectTool('selection', 'rectangle'),
        },
        {
          label: '椭圆选区',
          shortcut: 'Shift + M',
          Icon: CircleDashed,
          pressed: isDrawToolActive && tool === 'selection' && marqueeShape === 'ellipse',
          action: () => onSelectTool('selection', 'ellipse'),
        },
        {
          label: '套索选区',
          shortcut: 'L',
          Icon: Lasso,
          pressed: isDrawToolActive && tool === 'selection' && marqueeShape === 'lasso',
          action: () => onSelectTool('selection', 'lasso'),
        },
        {
          label: '平移',
          shortcut: 'H / 空格',
          Icon: Hand,
          pressed: viewMode === 'pan',
          action: onTogglePanMode,
        },
      ],
    },
    {
      title: '变换',
      items: [
        {
          label: '自由变换',
          shortcut: 'Ctrl / ⌘ T',
          Icon: BoundingBox,
          pressed: hasTransform,
          disabled: !activeLayer?.visible || activeLayer.locked,
          action: onBeginTransform,
        },
      ],
    },
  ];

  return (
    <GlassHost as="nav" className="canvas-tools" aria-label="画板工具">
      <h3 className="canvas-tools__title">工具</h3>
      <div className="canvas-tools__list">
        {toolGroups.map((group) => (
          <div key={group.title} className="canvas-tools__group" role="group" aria-label={group.title}>
            <span className="canvas-tools__group-label">{group.title}</span>
            <div className="canvas-tools__group-items">
              {group.items.map(({ label, shortcut, Icon, pressed, disabled, action }) => (
                <MenuItem
                  key={label}
                  className="canvas-icon"
                  title={shortcut ? `${label} (${shortcut})` : label}
                  aria-label={label}
                  aria-pressed={pressed}
                  disabled={isBusy || !hasSnapshot || Boolean(disabled)}
                  onClick={action}
                >
                  <span className="canvas-tool-glyph">
                    <Icon size={16} />
                  </span>
                  <span className="canvas-tool-label">{label}</span>
                </MenuItem>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="canvas-tools__toggles" role="group" aria-label="辅助开关">
        <span className="canvas-tools__group-label">辅助开关</span>
        <button
          type="button"
          className="canvas-toggle-pill"
          title={`智能对齐（当前：${smartSnap ? '已开启' : '已关闭'}）`}
          aria-label="智能对齐"
          aria-pressed={smartSnap}
          disabled={isBusy || !hasSnapshot}
          onClick={onToggleSmartSnap}
        >
          <span className="canvas-toggle-pill__icon">
            <Magnet size={15} />
          </span>
          <span className="canvas-tool-label">智能对齐</span>
          <span className="canvas-toggle-pill__track" aria-hidden="true">
            <span className="canvas-toggle-pill__thumb" />
          </span>
        </button>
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
