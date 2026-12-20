import { Copy, LockOpen, LockSimple, Prohibit } from '@phosphor-icons/react';
import { type Node, NodeToolbar, Position, useStore, useStoreApi } from '@xyflow/react';
import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { getGroupTopInset } from '@/domains/workflow/lib/groupLayout';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { NodeAppendix } from '@/shared/ui/NodeAppendix';
import { GlassSurface } from '@/ui/GlassSurface';
import './node-v2.css';

interface ToolbarAction {
  label: string;
  icon: ReactNode;
  run: () => void;
  primary?: boolean;
}

interface ActionBarProps {
  label: string;
  children?: ReactNode;
  actions: ToolbarAction[];
}

function ActionBar({ label, children, actions }: ActionBarProps) {
  return (
    <GlassSurface className="node-v2-appendix-bar nodrag nopan" role="group" aria-label={label}>
      {children}
      {actions.map((action, index) => (
        <Fragment key={action.label}>
          {(children || index > 0) && <div className="node-v2-appendix-divider" />}
          <button
            type="button"
            className={`node-v2-appendix-btn${action.primary ? ' node-v2-appendix-btn--primary' : ''}`}
            title={action.label}
            aria-label={action.label}
            onClick={(event) => {
              event.stopPropagation();
              action.run();
            }}
          >
            {action.icon}
          </button>
        </Fragment>
      ))}
    </GlassSurface>
  );
}

export interface SelectionActionsProps {
  disabled?: boolean;
  locked?: boolean;
  onToggleDisabled: () => void;
  onToggleLocked: () => void;
  onDuplicate?: () => void;
}

export function selectionActions({
  disabled,
  locked,
  onToggleDisabled,
  onToggleLocked,
  onDuplicate,
  group = false,
}: SelectionActionsProps & { group?: boolean }): ToolbarAction[] {
  const actions: ToolbarAction[] = [
    {
      label: (disabled ? '启用' : '禁用') + (group ? '整组' : ''),
      icon: <Prohibit size={15} style={{ color: disabled ? 'var(--node-state-error)' : undefined }} />,
      run: onToggleDisabled,
    },
    {
      label: (locked ? '解锁' : '锁定') + (group ? '节点组' : ''),
      icon: locked ? <LockSimple size={15} /> : <LockOpen size={15} />,
      run: onToggleLocked,
    },
  ];
  if (onDuplicate) actions.push({ label: group ? '复制节点组' : '复制', icon: <Copy size={15} />, run: onDuplicate });
  return actions;
}

// The child position is relative to its parent. Leave the entire group header available for dragging.
function nearGroupHeader(node: Node) {
  return Boolean(node.parentId && node.position.y < getGroupTopInset() + 40);
}

export function WorkflowNodeToolbar(props: ActionBarProps) {
  const parentOffset = useStore((state) => {
    if (state.userSelectionActive) return null;
    let selected: Node | undefined;
    for (const node of state.nodes) {
      if (node.hidden || !node.selected) continue;
      if (selected || node.dragging || node.resizing) return null;
      selected = node;
    }
    return selected && nearGroupHeader(selected) ? selected.position.y : 0;
  });
  if (parentOffset === null) return null;
  return <PositionedActions {...props} parentOffset={parentOffset} />;
}

function PositionedActions({ parentOffset, ...props }: ActionBarProps & { parentOffset: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const store = useStoreApi();
  const [aboveGroup, setAboveGroup] = useState(false);
  useLayoutEffect(() => {
    const bar = ref.current;
    const shell = bar?.parentElement;
    const page = shell?.closest('.workflow-page');
    if (!bar || !shell || !page || !parentOffset) return;

    // Measure the candidate below the node even when the toolbar is currently above the group.
    const measure = () => {
      const zoom = store.getState().transform[2];
      const node = shell.getBoundingClientRect();
      const { left, right, height } = bar.getBoundingClientRect();
      const top = node.bottom + 8 * zoom;
      const bottom = top + height;
      const panels = page.querySelectorAll(
        '.workflow-style-panel-shell, .node-quick-action-bar-anchor, .workflow-statusbar',
      );
      const blocked =
        bottom > page.getBoundingClientRect().bottom ||
        Array.from(panels).some((panel) => {
          const bounds = panel.getBoundingClientRect();
          return left < bounds.right && right > bounds.left && top < bounds.bottom && bottom > bounds.top;
        });
      setAboveGroup(blocked && node.top - (parentOffset + 8) * zoom - height >= page.getBoundingClientRect().top);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(page);
    resize.observe(bar);
    const panel = page.querySelector('.workflow-style-panel-shell');
    if (panel) resize.observe(panel);
    const observer = new MutationObserver(measure);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'data-style-panel-floating'],
    });
    if (panel) observer.observe(panel, { attributes: true, attributeFilter: ['style'] });
    let frame = 0;
    const unsubscribe = store.subscribe((next, prev) => {
      if (next.transform === prev.transform || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      resize.disconnect();
      observer.disconnect();
    };
  }, [parentOffset, store]);

  const position = parentOffset && !aboveGroup ? 'bottom' : 'top';
  return (
    <NodeAppendix
      ref={ref}
      position={position}
      offset={aboveGroup ? parentOffset : 0}
      className={`workflow-toolbar--${position}`}
    >
      <ActionBar {...props} />
    </NodeAppendix>
  );
}

export function WorkflowSelectionToolbar({ nodes }: { nodes: Node[] }) {
  const toggleDisabled = useWorkflowStore((state) => state.toggleNodesDisabled);
  const toggleLocked = useWorkflowStore((state) => state.toggleNodesLocked);
  const duplicate = useWorkflowStore((state) => state.duplicateNodes);
  const selecting = useStore((state) => state.userSelectionActive);
  if (selecting || nodes.length < 2 || nodes.some((node) => node.dragging || node.resizing)) return null;
  const ids = nodes.map((node) => node.id);
  const disabled = nodes.every((node) => node.data.disabled);
  const locked = nodes.every((node) => node.data.locked);
  const position = nodes.some(nearGroupHeader) ? Position.Bottom : Position.Top;
  return (
    <NodeToolbar nodeId={ids} isVisible position={position} offset={32}>
      <ActionBar
        label="批量操作"
        actions={selectionActions({
          disabled,
          locked,
          onToggleDisabled: () => toggleDisabled(ids, !disabled),
          onToggleLocked: () => toggleLocked(ids, !locked),
          onDuplicate: () => duplicate(ids),
        })}
      >
        <span className="node-v2-appendix-label-text workflow-selection-count">已选 {ids.length} 项</span>
      </ActionBar>
    </NodeToolbar>
  );
}
