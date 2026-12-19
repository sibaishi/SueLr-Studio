import { NodeResizer, useUpdateNodeInternals } from '@xyflow/react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getNodeDef, getNodeDefaultSize } from '@/domains/workflow/lib/constants';
import { formatDurationSeconds } from '@/domains/workflow/lib/executionFormat';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { isNodeLockedWithAncestors } from '@/domains/workflow/lib/store/editorShared';
import { NodeContent } from './NodeContent';
import { WorkflowCardPresentation, WorkflowCardToolbar } from './WorkflowCardPresentation';
import { WorkflowNodeIcon } from './WorkflowNodeIcon';
import './node-v2.css';
import './nodeAnimations.css';

export interface V2WorkflowNodeProps {
  id: string;
  data: Record<string, unknown>;
  selected: boolean;
  isConnectable: boolean;
}

interface V2WorkflowNodeShellProps extends V2WorkflowNodeProps {
  type: 'ai' | 'io';
  fallbackLabel: string;
  fallbackColor: string;
}

const AI_MODE_ACCENTS: Record<string, { color: string; tag: string }> = {
  image: { color: '#38bdf8', tag: '图像' },
  video: { color: '#fb923c', tag: '视频' },
  chat: { color: '#34d399', tag: '对话' },
  audio: { color: '#f472b6', tag: '音频' },
  midjourney: { color: '#c084fc', tag: 'MJ' },
};

function formatCompactModelBadge(rawModel: unknown): string {
  if (typeof rawModel !== 'string' || !rawModel.trim()) return '未选模型';
  const trimmed = rawModel.trim();
  const sep = trimmed.indexOf('::');
  const name = sep >= 0 ? trimmed.slice(sep + 2) : trimmed;
  return name.length > 22 ? `${name.slice(0, 21)}…` : name;
}

