import { LockOpen, LockSimple } from '@phosphor-icons/react';
import { Handle, NodeResizer, Position, useUpdateNodeInternals } from '@xyflow/react';
import { type CSSProperties, memo, useEffect, useMemo, useRef, useState } from 'react';
import { loadCanvasArrangePreferences } from '@/domains/workflow/lib/canvasLayout';
import {
  GRID_SIZE,
  getExpandedNodeOutputs,
  getNodeAutoExpandedSize,
  getNodeDef,
  getNodeDefaultSize,
  getNodeOutputCount,
} from '@/domains/workflow/lib/constants';
import { formatDurationSeconds } from '@/domains/workflow/lib/executionFormat';
import {
  enforceGroupLayout,
  GROUP_COLLAPSED_LAYOUT,
  GROUP_CONTENT_INSET_BOTTOM,
  GROUP_CONTENT_INSET_X,
  GROUP_EXPANDED_LAYOUT,
  getCollapsedGroupNodeSize,
  getEffectiveNodeSize,
  resolveGroupColor,
  resolveGroupColorId,
} from '@/domains/workflow/lib/groupLayout';
import { collectDescendantNodeIds } from '@/domains/workflow/lib/groupPorts';
import { getNodeVisualMeta } from '@/domains/workflow/lib/nodeModality';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { isNodeLockedWithAncestors } from '@/domains/workflow/lib/store/editorShared';
import type { PortDef } from '@/domains/workflow/lib/types';
import { NodeAppendix } from '@/shared/ui/NodeAppendix';
import { COLLAPSED_GROUP_INPUT_ANCHOR, COLLAPSED_GROUP_OUTPUT_ANCHOR } from '../flowCanvasRenderModel';
import { NodeContent } from './NodeContent';
import { InputPort, OutputPort } from './NodePorts';
import { useBufferedStringField } from './useBufferedStringField';
import { WorkflowCardToolbar } from './WorkflowCardPresentation';
import {
  WorkflowGroupHeader,
  WorkflowGroupSurface,
  WorkflowGroupToolbar,
  WorkflowNodeFrame,
} from './WorkflowGroupPresentation';
import { WorkflowNodeIcon } from './WorkflowNodeIcon';
import { WorkflowNodeHeader, WorkflowNodeStatus, WorkflowNodeSurface } from './WorkflowNodePrimitives';
import './node.css';
import './nodeAnimations.css';

interface FlowNodeProps {
  id: string;
  type: string;
  data: Record<string, unknown>;
  selected: boolean;
  isConnectable: boolean;
}

function FlowNode(props: FlowNodeProps) {
  const def = getNodeDef(props.type);
  if (!def) return <div className="p-3 text-xs">Unknown node type: {props.type}</div>;
  return <FlowNodeContent {...props} def={def} />;
}

