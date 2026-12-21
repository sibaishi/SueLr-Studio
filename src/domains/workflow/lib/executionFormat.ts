import type { WorkflowExecutionSummary } from '@/shared/workflow/execution-progress';

export function hasPartialFailure(
  summary?: Pick<WorkflowExecutionSummary, 'successCount' | 'failCount' | 'cancelled'> | null,
) {
  return Boolean(summary && !summary.cancelled && summary.successCount > 0 && summary.failCount > 0);
}

export function getExecutionStatusLabel(
  isExecuting: boolean,
  lastExecutionStatus: 'success' | 'error' | null,
  summary?: WorkflowExecutionSummary | null,
) {
  if (isExecuting) return '运行中';
  if (summary?.cancelled) return '已停止';
  if (hasPartialFailure(summary)) return '部分失败';
  if (lastExecutionStatus === 'success') return '已完成';
  if (lastExecutionStatus === 'error') return '运行失败';
  return '未运行';
}

export function formatExecutionStepOutcomes(
  summary: Pick<WorkflowExecutionSummary, 'successCount' | 'failCount' | 'totalSteps'>,
) {
  const { successCount, failCount, totalSteps } = summary;
  const unfinished = (totalSteps ?? 0) - successCount - failCount;
  return [
    `成功 ${successCount} 步`,
    `失败 ${failCount} 步`,
    ...(unfinished > 0 ? [`未完成 ${unfinished} 步`] : []),
  ].join(' · ');
}

export function formatDurationSeconds(durationMs?: number | null) {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs)) return '';
  return `${(durationMs / 1000).toFixed(2)} 秒`;
}
