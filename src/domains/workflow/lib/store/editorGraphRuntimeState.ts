import type { WorkflowState } from '@/domains/workflow/lib/store/types';

type WorkflowRuntimeState = Pick<
  WorkflowState,
  | 'nodeExecStatus'
  | 'nodeExecutionTime'
  | 'nodeExecutionStartedAt'
  | 'nodeExecutionActiveCounts'
  | 'nodeExecutionStartedCounts'
  | 'nodeExecutionCompletedCounts'
  | 'nodeRunProgress'
  | 'nodeExecutionExpectedCounts'
  | 'nodeErrors'
  | 'nodeWarnings'
  | 'nodeOutputs'
  | 'nodeInputSignatures'
  | 'nodeOutputHistory'
  | 'aiResultOutputs'
>;

export function clearRemovedNodeRuntimeState(state: WorkflowRuntimeState, removedIds: Iterable<string>) {
  const nodeExecStatus = { ...state.nodeExecStatus };
  const nodeExecutionTime = { ...state.nodeExecutionTime };
  const nodeExecutionStartedAt = { ...state.nodeExecutionStartedAt };
  const nodeExecutionActiveCounts = { ...state.nodeExecutionActiveCounts };
  const nodeExecutionStartedCounts = { ...state.nodeExecutionStartedCounts };
  const nodeExecutionCompletedCounts = { ...state.nodeExecutionCompletedCounts };
  const nodeRunProgress = { ...state.nodeRunProgress };
  const nodeExecutionExpectedCounts = { ...state.nodeExecutionExpectedCounts };
  const nodeErrors = { ...state.nodeErrors };
  const nodeWarnings = { ...state.nodeWarnings };
  const nodeOutputs = { ...state.nodeOutputs };
  const nodeInputSignatures = { ...state.nodeInputSignatures };
  const nodeOutputHistory = { ...state.nodeOutputHistory };
  const aiResultOutputs = { ...state.aiResultOutputs };

  for (const id of removedIds) {
    delete nodeExecStatus[id];
    delete nodeExecutionTime[id];
    delete nodeExecutionStartedAt[id];
    delete nodeExecutionActiveCounts[id];
    delete nodeExecutionStartedCounts[id];
    delete nodeExecutionCompletedCounts[id];
    delete nodeRunProgress[id];
    delete nodeExecutionExpectedCounts[id];
    delete nodeErrors[id];
    delete nodeWarnings[id];
    delete nodeOutputs[id];
    delete nodeInputSignatures[id];
    delete nodeOutputHistory[id];
    delete aiResultOutputs[id];
  }

  return {
    nodeExecStatus,
    nodeExecutionTime,
    nodeExecutionStartedAt,
    nodeExecutionActiveCounts,
    nodeExecutionStartedCounts,
    nodeExecutionCompletedCounts,
    nodeRunProgress,
    nodeExecutionExpectedCounts,
    nodeErrors,
    nodeWarnings,
    nodeOutputs,
    nodeInputSignatures,
    nodeOutputHistory,
    aiResultOutputs,
  };
}
