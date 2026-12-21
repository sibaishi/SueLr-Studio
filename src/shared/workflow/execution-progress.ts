const WORKFLOW_PROGRESS_PHASES = [
  'preparing',
  'receiving',
  'searching',
  'submitting',
  'waiting',
  'generating',
  'retrieving',
  'saving',
  'displaying',
] as const;

export type WorkflowProgressPhase = (typeof WORKFLOW_PROGRESS_PHASES)[number];

export type WorkflowNodeProgress =
  { phase: WorkflowProgressPhase; percent?: number } | { phase: 'batch'; completed: number; total: number };

export type WorkflowProgressHandler = (
  message: string,
  data?: Record<string, unknown> & { nodeProgress?: WorkflowNodeProgress },
) => void;

export type WorkflowExecutionSummary = {
  successCount: number;
  failCount: number;
  totalDuration: number;
  totalSteps?: number;
  cancelled?: boolean;
};

export function updateNodeRunProgress(
  previous: WorkflowNodeProgress | undefined,
  incoming: WorkflowNodeProgress,
): WorkflowNodeProgress | undefined {
  if (incoming.phase !== 'batch' && !WORKFLOW_PROGRESS_PHASES.includes(incoming.phase)) return previous;

  if (incoming.phase === 'batch') {
    const { completed, total } = incoming;
    if (!Number.isInteger(total) || total <= 0 || !Number.isInteger(completed) || completed < 0 || completed > total) {
      return previous;
    }
    if (previous?.phase === 'batch' && previous.total === total && previous.completed >= completed) return previous;
    return { phase: 'batch', completed, total };
  }

  const { phase, percent } = incoming;
  if (typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100) {
    if (previous?.phase === phase && previous.percent !== undefined && previous.percent >= percent) return previous;
    return { phase, percent };
  }

  // Polling emits a wait message on each attempt. It does not restart generation.
  if (previous?.phase === phase) return previous;
  if (phase === 'waiting' && (previous?.phase === 'generating' || previous?.phase === 'batch')) return previous;
  return { phase };
}
