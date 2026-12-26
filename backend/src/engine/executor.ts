import { WORKFLOW_SSE_EVENTS } from '../platform/logging/workflow-events.ts';
import { normalizeConcurrencyConfig } from '../platform/runtime/concurrency.ts';
import { getRequiredInputs, isExecutableNodeType } from './contracts/node-registry.ts';
import {
  collectInputs,
  failWorkflowAtNode,
  getNodeDisplayName,
  topoSort,
  validateWorkflow,
} from './executor-helpers.ts';
import { materializeContentForOutput } from './helpers/saveHelper.ts';
import { NODE_EXECUTORS } from './nodes/index.ts';
import type { ProgressCallback, RuntimeApiConfig, WorkflowNode } from './nodes/types.ts';

type WorkflowEdge = {
  id?: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
};

type Workflow = {
  nodes?: WorkflowNode[];
  edges?: WorkflowEdge[];
  cachedNodeOutputs?: Record<string, Record<string, unknown>>;
  [key: string]: unknown;
};

type WorkflowOutputs = Record<string, Record<string, unknown> | undefined>;
type SendSSE = (event: string, data: Record<string, unknown>) => unknown;
type NodeExecutor = (
  node: WorkflowNode,
  inputs: Record<string, unknown>,
  apiConfig: RuntimeApiConfig,
  progress: ProgressCallback,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

type ExecutionContext = {
  publishNodeOutputs?: (result: Record<string, unknown>) => Promise<Record<string, unknown>>;
  getNodeLogOutputs?: (
    result: Record<string, unknown>,
    context: { node: WorkflowNode; nodes: WorkflowNode[]; workflow: Workflow },
  ) => unknown;
};

type WorkflowError = Error & {
  workflowTerminated?: boolean;
  nodeErrorAlreadySent?: boolean;
};

function hasNonEmptyOutputPayload(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0 && value.some((item) => hasNonEmptyOutputPayload(item));
  return true;
}

function hasInlineMediaPayload(value: unknown): boolean {
  if (typeof value === 'string') return /^data:(?:image|video|audio)\//i.test(value);
  if (Array.isArray(value)) return value.some((item) => hasInlineMediaPayload(item));
  return false;
}

function extractAiRawPayload(rawResult: Record<string, unknown>): unknown {
  if (hasNonEmptyOutputPayload(rawResult.result)) return rawResult.result;
  if (hasNonEmptyOutputPayload(rawResult.images)) return rawResult.images;
  if (hasNonEmptyOutputPayload(rawResult.video)) return rawResult.video;
  if (hasNonEmptyOutputPayload(rawResult.response)) return rawResult.response;
  return undefined;
}

export async function executeWorkflow(
  workflow: Workflow,
  apiConfig: RuntimeApiConfig,
  sendSSE: SendSSE,
  executionContext: ExecutionContext = {},
): Promise<void> {
  const nodes = workflow.nodes || [];
  const edges = workflow.edges || [];
  const parentAbortSignal = apiConfig?.abortSignal;
  const runAbortController = new AbortController();
  const onParentAbort = () => runAbortController.abort(parentAbortSignal?.reason);
  if (parentAbortSignal?.aborted) {
    runAbortController.abort(parentAbortSignal.reason);
  } else {
    parentAbortSignal?.addEventListener('abort', onParentAbort, { once: true });
  }
  const abortSignal = runAbortController.signal;
  const effectiveApiConfig: RuntimeApiConfig = {
    ...apiConfig,
    abortSignal,
  };
  const workflowExecution =
    apiConfig?.workflowExecution && typeof apiConfig.workflowExecution === 'object'
      ? (apiConfig.workflowExecution as { enabled?: unknown; maxConcurrency?: unknown })
      : undefined;
  const workflowConcurrency = normalizeConcurrencyConfig(workflowExecution);

  if (!nodes || nodes.length === 0) {
    sendSSE(WORKFLOW_SSE_EVENTS.VALIDATION_FAILED, { error: '工作流中没有节点' });
    return;
  }

  const executableNodes = nodes.filter((node) => isExecutableNodeType(String(node.type || '')) && !node.data?.disabled);
  const executableNodeIds = new Set(executableNodes.map((node) => String(node.id || '')));
  const executableNodeTypeById = new Map(
    executableNodes.map((node) => [String(node.id || ''), String(node.type || '')]),
  );
  const executableEdges = edges.filter(
    (edge) => executableNodeIds.has(edge.source) && executableNodeIds.has(edge.target),
  );

  if (executableNodes.length === 0) {
    sendSSE(WORKFLOW_SSE_EVENTS.VALIDATION_FAILED, { error: '工作流中没有可执行节点' });
    return;
  }

  try {
    validateWorkflow(executableNodes, executableEdges, new Set(Object.keys(NODE_EXECUTORS)));
  } catch (error) {
    sendSSE(WORKFLOW_SSE_EVENTS.VALIDATION_FAILED, { error: error instanceof Error ? error.message : String(error) });
    return;
  }

  let sorted: WorkflowNode[];
  try {
    sorted = topoSort(executableNodes, executableEdges);
  } catch (error) {
    sendSSE(WORKFLOW_SSE_EVENTS.VALIDATION_FAILED, { error: error instanceof Error ? error.message : String(error) });
    return;
  }

  const outputs: WorkflowOutputs = {};
  const failedNodeErrors: Record<string, string> = {};
  const reexecutedNodeIds = new Set<string>();
  const startTime = Date.now();
  let successCount = 0;
  let failCount = 0;
  const sortedIndexByNodeId = new Map(sorted.map((node, index) => [String(node.id || ''), index]));

  const runNode = async (node: WorkflowNode, index: number, total: number): Promise<Record<string, unknown>> => {
    if (abortSignal?.aborted) {
      throw new Error('工作流已手动停止');
    }

    const nodeId = String(node.id || '');
    const cachedOutput = workflow.cachedNodeOutputs?.[nodeId];
    const hasReexecutedUpstream = executableEdges.some(
      (edge) => edge.target === nodeId && reexecutedNodeIds.has(edge.source),
    );
    if (cachedOutput && typeof cachedOutput === 'object' && !Array.isArray(cachedOutput) && !hasReexecutedUpstream) {
      outputs[nodeId] = cachedOutput;
      successCount += 1;
      sendSSE(WORKFLOW_SSE_EVENTS.NODE_COMPLETED, {
        nodeId: node.id,
        nodeType: node.type,
        index,
        total,
        outputs: cachedOutput,
        ...(executionContext.getNodeLogOutputs
          ? {
              logOutputs: executionContext.getNodeLogOutputs(cachedOutput, {
                node,
                nodes: executableNodes,
                workflow,
              }),
            }
          : {}),
        duration: 0,
        cached: true,
      });
      return cachedOutput;
    }

    reexecutedNodeIds.add(nodeId);

    const executor = (NODE_EXECUTORS as Record<string, NodeExecutor | undefined>)[String(node.type || '')];
    const nodeLabel = getNodeDisplayName(node, executableNodes);
    const nodeStartTime = Date.now();

    if (!executor) {
      failCount += 1;
      failedNodeErrors[String(node.id || '')] = `${nodeLabel} 暂未实现`;
      failWorkflowAtNode({
        node,
        nodes: executableNodes,
        index,
        total,
        error: `${nodeLabel} 暂未实现`,
        sendSSE,
      });
    }

    sendSSE(WORKFLOW_SSE_EVENTS.NODE_STARTED, {
      nodeId: node.id,
      nodeType: node.type,
      index,
      total,
    });

    try {
      const inputs = collectInputs(node, executableEdges, outputs, executableNodes);
      const requiredInputs = getRequiredInputs(String(node.type || ''));
      const missingInputs = requiredInputs.filter((key) => {
        const value = inputs[key];
        return value === undefined || value === null || value === '';
      });

      if (missingInputs.length > 0) {
        failCount += 1;
        failedNodeErrors[String(node.id || '')] = `${nodeLabel} 缺少必填输入: ${missingInputs.join(', ')}`;
        failWorkflowAtNode({
          node,
          nodes: executableNodes,
          index,
          total,
          error: `${nodeLabel} 缺少必填输入: ${missingInputs.join(', ')}`,
          sendSSE,
        });
      }

      const sendProgress: NonNullable<ProgressCallback> = (message, data) => {
        sendSSE(WORKFLOW_SSE_EVENTS.NODE_PROGRESS, {
          nodeId: node.id,
          progress: -1,
          message,
          ...data,
        });
      };
      const rawResult = await executor(node, inputs, effectiveApiConfig, sendProgress);

      let result = rawResult;
      const hasEnabledDownstreamIo = executableEdges.some(
        (edge) => edge.source === nodeId && executableNodeTypeById.get(edge.target) === 'io',
      );
      if (String(node.type || '') === 'ai') {
        const rawPayload = extractAiRawPayload(rawResult);
        // Inline media (image/audio/video data URLs) must always be materialized to durable /api/outputs/...
        // even when a downstream IO node exists; otherwise publishNodeOutputs turns them into ephemeral
        // /api/runtime/workflows/<runId>/... URLs that get deleted on the next run and corrupt AI version history.
        // saveHelper reuses existing /api/outputs/... files in-place so downstream IO will not double-save.
        const shouldMaterialize =
          rawPayload !== undefined && (!hasEnabledDownstreamIo || hasInlineMediaPayload(rawPayload));
        if (shouldMaterialize) {
          sendProgress('正在保存生成结果…', { nodeProgress: { phase: 'saving' } });
          const saved = await materializeContentForOutput(rawPayload, {
            prefix: 'ai',
            scope: effectiveApiConfig.scope,
            generationRecords: effectiveApiConfig.generationRecords,
          });
          const materializedContent = saved.content ?? rawPayload;
          result = {
            ...rawResult,
            result: materializedContent,
            ...(Array.isArray(rawResult.images) && Array.isArray(materializedContent)
              ? { images: materializedContent }
              : {}),
            ...(typeof rawResult.video === 'string' && typeof materializedContent === 'string'
              ? { video: materializedContent }
              : {}),
            ...(typeof rawResult.response === 'string' && typeof materializedContent === 'string'
              ? { response: materializedContent }
              : {}),
            savedFiles: saved.savedFiles,
            savedPaths: saved.savedPaths || [],
          };
        }
      }

      const published = executionContext.publishNodeOutputs
        ? await executionContext.publishNodeOutputs(result)
        : result;
      outputs[String(node.id || '')] = result;
      successCount += 1;

      sendSSE(WORKFLOW_SSE_EVENTS.NODE_COMPLETED, {
        nodeId: node.id,
        outputs: published,
        logOutputs: executionContext.getNodeLogOutputs
          ? executionContext.getNodeLogOutputs(result, {
              node,
              nodes: executableNodes,
              workflow,
            })
          : result,
        duration: Date.now() - nodeStartTime,
      });

      return result;
    } catch (error) {
      const workflowError = error as WorkflowError;
      const message = workflowError.message || `${nodeLabel} 执行失败`;
      if (!workflowError.workflowTerminated) {
        failCount += 1;
      }
      failedNodeErrors[String(node.id || '')] = message;
      if (!workflowError.nodeErrorAlreadySent) {
        sendSSE(WORKFLOW_SSE_EVENTS.NODE_FAILED, {
          nodeId: node.id,
          error: message,
          ...(abortSignal.aborted ? { interrupted: true } : {}),
        });
      }
      throw error;
    }
  };

  const nodesById = new Map(sorted.map((node) => [String(node.id || ''), node]));
  const pendingNodeIds = new Set(nodesById.keys());
  const running = new Map<string, Promise<{ nodeId: string; status: 'fulfilled' | 'rejected'; error?: unknown }>>();
  const completedNodeIds = new Set<string>();
  let firstError: unknown = null;

  const startReadyOperations = () => {
    if (firstError) return;

    for (const nodeId of [...pendingNodeIds]) {
      if (running.size >= workflowConcurrency.maxConcurrency) return;
      const node = nodesById.get(nodeId);
      if (!node) continue;
      const waitingForUpstream = executableEdges.some(
        (edge) => edge.target === nodeId && !completedNodeIds.has(edge.source),
      );
      if (waitingForUpstream) continue;

      pendingNodeIds.delete(nodeId);
      const promise = runNode(node, sortedIndexByNodeId.get(nodeId) ?? 0, sorted.length)
        .then(() => ({ nodeId, status: 'fulfilled' as const }))
        .catch((error: unknown) => ({ nodeId, status: 'rejected' as const, error }));
      running.set(nodeId, promise);
    }
  };

  try {
    while (pendingNodeIds.size > 0 || running.size > 0) {
      startReadyOperations();

      if (running.size === 0) {
        if (firstError) throw firstError;
        const blockedNodeId = pendingNodeIds.values().next().value;
        const blockedNode = blockedNodeId ? nodesById.get(blockedNodeId) : undefined;
        throw new Error(
          `Workflow execution could not resolve dependencies for node: ${blockedNode?.id || blockedNodeId}`,
        );
      }

      const settled = await Promise.race(running.values());
      running.delete(settled.nodeId);
      if (settled.status === 'rejected') {
        if (!firstError) {
          firstError = settled.error;
          if (!runAbortController.signal.aborted) {
            runAbortController.abort(settled.error);
          }
        }
      } else {
        completedNodeIds.add(settled.nodeId);
      }
    }

    if (firstError) throw firstError;
  } finally {
    parentAbortSignal?.removeEventListener('abort', onParentAbort);
  }

  sendSSE(WORKFLOW_SSE_EVENTS.RUN_COMPLETED, {
    totalDuration: Date.now() - startTime,
    successCount,
    failCount,
  });
}
