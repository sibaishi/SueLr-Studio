import { Play } from '@phosphor-icons/react';
import { Position } from '@xyflow/react';
import type { ComponentProps, ReactNode } from 'react';
import { NodeAppendix } from '@/shared/ui/NodeAppendix';
import { WorkflowNodeHandle, WorkflowNodeStatus, WorkflowNodeSurface } from './WorkflowNodePrimitives';
import { selectionActions, WorkflowNodeToolbar } from './WorkflowNodeToolbar';
import './node-v2.css';

/** The current AI/IO structure, shared by the editor and the isolated catalogue. */
export function WorkflowCardPresentation({
  toolbar,
  header,
  resizer,
  children,
  warning,
  error,
  duration,
  status = 'idle',
  disabled,
  isConnectable = false,
  className = '',
  ...props
}: Omit<ComponentProps<typeof WorkflowNodeSurface>, 'variant' | 'warning'> & {
  toolbar: ReactNode;
  header?: ReactNode;
  resizer?: ReactNode;
  warning?: string;
  error?: string;
  duration?: string;
  isConnectable?: boolean;
}) {
  return (
    <WorkflowNodeSurface
      {...props}
      variant="card"
      status={status}
      disabled={disabled}
      warning={Boolean(warning) && status !== 'error'}
      className={`flow-node-v2 group ${className}`}
    >
      {props.selected && toolbar}
      {(disabled || warning || status !== 'idle') && (
        <NodeAppendix position="bottom" className="workflow-status-appendix">
          <WorkflowNodeStatus status={status} disabled={disabled} warning={warning} error={error} duration={duration} />
        </NodeAppendix>
      )}
      {resizer}
      <WorkflowNodeHandle
        type="target"
        position={Position.Left}
        id="input"
        aria-label="输入端口：输入"
        isConnectable={isConnectable}
        style={{ left: -6, top: '50%', transform: 'translateY(-50%)' }}
      />
      <WorkflowNodeHandle
        type="source"
        position={Position.Right}
        id="result"
        aria-label="输出端口：结果"
        isConnectable={isConnectable}
        style={{ right: -6, top: '50%', transform: 'translateY(-50%)' }}
      />
      <div className="flow-node-v2__frame">
        {header}
        <div className="flow-node-v2__body">{children}</div>
      </div>
    </WorkflowNodeSurface>
  );
}

export function WorkflowCardToolbar({
  children,
  disabled,
  locked,
  onToggleDisabled,
  onToggleLocked,
  onDuplicate,
  onExecute,
}: {
  children?: ReactNode;
  disabled?: boolean;
  locked?: boolean;
  onToggleDisabled: () => void;
  onToggleLocked: () => void;
  onDuplicate: () => void;
  onExecute: () => void;
}) {
  return (
    <WorkflowNodeToolbar
      label="节点操作"
      actions={[
        ...selectionActions({ disabled, locked, onToggleDisabled, onToggleLocked, onDuplicate }),
        { label: '执行到此节点', icon: <Play size={15} />, run: onExecute, primary: true },
      ]}
    >
      {children}
    </WorkflowNodeToolbar>
  );
}