function FlowNodeContent({
  id,
  type,
  data,
  selected,
  isConnectable,
  def,
}: FlowNodeProps & { def: NonNullable<ReturnType<typeof getNodeDef>> }) {
  const execStatus = useWorkflowStore((s) => s.nodeExecStatus[id] || 'idle');
  const execError = useWorkflowStore((s) => s.nodeErrors[id]);
  const execTime = useWorkflowStore((s) => s.nodeExecutionTime[id]);
  const execStartedAt = useWorkflowStore((s) => s.nodeExecutionStartedAt[id]);
  const warningMessage = useWorkflowStore((s) => s.nodeWarnings[id]);
  const nodeOutputs = useWorkflowStore((s) => s.nodeOutputs[id]);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const toggleGroupCollapsed = useWorkflowStore((s) => s.toggleGroupCollapsed);
  const setNodeSize = useWorkflowStore((s) => s.setNodeSize);
  const snapToGridEnabled = useWorkflowStore((s) => s.snapToGridEnabled);
  const toggleNodesLocked = useWorkflowStore((s) => s.toggleNodesLocked);
  const toggleNodesDisabled = useWorkflowStore((s) => s.toggleNodesDisabled);
  const duplicateNode = useWorkflowStore((s) => s.duplicateNode);
  const duplicateNodes = useWorkflowStore((s) => s.duplicateNodes);
  const ungroupNodes = useWorkflowStore((s) => s.ungroupNodes);
  const autoArrangeWorkflow = useWorkflowStore((s) => s.autoArrangeWorkflow);
  const fitGroupToContent = useWorkflowStore((s) => s.fitGroupToContent);
  const setGroupColor = useWorkflowStore((s) => s.setGroupColor);
  const executeWorkflowToNode = useWorkflowStore((s) => s.executeWorkflowToNode);
  const updateNodeInternals = useUpdateNodeInternals();

  const isMergeNode = def.maxInputs !== undefined;
  const isGroupNode = type === 'group';
  const isCollapsed = isGroupNode && Boolean(data.collapsed);
  const isDropTarget = isGroupNode && Boolean(data.isDropTarget);
  const groupColorId = isGroupNode ? resolveGroupColorId(data) : 'neutral';
  const effectiveColor = isGroupNode ? resolveGroupColor(data) : def.color;
  const collapsedGroupSize = isCollapsed ? getCollapsedGroupNodeSize({ data }) : null;
  const inputCount = isMergeNode ? (data.inputCount as number) || 1 : 0;
  const outputCount = def.maxOutputs ? getNodeOutputCount(type, data) : 1;
  const minSize = def.maxOutputs
    ? getNodeAutoExpandedSize(type, inputCount, outputCount)
    : getNodeDefaultSize(type, inputCount);
  const effectiveOutputs: PortDef[] = def.maxOutputs ? getExpandedNodeOutputs(type, data) : def.outputs;
  const hasOutputs = effectiveOutputs.length > 0;
  const isDisabled = Boolean(data.disabled);
  const isLocked = useWorkflowStore((s) => isNodeLockedWithAncestors(id, s.nodes));
  const isDirectlyLocked = Boolean(data.locked);
  const isRunning = execStatus === 'running' && !isDisabled;
  const isError = execStatus === 'error';
  const hasWarning = Boolean(warningMessage) && !isError;
  const [tick, setTick] = useState(() => Date.now());
  const nodeWidth = useWorkflowStore((s) => s.nodes.find((node) => node.id === id)?.width);
  const nodeHeight = useWorkflowStore((s) => s.nodes.find((node) => node.id === id)?.height);
  const parentId = useWorkflowStore(
    (s) => (s.nodes.find((node) => node.id === id) as { parentId?: string } | undefined)?.parentId,
  );
  const resizeMaxWidth = useWorkflowStore((s) => {
    const currentNode = s.nodes.find((node) => node.id === id);
    const currentParentId = (currentNode as { parentId?: string } | undefined)?.parentId;
    if (!currentNode || !currentParentId) return undefined;
    const parentGroup = s.nodes.find((node) => node.id === currentParentId && node.type === 'group');
    if (!parentGroup) return undefined;
    const parentGroupSize = getEffectiveNodeSize(parentGroup);
    return Math.max(
      minSize.w,
      Math.round((parentGroupSize.width - GROUP_CONTENT_INSET_X - currentNode.position.x) / GRID_SIZE) * GRID_SIZE,
    );
  });
  const resizeMaxHeight = useWorkflowStore((s) => {
    const currentNode = s.nodes.find((node) => node.id === id);
    const currentParentId = (currentNode as { parentId?: string } | undefined)?.parentId;
    if (!currentNode || !currentParentId) return undefined;
    const parentGroup = s.nodes.find((node) => node.id === currentParentId && node.type === 'group');
    if (!parentGroup) return undefined;
    const parentGroupSize = getEffectiveNodeSize(parentGroup);
    return Math.max(
      minSize.h,
      Math.round((parentGroupSize.height - GROUP_CONTENT_INSET_BOTTOM - currentNode.position.y) / GRID_SIZE) *
        GRID_SIZE,
    );
  });

  const groupNodes = useWorkflowStore((s) => (isGroupNode ? s.nodes : null));
  const groupExecStatus = useWorkflowStore((s) => (isGroupNode ? s.nodeExecStatus : null));
  const groupMeta = useMemo(() => {
    if (!groupNodes || !groupExecStatus) return null;
    const descendantIds = collectDescendantNodeIds(groupNodes, id);
    const directChildren = groupNodes.filter((node) => node.parentId === id);
    let requiredW = minSize.w;
    let requiredH = minSize.h;
    for (const child of directChildren) {
      const childSize = getEffectiveNodeSize(child);
      requiredW = Math.max(
        requiredW,
        Math.ceil((child.position.x + childSize.width + GROUP_CONTENT_INSET_X) / GRID_SIZE) * GRID_SIZE,
      );
      requiredH = Math.max(
        requiredH,
        Math.ceil((child.position.y + childSize.height + GROUP_CONTENT_INSET_BOTTOM) / GRID_SIZE) * GRID_SIZE,
      );
    }

    const descendantNodes = groupNodes.filter((node) => node.type !== 'group' && descendantIds.has(node.id));

    const modalityMap = new Map<string, number>();
    let runningCount = 0;
    let errorCount = 0;
    let successCount = 0;
    let disabledCount = 0;

    for (const child of descendantNodes) {
      const childStatus = groupExecStatus[child.id] || 'idle';
      if (child.data?.disabled) disabledCount++;
      if (childStatus === 'running') runningCount++;
      else if (childStatus === 'error') errorCount++;
      else if (childStatus === 'success') successCount++;

      if (child.type === 'ai' || child.type === 'io') {
        const visual = getNodeVisualMeta(child.type, child.data as Record<string, unknown>);
        modalityMap.set(visual.typeBadge, (modalityMap.get(visual.typeBadge) ?? 0) + 1);
      }
    }

    let statusLabel: string | undefined;
    let statusTone: 'idle' | 'running' | 'success' | 'error' | 'disabled' = 'idle';
    if (runningCount > 0) {
      statusLabel = `${runningCount} 个节点运行中`;
      statusTone = 'running';
    } else if (errorCount > 0) {
      statusLabel = `${errorCount} 个节点失败`;
      statusTone = 'error';
    } else if (descendantNodes.length > 0 && disabledCount === descendantNodes.length) {
      statusLabel = '已禁用';
      statusTone = 'disabled';
    } else if (descendantNodes.length > 0 && successCount === descendantNodes.length) {
      statusLabel = '已完成';
      statusTone = 'success';
    }

    return {
      childCount: descendantNodes.length,
      requiredW,
      requiredH,
      summary: [
        `组内包含 ${descendantNodes.length} 个节点`,
        ...Array.from(modalityMap, ([label, count]) => `${label} ${count}`),
      ].join('\n'),
      statusLabel,
      statusTone,
    };
  }, [groupNodes, groupExecStatus, id, minSize.w, minSize.h]);
  const connectedInputKey = useWorkflowStore((s) => {
    const handles: string[] = [];
    for (const edge of s.edges) {
      if (edge.target === id && edge.targetHandle) handles.push(edge.targetHandle);
    }
    handles.sort();
    return handles.join('\0');
  });

  useEffect(() => {
    updateNodeInternals(id);
  }, [
    data.showCollapsedInputAnchor,
    data.showCollapsedOutputAnchor,
    id,
    inputCount,
    isCollapsed,
    isLocked,
    nodeHeight,
    nodeWidth,
    outputCount,
    parentId,
    updateNodeInternals,
  ]);

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      setTick(Date.now());
    }, 200);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const statusText = useMemo(() => {
    if (execStatus === 'idle') return '';
    if (execStatus === 'running') {
      return formatDurationSeconds(Math.max(0, tick - (execStartedAt || tick)));
    }
    return formatDurationSeconds(execTime);
  }, [execStartedAt, execStatus, execTime, tick]);

  const effectiveInputs: PortDef[] = isMergeNode
    ? Array.from({ length: inputCount }, (_, index) => ({
        id: `item${String(index + 1)}`,
        label: String(def.inputs[0].label) + String(index + 1),
        type: def.inputs[0].type,
        required: false,
      }))
    : def.inputs;

  const connectedInputs = useMemo(
    () => new Set(connectedInputKey ? connectedInputKey.split('\0') : []),
    [connectedInputKey],
  );

  const className = [
    'flow-node',
    'group',
    selected ? 'flow-node--selected' : '',
    isGroupNode ? 'flow-node--group' : '',
    isCollapsed ? 'flow-node--collapsed' : '',
    isError ? 'flow-node--error' : '',
    hasWarning ? 'flow-node--warning' : '',
    isRunning ? 'flow-node--running' : '',
    isDisabled ? 'flow-node--disabled' : '',
    isLocked ? 'flow-node--locked' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const groupLayout = isCollapsed ? GROUP_COLLAPSED_LAYOUT : GROUP_EXPANDED_LAYOUT;
  const nodeStyle = {
    '--node-color': effectiveColor,
    ...(isGroupNode
      ? {
          '--group-padding': `${groupLayout.padding}px`,
          '--group-gap': `${groupLayout.gap}px`,
        }
      : {}),
  } as CSSProperties;
  const groupTitleRef = useRef<HTMLInputElement>(null);
  const groupTitleField = useBufferedStringField(String((data.title as string) || '节点组'), (nextValue) => {
    updateNodeData(id, { title: nextValue });
  });

  const handleArrangeInsideGroup = () => {
    const prefs = loadCanvasArrangePreferences();
    autoArrangeWorkflow({
      mode: prefs.mode,
      scope: 'selected',
      selectedNodeIds: [id],
    });
  };

  const NodeSurface = isGroupNode ? WorkflowGroupSurface : WorkflowNodeSurface;

  return (
    <NodeSurface
      color={effectiveColor}
      {...(isGroupNode ? { collapsed: isCollapsed, tinted: groupColorId !== 'neutral', dropTarget: isDropTarget } : {})}
      status={execStatus}
      warning={hasWarning}
      disabled={isDisabled}
      locked={isLocked}
      selected={selected}
      variant={isGroupNode ? 'group' : 'standard'}
      className={className}
      style={{
        ...nodeStyle,
        width: '100%',
        height: '100%',
        minWidth: collapsedGroupSize ? collapsedGroupSize.width : minSize.w,
        minHeight: collapsedGroupSize ? collapsedGroupSize.height : minSize.h,
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        position: 'relative',
      }}
    >
      {isDropTarget && (
        <div className="flow-group__drop-pill" aria-hidden="true">
          松手加入此组
        </div>
      )}
      {isCollapsed && data.showCollapsedInputAnchor === true && (
        <Handle
          id={COLLAPSED_GROUP_INPUT_ANCHOR}
          type="target"
          position={Position.Left}
          isConnectable={false}
          className="flow-node__collapsed-anchor"
          aria-hidden="true"
          style={{ left: -6 }}
        />
      )}
      {isCollapsed && data.showCollapsedOutputAnchor === true && (
        <Handle
          id={COLLAPSED_GROUP_OUTPUT_ANCHOR}
          type="source"
          position={Position.Right}
          isConnectable={false}
          className="flow-node__collapsed-anchor"
          aria-hidden="true"
          style={{ right: -6 }}
        />
      )}
      {selected && isGroupNode && (
        <WorkflowGroupToolbar
          colorId={groupColorId}
          onColor={(color) => setGroupColor(id, color)}
          title={groupTitleField.value || '节点组'}
          icon={def.icon}
          onRename={() => {
            groupTitleRef.current?.focus();
            groupTitleRef.current?.select();
          }}
          disabled={isDisabled}
          locked={isLocked}
          onToggleLocked={() => toggleNodesLocked([id], !isDirectlyLocked)}
          onToggleDisabled={() => toggleNodesDisabled([id], !isDisabled)}
          onDuplicate={() => duplicateNodes([id])}
          onArrange={
            !isCollapsed && !isLocked && (groupMeta?.childCount ?? 0) >= 2 ? handleArrangeInsideGroup : undefined
          }
          onFit={!isCollapsed && !isLocked && groupMeta?.childCount ? () => fitGroupToContent(id) : undefined}
          onUngroup={() => ungroupNodes([id])}
        />
      )}
      {!isGroupNode && (
        <>
          {selected && (
            <WorkflowCardToolbar
              disabled={isDisabled}
              locked={isLocked}
              onToggleDisabled={() => updateNodeData(id, { disabled: !isDisabled })}
              onToggleLocked={() => toggleNodesLocked([id], !isDirectlyLocked)}
              onDuplicate={() => duplicateNode(id)}
              onExecute={() => executeWorkflowToNode(id)}
            />
          )}
          {(isDisabled || hasWarning || execStatus !== 'idle') && (
            <NodeAppendix position="bottom" className="workflow-status-appendix">
              <WorkflowNodeStatus
                status={execStatus}
                disabled={isDisabled}
                warning={hasWarning ? warningMessage : undefined}
                error={execError}
                duration={statusText}
              />
            </NodeAppendix>
          )}
        </>
      )}
      <NodeResizer
        isVisible={selected && !isLocked && !isCollapsed}
        minWidth={isGroupNode && groupMeta ? groupMeta.requiredW : minSize.w}
        minHeight={isGroupNode && groupMeta ? groupMeta.requiredH : minSize.h}
        maxWidth={resizeMaxWidth}
        maxHeight={resizeMaxHeight}
        onResizeEnd={(_, params) => {
          if (!snapToGridEnabled) return;
          const x = Math.round(params.x / GRID_SIZE) * GRID_SIZE;
          const y = Math.round(params.y / GRID_SIZE) * GRID_SIZE;
          const effectiveMinW = isGroupNode && groupMeta ? groupMeta.requiredW : minSize.w;
          const effectiveMinH = isGroupNode && groupMeta ? groupMeta.requiredH : minSize.h;
          setNodeSize(id, {
            width: Math.max(effectiveMinW, Math.round(params.width / GRID_SIZE) * GRID_SIZE),
            height: Math.max(effectiveMinH, Math.round(params.height / GRID_SIZE) * GRID_SIZE),
          });
          useWorkflowStore.setState((state) => ({
            nodes: enforceGroupLayout(
              state.nodes.map((node) => (node.id === id ? { ...node, position: { x, y } } : node)),
            ),
            hasUnsavedChanges: true,
          }));
        }}
        lineStyle={{
          borderColor: effectiveColor,
          borderWidth: 1,
          borderStyle: 'dashed',
          opacity: 0.35,
        }}
        handleStyle={{
          width: 14,
          height: 14,
          borderRadius: 'var(--ui-radius-small)',
          backgroundColor: effectiveColor,
          border: '2px solid var(--color-bg-primary)',
          boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
        }}
      />
      <WorkflowNodeFrame>
        {isGroupNode ? (
          <WorkflowGroupHeader
            icon={def.icon}
            collapsed={isCollapsed}
            locked={isLocked}
            directlyLocked={isDirectlyLocked}
            childCount={groupMeta?.childCount ?? 0}
            summary={groupMeta?.summary}
            statusLabel={isDisabled ? '已禁用' : isCollapsed ? groupMeta?.statusLabel : undefined}
            statusTone={isDisabled ? 'disabled' : groupMeta?.statusTone}
            onToggleLocked={() => toggleNodesLocked([id], !isDirectlyLocked)}
            onToggleCollapsed={() => toggleGroupCollapsed(id)}
            title={
              <input
                ref={groupTitleRef}
                title={groupTitleField.value}
                value={groupTitleField.value}
                onChange={(event) => groupTitleField.onChange(event.target.value)}
                className="flow-node__title-input nodrag"
                placeholder="节点组"
                aria-label="节点组名称"
                onFocus={() => groupTitleField.onFocus()}
                onBlur={(event) => groupTitleField.onBlur(event.target.value)}
                onCompositionStart={() => groupTitleField.onCompositionStart()}
                onCompositionEnd={(event) => groupTitleField.onCompositionEnd(event.currentTarget.value)}
                onClick={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              />
            }
          />
        ) : (
          <WorkflowNodeHeader className="flow-node__header">
            <span className="flow-node__icon">
              <WorkflowNodeIcon name={def.icon} size={15} />
            </span>
            <span className="flow-node__title">{def.label}</span>
            <button
              type="button"
              className={['flow-node__lock-button', 'nodrag', isDirectlyLocked ? 'flow-node__lock-button--active' : '']
                .filter(Boolean)
                .join(' ')}
              onClick={(event) => {
                event.stopPropagation();
                toggleNodesLocked([id], !isDirectlyLocked);
              }}
              onMouseDown={(event) => event.stopPropagation()}
              title={isDirectlyLocked ? '解锁节点' : '锁定节点'}
              aria-label={isDirectlyLocked ? '解锁节点' : '锁定节点'}
            >
              {isLocked ? <LockSimple size={14} /> : <LockOpen size={14} />}
            </button>
          </WorkflowNodeHeader>
        )}

        {!isGroupNode && effectiveInputs.length > 0 && (
          <div className="flow-node__ports flow-node__ports--inputs">
            {effectiveInputs.map((input) => (
              <InputPort
                key={input.id}
                input={input}
                connected={connectedInputs.has(input.id)}
                isConnectable={isConnectable}
                color={def.color}
              />
            ))}
          </div>
        )}

        {!isGroupNode && (
          <NodeContent
            type={type}
            data={data}
            nodeId={id}
            def={def}
            updateNodeData={updateNodeData}
            outputs={nodeOutputs}
            showBottomBorder={hasOutputs}
            connectedInputCount={connectedInputs.size}
          />
        )}

        {!isGroupNode && hasOutputs && (
          <div className="flow-node__ports flow-node__ports--outputs">
            {effectiveOutputs.map((output) => (
              <OutputPort key={output.id} output={output} isConnectable={isConnectable} color={def.color} />
            ))}
          </div>
        )}
      </WorkflowNodeFrame>
    </NodeSurface>
  );
}

export default memo(FlowNode);
