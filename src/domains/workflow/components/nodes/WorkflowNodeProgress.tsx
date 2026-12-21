import { NODE_PROGRESS_LABELS } from '@/domains/workflow/lib/nodeRunProgress';
import type { WorkflowNodeProgress as Progress } from '@/shared/workflow/execution-progress';
import './node.css';

export function WorkflowNodeProgress({ progress }: { progress?: Progress }) {
  const label = NODE_PROGRESS_LABELS[progress?.phase ?? 'preparing'];
  const percent = progress?.phase === 'batch' ? (100 * progress.completed) / progress.total : progress?.percent;
  const value =
    progress?.phase === 'batch'
      ? `${progress.completed}/${progress.total} 项`
      : percent === undefined
        ? undefined
        : `${percent}%`;

  return (
    <div className="node-run-progress">
      <div className="node-run-progress__message" role="status">
        <span>{label}</span>
        {value && <span>{value}</span>}
      </div>
      <div
        className="node-run-progress__track"
        role="progressbar"
        aria-label={label}
        aria-valuenow={percent}
        aria-valuetext={value}
      >
        <span
          className="node-run-progress__bar"
          data-indeterminate={percent === undefined || undefined}
          style={percent === undefined ? undefined : { width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
