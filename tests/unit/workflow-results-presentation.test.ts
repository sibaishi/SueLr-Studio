import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkflowNodeProgress } from '@/domains/workflow/components/nodes/WorkflowNodeProgress';
import { formatExecutionStepOutcomes, getExecutionStatusLabel } from '@/domains/workflow/lib/executionFormat';
import { buildReadableLogs, ResultsPanelView } from '@/domains/workflow/components/ResultsPresentation';
import type { ExecutionLogEntry } from '@/domains/workflow/lib/store/types';

describe('结果记录归并', () => {
  it('折叠节点进度时保留错误正文、诊断和完整时间范围', () => {
    const logs: ExecutionLogEntry[] = [
      { id: 'start', timestamp: 1, level: 'info', message: '开始执行' },
      { id: 'node-start', timestamp: 2, level: 'info', message: '正在请求', nodeId: 'ai' },
      { id: 'failure', timestamp: 3, level: 'error', message: '模型请求失败', nodeId: 'ai', details: '超时诊断' },
      { id: 'cleanup', timestamp: 4, level: 'info', message: '清理结束', nodeId: 'ai' },
      { id: 'end', timestamp: 5, level: 'error', message: '执行失败' },
    ];
    const snapshot = structuredClone(logs);
    const readable = buildReadableLogs(logs);
    expect(readable.map((entry) => entry.message)).toEqual(['开始执行', '模型请求失败', '执行失败']);
    expect(readable[1]).toMatchObject({ count: 3, compactedCount: 2, startedAt: 2, endedAt: 4 });
    expect(readable[1].detailSource?.details).toBe('超时诊断');
    expect(logs).toEqual(snapshot);
  });

  it('按节点隔离进度，保留流程边界及独立错误', () => {
    const readable = buildReadableLogs([
      { id: 'start', timestamp: 1, level: 'info', message: '开始执行' },
      { id: 'a', timestamp: 2, level: 'success', message: '图片已生成', nodeId: 'image' },
      { id: 'heartbeat', timestamp: 3, level: 'info', message: '处理中' },
      { id: 'b', timestamp: 4, level: 'error', message: '输出失败', nodeId: 'output' },
      { id: 'global-error', timestamp: 5, level: 'error', message: '连接中断' },
      { id: 'end', timestamp: 6, level: 'info', message: '执行结束' },
    ]);
    expect(readable.map((entry) => entry.message)).toEqual([
      '开始执行',
      '图片已生成',
      '输出失败',
      '连接中断',
      '执行结束',
    ]);
  });
});

describe('工作流进度显示', () => {
  it('只在节点有可量化进度时显示数值', () => {
    const renderProgress = (progress: Parameters<typeof WorkflowNodeProgress>[0]['progress']) =>
      renderToStaticMarkup(createElement(WorkflowNodeProgress, { progress }));
    expect(renderProgress({ phase: 'waiting' })).toContain('等待生成');
    expect(renderProgress({ phase: 'waiting' })).not.toContain('aria-valuenow');
    expect(renderProgress({ phase: 'generating', percent: 0 })).toContain('aria-valuetext="0%"');
    expect(renderProgress({ phase: 'batch', completed: 2, total: 5 })).toContain('aria-valuetext="2/5 项"');
  });

  it('在结果栏显示正在运行的节点、完成步数和部分失败明细', () => {
    const renderPanel = (props: Partial<Parameters<typeof ResultsPanelView>[0]>) => renderToStaticMarkup(
      createElement(ResultsPanelView, {
        tab: 'results', onTabChange: () => {}, status: '运行中', duration: '暂无记录',
        tone: 'accent', logsLabel: '记录', children: null, ...props,
      }),
    );
    const running = renderPanel({ stepProgress: '1/4 步', summaryDetail: '正在运行 · 生成视频' });
    expect(running).toContain('正在运行 · 生成视频');
    expect(running).toContain('1/4 步');

    const summary = { successCount: 1, failCount: 1, totalSteps: 4, totalDuration: 500 };
    const partial = renderPanel({
      status: getExecutionStatusLabel(false, 'error', summary),
      summaryDetail: formatExecutionStepOutcomes(summary),
    });
    expect(partial).toContain('部分失败');
    expect(partial).toContain('成功 1 步 · 失败 1 步 · 未完成 2 步');
    expect(getExecutionStatusLabel(false, 'error', { ...summary, successCount: 0 })).toBe('运行失败');
    expect(getExecutionStatusLabel(false, 'error', { ...summary, cancelled: true })).toBe('已停止');
  });
});
