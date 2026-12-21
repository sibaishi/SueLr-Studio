import {
  ArrowsOutSimple,
  Cube,
  FolderOpen,
  GearSix,
  Images,
  Keyboard,
  MagnifyingGlass,
  Moon,
  Play,
  Plus,
  SidebarSimple,
  Sparkle,
  TreeStructure,
} from '@phosphor-icons/react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { WorkflowListItem } from '@/domains/workflow/lib/api';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { ModalSurface } from '@/ui/ModalSurface';
import {
  isolateWorkflowModalKey,
  stopWorkflowModalEvent,
  useWorkflowModalIsolation,
  workflowModalPointerBoundary,
} from './workflowModalIsolation';
import './CommandPaletteModal.css';

export interface CommandPaletteAction {
  id: string;
  group: string;
  label: string;
  keywords?: string;
  shortcut?: string;
  icon: ReactNode;
  run: () => void;
}

interface CommandPaletteModalProps {
  workflows: WorkflowListItem[];
  onClose: () => void;
  onAddNode: (type: 'io' | 'ai') => void;
  onExecute: () => void;
  onNewWorkflow: () => void;
  onSaveWorkflow: () => void;
  onOpenWorkflow: (workflowId: string) => void;
  onOpenWorkflowLibrary: () => void;
  onAutoArrange: () => void;
  onFitView: () => void;
  onToggleResults: () => void;
  onToggleAgent: () => void;
  onOpenAssetLibrary: () => void;
  onToggleAssetDock: () => void;
  onOpenSettings: (module?: 'overview' | 'connection' | 'models') => void;
  onToggleTheme: () => void;
  onOpenShortcuts: () => void;
}

