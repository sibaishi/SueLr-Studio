import { Command, FolderOpen, Gear, GridNine, Images, Monitor, Moon, Plus, Sun } from '@phosphor-icons/react';
import { THEME_LABELS } from '@/app/theme/constants';
import { ArcIcon } from '@/domains/agent/ArcIcon';
import type { ThemeMode } from '@/shared/types';
import { IconButton as FloatingToolbarButton } from '@/ui/CanvasPrimitives';
import { GlassBackdrop, GlassSurface } from '@/ui/GlassSurface';
import { ArrangeNodesIcon, ResultsSidebarIcon } from './CanvasToolIcons';

const THEME_ICONS = { dark: Moon, light: Sun, system: Monitor };

interface FloatingToolbarProps {
  onAddNode: () => void;
  onOpenAssetLibrary?: () => void;
  assetDockOpen?: boolean;
  onToggleAssetDock?: () => void;
  onOpenSettings?: () => void;
  onToggleTheme?: () => void;
  themeMode: ThemeMode;
  onToggleRightPanel?: () => void;
  rightPanelCollapsed?: boolean;
  onToggleAgent: () => void;
  agentOpen: boolean;
  onToggleSnapToGrid?: () => void;
  snapToGridEnabled?: boolean;
  onAutoArrange?: () => void;
}

export default function FloatingToolbar({
  onAddNode,
  onOpenAssetLibrary,
  assetDockOpen,
  onToggleAssetDock,
  onOpenSettings,
  onToggleTheme,
  themeMode,
  onToggleRightPanel,
  rightPanelCollapsed,
  onToggleAgent,
  agentOpen,
  onToggleSnapToGrid,
  snapToGridEnabled,
  onAutoArrange,
}: FloatingToolbarProps) {
  const ThemeIcon = THEME_ICONS[themeMode];
  return (
    <div className="workflow-floating-tools">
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
          icon={<FolderOpen size={16} />}
          label="打开资产库"
          onClick={onOpenAssetLibrary}
          testId="workflow-open-assets"
        />
        <FloatingToolbarButton
          icon={<Images size={16} />}
          label={assetDockOpen ? '收起资产抽屉' : '资产拖拽抽屉'}
          title="侧边资产抽屉（直接拖到画布）"
          onClick={onToggleAssetDock}
          pressed={assetDockOpen}
          testId="workflow-toggle-asset-dock"
        />
        <FloatingToolbarButton
          icon={<ResultsSidebarIcon open={!rightPanelCollapsed} />}
          label={rightPanelCollapsed ? '展开结果栏' : '收起结果栏'}
          title={rightPanelCollapsed ? '结果面板（Ctrl+P）' : '收起结果面板（Ctrl+P）'}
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
          label="自动整理"
          onClick={onAutoArrange}
          testId="workflow-auto-arrange"
        />
        <FloatingToolbarButton
          icon={<Command size={16} />}
          label="命令面板"
          title="命令面板（Ctrl+K）"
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
    </div>
  );
}
