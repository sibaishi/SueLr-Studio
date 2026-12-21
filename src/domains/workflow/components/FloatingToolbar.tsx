import { Command, Gear, GridNine, Monitor, Moon, Plus, Sun } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { THEME_LABELS } from '@/app/theme/constants';
import { ArcIcon } from '@/domains/agent/ArcIcon';
import type {
  CanvasArrangePreferences,
  CanvasArrangeScope,
  CanvasLayoutMode,
  NodeAlignAction,
} from '@/domains/workflow/lib/canvasLayout';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import type { ThemeMode } from '@/shared/types';
import { IconButton as FloatingToolbarButton } from '@/ui/CanvasPrimitives';
import { GlassBackdrop, GlassSurface } from '@/ui/GlassSurface';
import ArrangeLayoutPopover from './ArrangeLayoutPopover';
import { ArrangeNodesIcon, ResultsSidebarIcon } from './CanvasToolIcons';

const THEME_ICONS = { dark: Moon, light: Sun, system: Monitor };

interface FloatingToolbarProps {
  onAddNode: () => void;
  onOpenSettings?: () => void;
  onToggleTheme?: () => void;
  themeMode: ThemeMode;
  onToggleRightPanel?: () => void;
  rightPanelCollapsed?: boolean;
  onToggleAgent: () => void;
  agentOpen: boolean;
  onToggleSnapToGrid?: () => void;
  snapToGridEnabled?: boolean;
  selectedNodeCount?: number;
  hasNodes?: boolean;
  arrangePreferences?: CanvasArrangePreferences;
  onAutoArrange?: (mode?: CanvasLayoutMode, scope?: CanvasArrangeScope) => void;
  onAlignNodes?: (action: NodeAlignAction) => void;
  onToggleFitViewAfterArrange?: (enabled: boolean) => void;
}

export default function FloatingToolbar({
  onAddNode,
  onOpenSettings,
  onToggleTheme,
  themeMode,
  onToggleRightPanel,
  rightPanelCollapsed,
  onToggleAgent,
  agentOpen,
  onToggleSnapToGrid,
  snapToGridEnabled,
  selectedNodeCount = 0,
  hasNodes = false,
  arrangePreferences,
  onAutoArrange,
  onAlignNodes,
  onToggleFitViewAfterArrange,
}: FloatingToolbarProps) {
  const ThemeIcon = THEME_ICONS[themeMode];
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!arrangeOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setArrangeOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [arrangeOpen]);

  return (
    <div ref={containerRef} className="workflow-floating-tools">
      <button
        type="button"
        className="workflow-agent-launcher ui-floating-surface ui-glass-host"
        aria-label={agentOpen ? '收起弧光' : '打开弧光'}
        title={agentOpen ? '收起弧光' : '打开弧光'}
        data-testid="workflow-toggle-agent"
        aria-pressed={agentOpen}
        onClick={onToggleAgent}
      >
        <GlassBackdrop />
        <ArcIcon size={20} />
      </button>
      <GlassSurface className="workflow-floating-toolbar" role="group" aria-label="工作流工具">
        <FloatingToolbarButton
          icon={<Plus size={16} />}
          label="添加节点"
          title="添加节点（双击空白画布）"
          onClick={onAddNode}
          testId="workflow-add-node"
        />
        <FloatingToolbarButton
          icon={<ResultsSidebarIcon open={!rightPanelCollapsed} />}
          label={rightPanelCollapsed ? '展开结果与资产' : '收起结果与资产'}
          title={
            rightPanelCollapsed
              ? `结果与资产抽屉（${formatPrimaryShortcut('P')}）`
              : `收起结果与资产抽屉（${formatPrimaryShortcut('P')}）`
          }
          onClick={onToggleRightPanel}
          testId="workflow-toggle-right-panel"
          pressed={!rightPanelCollapsed}
        />
        <FloatingToolbarButton
          icon={<GridNine size={16} />}
          label={snapToGridEnabled ? '关闭网格吸附' : '开启网格吸附'}
          onClick={onToggleSnapToGrid}
          pressed={snapToGridEnabled}
          testId="workflow-toggle-snap-grid"
        />
        <FloatingToolbarButton
          icon={<ArrangeNodesIcon />}
          label="整理布局"
          title="整理画布布局与对齐"
          onClick={() => {
            if (arrangePreferences && onAlignNodes && onToggleFitViewAfterArrange) {
              setArrangeOpen((prev) => !prev);
            } else {
              onAutoArrange?.();
            }
          }}
          pressed={arrangeOpen}
          testId="workflow-auto-arrange"
        />
        <FloatingToolbarButton
          icon={<Command size={16} />}
          label="命令面板"
          title={`命令面板（${formatPrimaryShortcut('K')}）`}
          onClick={() => window.dispatchEvent(new Event('workflow:open-command-palette'))}
          testId="workflow-open-command-palette"
        />
        <FloatingToolbarButton
          icon={<Gear size={16} />}
          label="打开设置"
          onClick={() => onOpenSettings?.()}
          testId="workflow-open-settings"
        />
        <FloatingToolbarButton
          icon={<ThemeIcon size={16} />}
          label={`调整主题：${THEME_LABELS[themeMode]}`}
          onClick={onToggleTheme}
          testId="workflow-toggle-theme"
        />
      </GlassSurface>
      {arrangePreferences && onAlignNodes && onToggleFitViewAfterArrange && (
        <ArrangeLayoutPopover
          open={arrangeOpen}
          selectedCount={selectedNodeCount}
          hasNodes={hasNodes}
          preferences={arrangePreferences}
          onSelectMode={(mode, scope) => onAutoArrange?.(mode, scope)}
          onAlignNodes={onAlignNodes}
          onToggleFitView={onToggleFitViewAfterArrange}
          onClose={() => setArrangeOpen(false)}
        />
      )}
    </div>
  );
}
