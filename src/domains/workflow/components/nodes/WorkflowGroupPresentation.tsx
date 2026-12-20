import { CaretDown, CaretRight, CornersIn, LockSimple, SelectionSlash, TreeStructure } from '@phosphor-icons/react';
import { type ComponentProps, type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  GROUP_COLLAPSED_LAYOUT,
  GROUP_COLOR_PRESETS,
  GROUP_EXPANDED_LAYOUT,
  GROUP_HEADER_HEIGHT,
  type GroupColorId,
} from '@/domains/workflow/lib/groupLayout';
import { GlassSurface } from '@/ui/GlassSurface';
import { WorkflowNodeIcon } from './WorkflowNodeIcon';
import { WorkflowNodeHeader, WorkflowNodeSurface } from './WorkflowNodePrimitives';
import { type SelectionActionsProps, selectionActions, WorkflowNodeToolbar } from './WorkflowNodeToolbar';
import './node.css';

export function WorkflowGroupSurface({
  collapsed = false,
  tinted = false,
  dropTarget = false,
  className = '',
  style,
  ...props
}: ComponentProps<typeof WorkflowNodeSurface> & {
  collapsed?: boolean;
  tinted?: boolean;
  dropTarget?: boolean;
}) {
  const layout = collapsed ? GROUP_COLLAPSED_LAYOUT : GROUP_EXPANDED_LAYOUT;
  return (
    <WorkflowNodeSurface
      {...props}
      variant="group"
      data-group-tinted={tinted ? 'true' : undefined}
      data-group-drop-target={dropTarget ? 'true' : undefined}
      className={`flow-node group flow-node--group${collapsed ? ' flow-node--collapsed' : ''}${dropTarget ? ' flow-node--drop-target' : ''} ${className}`}
      style={
        { '--group-padding': `${layout.padding}px`, '--group-gap': `${layout.gap}px`, ...style } as ComponentProps<
          typeof WorkflowNodeSurface
        >['style']
      }
    />
  );
}

export function WorkflowNodeFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flow-node__frame">
      <div className="flow-node__stack">{children}</div>
    </div>
  );
}

export function WorkflowGroupHeader({
  title,
  icon,
  collapsed,
  locked,
  directlyLocked,
  childCount,
  summary,
  statusLabel,
  statusTone,
  onToggleLocked,
  onToggleCollapsed,
}: {
  title: ReactNode;
  icon: string;
  collapsed: boolean;
  locked: boolean;
  directlyLocked: boolean;
  childCount?: number;
  summary?: string;
  statusLabel?: string;
  statusTone?: 'idle' | 'running' | 'success' | 'error' | 'disabled';
  onToggleLocked: () => void;
  onToggleCollapsed: () => void;
}) {
  return (
    <WorkflowNodeHeader className="flow-node__header" style={{ height: GROUP_HEADER_HEIGHT }}>
      <span className="flow-node__icon">
        <WorkflowNodeIcon name={icon} size={15} />
      </span>
      {title}
      <div className="flow-group__meta">
        {statusLabel && (
          <span className={`flow-group__status-pill flow-group__status-pill--${statusTone}`}>{statusLabel}</span>
        )}
        {typeof childCount === 'number' && (
          <span className="flow-group__count-pill" title={summary}>
            {childCount > 0 ? `${childCount} 节点` : '空组'}
          </span>
        )}
        {locked && (
          <button
            type="button"
            className="flow-node__lock-button flow-node__lock-button--active nodrag"
            disabled={!directlyLocked}
            title={directlyLocked ? '解锁节点组' : '已由上级组锁定'}
            aria-label={directlyLocked ? '解锁节点组' : '已由上级组锁定'}
            onClick={(event) => {
              event.stopPropagation();
              onToggleLocked();
            }}
          >
            <LockSimple size={14} />
          </button>
        )}
      </div>
      <button
        type="button"
        className="flow-node__collapse-button nodrag"
        onClick={(event) => {
          event.stopPropagation();
          onToggleCollapsed();
        }}
        title={collapsed ? '展开节点组' : '折叠节点组'}
        aria-expanded={!collapsed}
        aria-label={collapsed ? '展开节点组' : '折叠节点组'}
      >
        {collapsed ? <CaretRight size={14} /> : <CaretDown size={14} />}
      </button>
    </WorkflowNodeHeader>
  );
}

interface GroupColorControlProps {
  colorId: GroupColorId;
  onColor: (id: GroupColorId) => void;
}

function GroupColorControl({ colorId, onColor }: GroupColorControlProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = GROUP_COLOR_PRESETS.find((preset) => preset.id === colorId);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', handleEscape, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', handleEscape, true);
    };
  }, [open]);

  return (
    <div ref={root} className="flow-group__palette">
      <button
        type="button"
        ref={trigger}
        className="node-v2-appendix-btn"
        aria-label="节点组颜色"
        title={`节点组颜色 · ${current?.label}`}
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        <span className="flow-group__color-swatch" style={{ '--swatch-color': current?.color } as CSSProperties} />
      </button>
      {open && (
        <GlassSurface className="flow-group__color-swatches" role="group" aria-label="选择节点组颜色">
          {GROUP_COLOR_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`flow-group__color-swatch${colorId === preset.id ? ' is-active' : ''}`}
              style={{ '--swatch-color': preset.color } as CSSProperties}
              title={preset.label}
              aria-label={preset.label}
              aria-pressed={colorId === preset.id}
              onClick={(event) => {
                event.stopPropagation();
                onColor(preset.id);
                setOpen(false);
                trigger.current?.focus();
              }}
            />
          ))}
        </GlassSurface>
      )}
    </div>
  );
}

export function WorkflowGroupToolbar({
  colorId,
  onColor,
  title,
  icon,
  onRename,
  onArrange,
  onFit,
  onUngroup,
  ...common
}: GroupColorControlProps &
  SelectionActionsProps & {
    title: string;
    icon: string;
    onRename: () => void;
    onArrange?: () => void;
    onFit?: () => void;
    onUngroup?: () => void;
  }) {
  const actions = selectionActions({ ...common, group: true });
  if (onFit) actions.unshift({ label: '贴合内容尺寸', icon: <CornersIn size={15} />, run: onFit });
  if (onArrange) actions.unshift({ label: '整理组内节点', icon: <TreeStructure size={15} />, run: onArrange });
  if (onUngroup) actions.push({ label: '解组', icon: <SelectionSlash size={15} />, run: onUngroup });
  return (
    <WorkflowNodeToolbar label="节点组操作" actions={actions}>
      <button
        className="node-v2-appendix-label"
        type="button"
        title="点击重命名"
        onClick={(event) => {
          event.stopPropagation();
          onRename();
        }}
      >
        <span className="node-v2-appendix-type-icon" style={{ color: 'var(--node-color)' }}>
          <WorkflowNodeIcon name={icon} size={14} />
        </span>
        <span className="node-v2-appendix-label-text">{title}</span>
      </button>
      <div className="node-v2-appendix-divider" />
      <GroupColorControl colorId={colorId} onColor={onColor} />
    </WorkflowNodeToolbar>
  );
}
