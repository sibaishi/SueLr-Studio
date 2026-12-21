import type { WorkflowProgressHandler } from '../../../../src/shared/workflow/execution-progress.ts';
import type { VideoResultTask } from '../../platform/ai/video/types.ts';
import type { GenerationRecords } from '../../platform/media/output-generation.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';

export type NodeData = Record<string, unknown>;

export type WorkflowNode = {
  data?: NodeData;
  id?: string;
  type?: string;
  [key: string]: unknown;
};

export type NodeInputs = Record<string, unknown>;

export type RuntimeApiConfig = Record<string, unknown> & {
  abortSignal?: AbortSignal;
  apiKey?: string;
  base?: string;
  baseUrl?: string;
  configId?: string;
  configs?: RuntimeApiConfig[];
  generationNodeId?: string;
  generationRecords?: GenerationRecords;
  generationWorkflowId?: string;
  persistGeneratedOutputs?: boolean;
  projectModels?: unknown[];
  providerConfig?: Record<string, unknown>;
  recordVideoRecovery?: (task: VideoResultTask & { nodeId: string; model: string; configId?: string }) => void;
  runId?: string;
  scope?: RequestScope;
  workflowExecution?: unknown;
};

export type ProgressCallback = WorkflowProgressHandler | undefined;