export function V2WorkflowNodeShell({
  id,
  data,
  selected,
  isConnectable,
  type,
  fallbackLabel,
  fallbackColor,
}: V2WorkflowNodeShellProps) {
  const def = getNodeDef(type);
  const execStatus = useWorkflowStore((state) => state.nodeExecStatus[id] || 'idle');
  const execError = useWorkflowStore((state) => state.nodeErrors[id]);
  const execTime = useWorkflowStore((state) => state.nodeExecutionTime[id]);
  const execStartedAt = useWorkflowStore((state) => state.nodeExecutionStartedAt[id]);
  const nodeOutputs = useWorkflowStore((state) => state.nodeOutputs[id]);
  const isLocked = useWorkflowStore((state) => isNodeLockedWithAncestors(id, state.nodes));
  const parentId = useWorkflowStore(
    (state) => (state.nodes.find((node) => node.id === id) as { parentId?: string } | undefined)?.parentId,
  );
  const updateNodeData = useWorkflowStore((state) => state.updateNodeData);
  const setNodeSize = useWorkflowStore((state) => state.setNodeSize);
  const snapToGridEnabled = useWorkflowStore((state) => state.snapToGridEnabled);
  const toggleNodesLocked = useWorkflowStore((state) => state.toggleNodesLocked);
  const duplicateNode = useWorkflowStore((state) => state.duplicateNode);
  const executeWorkflowToNode = useWorkflowStore((state) => state.executeWorkflowToNode);
  const updateNodeInternals = useUpdateNodeInternals();

  const isDisabled = Boolean(data.disabled);
  const isDirectlyLocked = Boolean(data.locked);
  const isRunning = execStatus === 'running' && !isDisabled;
  const isError = execStatus === 'error';
  const warningMessage = typeof data.warning === 'string' ? data.warning : '';
  const hasWarning = !isError && Boolean(warningMessage);
  const defaultLabel = def?.label || fallbackLabel;
  const customLabel = typeof data.label === 'string' ? data.label : '';
  const displayLabel = customLabel || defaultLabel;
  const [isEditingLabel, setIsEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState('');
  const labelInputRef = useRef<HTMLInputElement>(null);
  const labelButtonRef = useRef<HTMLButtonElement>(null);
  const restoreLabelFocusRef = useRef(false);

  const startEditing = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      setLabelDraft(customLabel || defaultLabel);
      setIsEditingLabel(true);
    },
    [customLabel, defaultLabel],
  );

  const commitLabel = useCallback(() => {
    setIsEditingLabel(false);
    const trimmed = labelDraft.trim();
    updateNodeData(id, { label: trimmed && trimmed !== defaultLabel ? trimmed : undefined });
  }, [defaultLabel, id, labelDraft, updateNodeData]);

  useEffect(() => {
    if (isEditingLabel) {
      labelInputRef.current?.focus();
      labelInputRef.current?.select();
    } else if (restoreLabelFocusRef.current) {
      restoreLabelFocusRef.current = false;
      labelButtonRef.current?.focus();
    }
  }, [isEditingLabel]);

  const minSize = def ? getNodeDefaultSize(type, 0) : { w: 280, h: 280 };
  const [tick, setTick] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setTick(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const statusText = useMemo(() => {
    if (execStatus === 'idle') return '';
    if (execStatus === 'running') {
      return formatDurationSeconds(Math.max(0, tick - (execStartedAt || tick)));
    }
    return formatDurationSeconds(execTime);
  }, [execStartedAt, execStatus, execTime, tick]);

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, isLocked, parentId, type, data.mode, updateNodeInternals]);

  if (!def) return null;

  const aiMode = type === 'ai' ? String(data.mode || 'chat') : '';
  const modeAccent = type === 'ai' ? (AI_MODE_ACCENTS[aiMode] ?? AI_MODE_ACCENTS.chat) : null;
  const nodeColor = modeAccent ? modeAccent.color : type === 'io' ? '#818cf8' : def.color || fallbackColor;
  const headerBadge = type === 'ai' ? formatCompactModelBadge(data.model) : '素材 / 文本';
  const className = [
    'flow-node-v2 group',
    selected ? 'flow-node-v2--selected' : '',
    isError ? 'flow-node-v2--error' : '',
    hasWarning ? 'flow-node-v2--warning' : '',
    isRunning ? 'flow-node-v2--running' : '',
    isDisabled ? 'flow-node-v2--disabled' : '',
    isLocked ? 'flow-node-v2--locked' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <WorkflowCardPresentation
      color={nodeColor}
      header={
        <div className="flow-node-v2__card-header">
          <span className="flow-node-v2__card-badge" aria-hidden="true">
            <WorkflowNodeIcon name={def.icon} size={13} />
          </span>
          <span className="flow-node-v2__card-title" title={displayLabel}>
            {displayLabel}
          </span>
          {modeAccent && <span className="flow-node-v2__card-mode">{modeAccent.tag}</span>}
          <span className="flow-node-v2__card-meta" title={headerBadge}>
            {headerBadge}
          </span>
          <span className="flow-node-v2__card-dot" data-status={execStatus} aria-hidden="true" />
        </div>
      }
      isConnectable={isConnectable}
      status={execStatus}
      warning={hasWarning ? warningMessage : undefined}
      disabled={isDisabled}
      locked={isLocked}
      selected={selected}
      error={execError}
      duration={statusText}
      className={className}
      style={
        {
          '--node-color': nodeColor,
          width: '100%',
          height: '100%',
          minWidth: minSize.w,
          minHeight: minSize.h,
          boxSizing: 'border-box',
          position: 'relative',
        } as CSSProperties
      }
      toolbar={
        <WorkflowCardToolbar
          disabled={isDisabled}
          locked={isLocked}
          onToggleDisabled={() => updateNodeData(id, { disabled: !isDisabled })}
          onToggleLocked={() => toggleNodesLocked([id], !isDirectlyLocked)}
          onDuplicate={() => duplicateNode(id)}
          onExecute={() => executeWorkflowToNode(id)}
        >
          {isEditingLabel ? (
            <input
              ref={labelInputRef}
              className="node-v2-appendix-label-input"
              aria-label="节点名称"
              value={labelDraft}
              onChange={(event) => setLabelDraft(event.target.value)}
              onBlur={commitLabel}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter' || event.key === 'Escape') {
                  event.preventDefault();
                  restoreLabelFocusRef.current = true;
                  if (event.key === 'Enter') commitLabel();
                  else setIsEditingLabel(false);
                }
              }}
              onMouseDown={(event) => event.stopPropagation()}
            />
          ) : (
            <button
              ref={labelButtonRef}
              type="button"
              className="node-v2-appendix-label nodrag"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={startEditing}
              title="点击重命名"
            >
              <span className="node-v2-appendix-type-icon" style={{ color: nodeColor }}>
                <WorkflowNodeIcon name={def.icon} size={14} />
              </span>
              <span className="node-v2-appendix-label-text">{displayLabel}</span>
            </button>
          )}
        </WorkflowCardToolbar>
      }
      resizer={
        <NodeResizer
          isVisible={selected && !isLocked}
          minWidth={minSize.w}
          minHeight={minSize.h}
          onResizeEnd={(_, params) => {
            if (!snapToGridEnabled) return;
            const gridSize = 28;
            setNodeSize(id, {
              width: Math.max(minSize.w, Math.round(params.width / gridSize) * gridSize),
              height: Math.max(minSize.h, Math.round(params.height / gridSize) * gridSize),
            });
            useWorkflowStore.setState((state) => ({
              nodes: state.nodes.map((node) =>
                node.id === id
                  ? {
                      ...node,
                      position: {
                        x: Math.round(params.x / gridSize) * gridSize,
                        y: Math.round(params.y / gridSize) * gridSize,
                      },
                    }
                  : node,
              ),
              hasUnsavedChanges: true,
            }));
          }}
          lineStyle={{ borderColor: nodeColor, borderWidth: 1, borderStyle: 'dashed', opacity: 0.3 }}
          handleStyle={{
            width: 14,
            height: 14,
            borderRadius: 'var(--ui-radius-small)',
            backgroundColor: nodeColor,
            border: '2px solid var(--color-bg-primary)',
            boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
          }}
        />
      }
    >
      <NodeContent
        type={type}
        data={data}
        nodeId={id}
        def={def}
        updateNodeData={updateNodeData}
        outputs={nodeOutputs}
        showBottomBorder={false}
        connectedInputCount={0}
      />
    </WorkflowCardPresentation>
  );
}
