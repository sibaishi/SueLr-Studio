import { NodeResizer, useUpdateNodeInternals } from '@xyflow/react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getNodeDef, getNodeDefaultSize } from '@/domains/workflow/lib/constants';
import { formatDurationSeconds } from '@/domains/workflow/lib/executionFormat';
import { resolveWorkflowConnections } from '@/domains/workflow/lib/executionGraph';
import { readIoNodeFiles } from '@/domains/workflow/lib/ioNodeFiles';
import {
  getNodeVisualMeta,
  normalizeSelectedOutputIndices,
  resolveAiRuntimeMode,
} from '@/domains/workflow/lib/nodeModality';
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

const IMAGE_TASK_SHORT_BADGE: Record<string, string> = {
  inpaint: '重绘',
  erase: '消除',
  outpaint: '扩图',
  upscale: '放大',
  'remove-bg': '抠图',
  relight: '打光',
  decompose: '拆层',
  'multi-view': '视角',
  'scene-swap': '换景',
  'face-edit': '人脸',
};

function resolveIconName(type: 'ai' | 'io', kind: string | null): string {
  if (!kind || kind === 'mixed') return type === 'ai' ? 'bot' : 'layers';
  return type === 'ai' ? `ai-${kind}` : kind;
}

function formatCompactCharCount(length: number): string {
  if (length >= 1000) return `${(length / 1000).toFixed(1)}k 字`;
  return `${length} 字`;
}

function extractModelShortName(rawModel: unknown): string {
  if (typeof rawModel !== 'string') return '';
  const trimmed = rawModel.trim();
  if (!trimmed) return '';
  const separator = trimmed.indexOf('::');
  const bare = separator >= 0 ? trimmed.slice(separator + 2) : trimmed;
  const slash = bare.lastIndexOf('/');
  return slash >= 0 ? bare.slice(slash + 1) : bare;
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
  const hasUpstream = useWorkflowStore((state) =>
    type === 'io'
      ? resolveWorkflowConnections(state.nodes, state.edges).some(
          (edge) => edge.target === id && (edge.targetHandle === 'input' || !edge.targetHandle),
        )
      : false,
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

  const visualMeta = useMemo(() => getNodeVisualMeta(type, data), [type, data]);
  const iconName = resolveIconName(type, visualMeta.kind);
  const defaultLabel = visualMeta.defaultLabel || def?.label || fallbackLabel;
  const customLabel = typeof data.label === 'string' ? data.label : '';
  const displayLabel = customLabel || defaultLabel;
  const [isEditingLabel, setIsEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState('');
  const labelInputRef = useRef<HTMLInputElement>(null);
  const labelButtonRef = useRef<HTMLButtonElement>(null);
  const restoreLabelFocusRef = useRef(false);

  const headerMetaBadge = useMemo(() => {
    if (type === 'ai') {
      const runtimeMode = resolveAiRuntimeMode(data);
      if (!runtimeMode) return '待选型';
      const rawResult = (nodeOutputs as Record<string, unknown> | undefined)?.result ?? nodeOutputs?.images;
      if (Array.isArray(rawResult) && rawResult.length > 1) {
        const subset = normalizeSelectedOutputIndices(data.selectedOutputIndices, rawResult.length);
        if (subset) return `传 ${subset.length}/${rawResult.length}`;
      }
      if (runtimeMode === 'image') {
        const task = typeof data.imageTaskMode === 'string' ? data.imageTaskMode : 'generate';
        if (task !== 'generate' && IMAGE_TASK_SHORT_BADGE[task]) {
          return IMAGE_TASK_SHORT_BADGE[task];
        }
      }
      if (data.batchMode === true) return '批量';
      const modelShort = extractModelShortName(data.model);
      if (modelShort) return modelShort;
      return visualMeta.typeBadge;
    }

    if (hasUpstream) return '上游';
    if (visualMeta.kind === 'mixed') return '混合';
    if (visualMeta.kind === 'text') {
      const len = String(data.text || '').trim().length;
      return len > 0 ? formatCompactCharCount(len) : '文本';
    }
    if (visualMeta.kind === 'image' || visualMeta.kind === 'video' || visualMeta.kind === 'audio') {
      const count = readIoNodeFiles(data).filter((file) => !Array.isArray(file.content) && file.src.trim()).length;
      if (count > 0) {
        const unit = visualMeta.kind === 'image' ? '张' : visualMeta.kind === 'video' ? '段' : '条';
        return `${count} ${unit}`;
      }
      return visualMeta.typeBadge;
    }
    return '待输入';
  }, [data, hasUpstream, nodeOutputs, type, visualMeta.kind, visualMeta.typeBadge]);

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
  }, [id, isLocked, parentId, type, data.mode, data.ioKind, updateNodeInternals]);

  if (!def) return null;

  const nodeColor = visualMeta.color || def.color || fallbackColor;
  const className = [
    'flow-node-v2 group',
    `flow-node-v2--${type}`,
    visualMeta.kind ? `flow-node-v2--kind-${visualMeta.kind}` : 'flow-node-v2--untyped',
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
      header={
        <div className="node-v2-card-header" data-node-role={type} data-kind={visualMeta.kind ?? 'untyped'}>
          <span className="node-v2-card-header__badge" aria-hidden="true">
            <WorkflowNodeIcon name={iconName} size={13} />
          </span>
          <span className="node-v2-card-header__title" title={displayLabel}>
            {displayLabel}
          </span>
          <span className="node-v2-card-header__meta" title={headerMetaBadge}>
            {headerMetaBadge}
          </span>
        </div>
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
                <WorkflowNodeIcon name={iconName} size={14} />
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