export function CommandPaletteModal({
  workflows,
  onClose,
  onAddNode,
  onExecute,
  onNewWorkflow,
  onSaveWorkflow,
  onOpenWorkflow,
  onOpenWorkflowLibrary,
  onAutoArrange,
  onFitView,
  onToggleResults,
  onToggleAgent,
  onOpenAssetLibrary,
  onToggleAssetDock,
  onOpenSettings,
  onToggleTheme,
  onOpenShortcuts,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useWorkflowModalIsolation(dialogRef);

  const commands = useMemo<CommandPaletteAction[]>(() => {
    const base: CommandPaletteAction[] = [
      {
        id: 'add-io',
        group: '画布节点',
        label: '新建 IO 节点（输入 / 素材 / 输出）',
        keywords: 'io input output image text file node 新建 节点',
        icon: <Cube size={16} />,
        run: () => onAddNode('io'),
      },
      {
        id: 'add-ai',
        group: '画布节点',
        label: '新建 AI 节点（对话 / 图像 / 视频 / 音频）',
        keywords: 'ai chat image video audio midjourney model 新建 节点',
        icon: <Sparkle size={16} />,
        run: () => onAddNode('ai'),
      },
      {
        id: 'run-workflow',
        group: '工作流操作',
        label: '运行当前工作流',
        keywords: 'run execute start 执行 运行',
        shortcut: formatPrimaryShortcut('Enter', true),
        icon: <Play size={16} weight="fill" />,
        run: onExecute,
      },
      {
        id: 'save-workflow',
        group: '工作流操作',
        label: '保存当前工作流',
        keywords: 'save 保存',
        shortcut: formatPrimaryShortcut('S'),
        icon: <FolderOpen size={16} />,
        run: onSaveWorkflow,
      },
      {
        id: 'new-workflow',
        group: '工作流操作',
        label: '新建空白工作流',
        keywords: 'new create draft 新建 工作流',
        icon: <Plus size={16} />,
        run: onNewWorkflow,
      },
      {
        id: 'auto-arrange',
        group: '画布视图',
        label: '自动整理画布布局',
        keywords: 'arrange layout tidy 整理 排版',
        icon: <TreeStructure size={16} />,
        run: onAutoArrange,
      },
      {
        id: 'fit-view',
        group: '画布视图',
        label: '适应视口显示全部节点',
        keywords: 'fit view zoom center 居中 适应',
        icon: <ArrowsOutSimple size={16} />,
        run: onFitView,
      },
      {
        id: 'toggle-asset-dock',
        group: '面板与抽屉',
        label: '打开 / 收起侧边资产拖拽抽屉',
        keywords: 'asset dock drawer drag 素材 抽屉 拖拽',
        icon: <Images size={16} />,
        run: onToggleAssetDock,
      },
      {
        id: 'open-assets',
        group: '面板与抽屉',
        label: '打开资产库',
        keywords: 'asset library modal 资产库 素材',
        icon: <Images size={16} />,
        run: onOpenAssetLibrary,
      },
      {
        id: 'toggle-results',
        group: '面板与抽屉',
        label: '打开 / 收起结果与经过面板',
        keywords: 'results logs history 结果 记录 历史',
        shortcut: formatPrimaryShortcut('P'),
        icon: <SidebarSimple size={16} />,
        run: onToggleResults,
      },
      {
        id: 'toggle-agent',
        group: '面板与抽屉',
        label: '打开 / 收起弧光画布助手',
        keywords: 'arc agent assistant chat 弧光 助手',
        icon: <Sparkle size={16} />,
        run: onToggleAgent,
      },
      {
        id: 'open-workflow-library',
        group: '面板与抽屉',
        label: '打开工作流库',
        keywords: 'workflow library templates 工作流库 模板',
        icon: <FolderOpen size={16} />,
        run: onOpenWorkflowLibrary,
      },
      {
        id: 'open-settings-models',
        group: '系统与偏好',
        label: '管理项目模型',
        keywords: 'settings models import 模型 设置',
        icon: <GearSix size={16} />,
        run: () => onOpenSettings('models'),
      },
      {
        id: 'open-settings-connection',
        group: '系统与偏好',
        label: '配置模型连接与 API 密钥',
        keywords: 'settings connection api key base url 连接 设置',
        icon: <GearSix size={16} />,
        run: () => onOpenSettings('connection'),
      },
      {
        id: 'toggle-theme',
        group: '系统与偏好',
        label: '切换深色 / 浅色 / 跟随系统主题',
        keywords: 'theme dark light 主题 深色 浅色',
        icon: <Moon size={16} />,
        run: onToggleTheme,
      },
      {
        id: 'open-shortcuts',
        group: '系统与偏好',
        label: '查看快捷键与画布手势速查',
        keywords: 'shortcut hotkey keymap help 快捷键 手势 帮助',
        shortcut: '?',
        icon: <Keyboard size={16} />,
        run: onOpenShortcuts,
      },
    ];

    const workflowItems: CommandPaletteAction[] = workflows.slice(0, 12).map((workflow) => ({
      id: `wf-${workflow.id}`,
      group: '打开已保存工作流',
      label: workflow.name || '未命名工作流',
      keywords: `workflow open ${workflow.name || ''} ${workflow.id}`,
      icon: <FolderOpen size={16} />,
      run: () => onOpenWorkflow(workflow.id),
    }));

    return [...base, ...workflowItems];
  }, [
    onAddNode,
    onAutoArrange,
    onExecute,
    onFitView,
    onNewWorkflow,
    onOpenAssetLibrary,
    onOpenSettings,
    onOpenShortcuts,
    onOpenWorkflow,
    onOpenWorkflowLibrary,
    onSaveWorkflow,
    onToggleAgent,
    onToggleAssetDock,
    onToggleResults,
    onToggleTheme,
    workflows,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (item) => item.label.toLowerCase().includes(q) || (item.keywords || '').toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  if (typeof document === 'undefined') return null;

  const clampedIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0;

  const executeItem = (item: CommandPaletteAction | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return createPortal(
    <ModalSurface
      ariaLabel="全局命令面板"
      rootClassName="command-palette-overlay"
      panelClassName="command-palette-panel"
      panelRef={dialogRef}
      onClose={onClose}
      manageFocus={false}
      closeOnEscape={false}
      dialogOnPanel
      rootProps={{
        ...workflowModalPointerBoundary,
        'data-workflow-modal-overlay': '',
        'data-testid': 'command-palette-modal',
        onClick: stopWorkflowModalEvent,
        onMouseDown: (event) => {
          event.stopPropagation();
          if (event.target === event.currentTarget) onClose();
        },
      }}
      panelProps={{
        onMouseDown: stopWorkflowModalEvent,
        onKeyDown: (event) => {
          isolateWorkflowModalKey(event);
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onClose();
            return;
          }
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
            return;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0));
            return;
          }
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            executeItem(filtered[clampedIndex]);
          }
        },
      }}
    >
      <div className="command-palette__search">
        <MagnifyingGlass size={16} className="command-palette__search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索命令、节点、面板或工作流…"
          aria-label="搜索命令"
          className="command-palette__input"
        />
        <kbd className="command-palette__kbd">Esc</kbd>
      </div>

      <div className="command-palette__list" role="listbox" aria-label="可用命令">
        {filtered.length === 0 ? (
          <div className="command-palette__empty">没有找到匹配「{query}」的命令</div>
        ) : (
          filtered.map((item, index) => {
            const showGroup = index === 0 || filtered[index - 1].group !== item.group;
            const isActive = index === clampedIndex;
            return (
              <div key={item.id}>
                {showGroup && <div className="command-palette__group">{item.group}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={`command-palette__item${isActive ? ' command-palette__item--active' : ''}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => executeItem(item)}
                >
                  <span className="command-palette__item-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="command-palette__item-label">{item.label}</span>
                  {item.shortcut && <kbd className="command-palette__kbd">{item.shortcut}</kbd>}
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="command-palette__footer">
        <span>↑↓ 选择</span>
        <span>Enter 执行</span>
        <span>{formatPrimaryShortcut('K')} 打开命令面板</span>
      </div>
    </ModalSurface>,
    document.body,
  );
}
