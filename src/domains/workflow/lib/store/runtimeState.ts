import type { ExecutionLogEntry, WorkflowDocument } from '@/domains/workflow/lib/store/types';

type NodeExecutionRuntimePatch = Pick<
  WorkflowDocument,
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
  | 'workflowWarningMessage'
>;

export function createClearedNodeExecutionPatch(): NodeExecutionRuntimePatch {
  return {
    nodeExecStatus: {},
    nodeExecutionTime: {},
    nodeExecutionStartedAt: {},
    nodeExecutionActiveCounts: {},
    nodeExecutionStartedCounts: {},
    nodeExecutionCompletedCounts: {},
    nodeRunProgress: {},
    nodeExecutionExpectedCounts: {},
    nodeErrors: {},
    nodeWarnings: {},
    workflowWarningMessage: null,
  };
}

export function createClearedRuntimePatch() {
  return {
    isExecuting: false,
    executionProgress: null,
    executionMessage: null,
    currentRunId: null,
    lastExecutionRunId: null,
    executingNodeId: null,
    lastExecutionStatus: null,
    lastExecutionTime: null,
    lastExecutionError: null,
    lastExecutionSummary: null,
    ...createClearedNodeExecutionPatch(),
    nodeOutputs: {},
    nodeInputSignatures: {},
    nodeOutputHistory: {},
    aiResultOutputs: {},
    executionLogs: [],
  } satisfies Pick<
    WorkflowDocument,
    | 'isExecuting'
    | 'executionProgress'
    | 'executionMessage'
    | 'currentRunId'
    | 'lastExecutionRunId'
    | 'executingNodeId'
    | 'lastExecutionStatus'
    | 'lastExecutionTime'
    | 'lastExecutionError'
    | 'lastExecutionSummary'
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
    | 'executionLogs'
    | 'workflowWarningMessage'
  >;
}

export function createExecutionStartPatch(
  executionMessage: string,
  executionLogs: ExecutionLogEntry[],
  retainedNodeOutputs: Record<string, Record<string, unknown>> = {},
) {
  return {
    executionProgress: null,
    isExecuting: true,
    executionMessage,
    currentRunId: null,
    lastExecutionRunId: null,
    executingNodeId: null,
    ...createClearedNodeExecutionPatch(),
    nodeOutputs: retainedNodeOutputs,
    executionLogs,
    lastExecutionStatus: null,
    lastExecutionTime: null,
    lastExecutionError: null,
    lastExecutionSummary: null,
  } satisfies Partial<WorkflowDocument>;
}
