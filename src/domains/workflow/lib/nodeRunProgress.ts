import type { WorkflowProgressPhase } from '@/shared/workflow/execution-progress';

export const NODE_PROGRESS_LABELS: Record<WorkflowProgressPhase | 'batch', string> = {
  preparing: '准备中',
  receiving: '接收输入',
  searching: '搜索网页',
  submitting: '提交任务',
  waiting: '等待生成',
  generating: '生成中',
  batch: '批量生成',
  retrieving: '取回结果',
  saving: '保存结果',
  displaying: '整理结果',
};
