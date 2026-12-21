import { useEffect, useState } from 'react';
import { NODE_PROGRESS_LABELS } from '@/domains/workflow/lib/nodeRunProgress';
import type { WorkflowNodeProgress as Progress } from '@/shared/workflow/execution-progress';
import './node.css';

function WorkflowNodeElapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  return (
    <time className="node-run-progress__elapsed" dateTime={`PT${seconds}S`}>
      已用 {seconds} 秒
    </time>
  );
}

export function WorkflowNodeProgress({ progress, startedAt }: { progress?: Progress; startedAt?: number }) {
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
      <div className="node-run-progress__message">
        <span className="node-run-progress__phase" role="status" title={label}>
          {label}
        </span>
        {startedAt !== undefined && <WorkflowNodeElapsed startedAt={startedAt} />}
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
      <div className="node-run-progress__value" aria-hidden="true">
        {value}
      </div>
    </div>
  );
}
