import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import {
  updateNodeRunProgress,
  type WorkflowNodeProgress,
} from '../../../../src/shared/workflow/execution-progress.ts';
import { ConflictError, NotFoundError } from '../../app/errors/index.ts';
import { isExecutableNodeType } from '../../engine/contracts/node-registry.ts';
import { executeWorkflow } from '../../engine/executor.ts';
import { resolveRuntimeApiConfig } from '../../engine/helpers/apiConfig.ts';
import { recoverVideoResult } from '../../platform/ai/video-service.ts';
import { createLogger } from '../../platform/logging/logger.ts';
import { runWithRequestContext } from '../../platform/logging/request-context.ts';
import { getProcessInstanceId } from '../../platform/logging/runtime-observability.ts';
import { WORKFLOW_SSE_EVENTS } from '../../platform/logging/workflow-events.ts';
import { sanitizeNodeOutputsForLogs } from '../../platform/logging/workflow-log-sanitizer.ts';
import { createWorkflowRunLogger } from '../../platform/logging/workflow-run-logger.ts';
import { decodeInlineWorkflowMedia } from '../../platform/media/workflow-media.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import { getScopedStoragePaths, isResourceVisibleForScope, safeResolveWithin } from '../../platform/storage/index.ts';
import {
  activateWorkflowRuntime,
  retainWorkflowRuntime,
  writeWorkflowRuntimeAsset,
} from '../../platform/storage/workflow-runtime-assets.ts';
import { settingsService } from '../settings/settings.service.ts';
import type { PlainObject } from '../types.ts';
import { workflowsRepository } from '../workflows/workflows.repository.ts';
import {
  collectExecutionOutputUrls,
  type ExecutionHistoryEntry,
  type ExecutionNodeResult,
  listExecutionHistory,
  publicExecutionHistory,
  readExecutionHistory,
  saveExecutionHistory,
  type VideoRecovery,
} from './execution-history.ts';
import { createExecutionSnapshot } from './execution-snapshot.ts';

const logger = createLogger({ module: 'execution-service' });
const RECENT_RUN_TTL_MS = 5 * 60 * 1000;

type ExecutionScopeOptions = {
  scope?: RequestScope;
};

type RunStatus = PlainObject & {
  status: string;
  runId: string;
  workflowId?: string;
  source?: string;
  snapshotVersion?: number;
  finishedAt?: number;
  totalDuration?: number;
  successCount?: number;
  failCount?: number;
  totalSteps?: number;
  error?: string;
};

type ActiveNodeExecution = { startedAt: number; progress: WorkflowNodeProgress };

type RunningExecution = {
  runId: string;
  workflowId: string;
  source: string;
  snapshotVersion: number;
  abortController: AbortController;
  activeNodes: Map<string, ActiveNodeExecution>;
  completedNodes: Set<string>;
  totalSteps: number;
};

type RecentExecution = {
  status: RunStatus;
  expiresAt: number;
};

type ExecutionRepository = {
  read: (id: string) => { workflow: PlainObject };
  list: () => PlainObject[];
};

type SseResponse = {
  writableEnded?: boolean;
  write: (chunk: string | Uint8Array) => boolean;
  end: () => unknown;
};

function asPlainObject(value: unknown): PlainObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as PlainObject) : {};
}

function extractCachedNodeOutputs(value: unknown): Record<string, Record<string, unknown>> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const result: Record<string, Record<string, unknown>> = {};
  for (const [nodeId, nodeOutput] of Object.entries(value as PlainObject)) {
    if (nodeOutput && typeof nodeOutput === 'object' && !Array.isArray(nodeOutput)) {
      result[nodeId] = nodeOutput as Record<string, unknown>;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function cleanString(value: unknown, maxLength = 5000): string {
  if (value === undefined || value === null) return '';
  return String(value).trim().slice(0, maxLength);
}

function buildRunLogData(event: string, data: PlainObject): PlainObject {
  if (event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED && data.logOutputs !== undefined) {
    return {
      ...data,
      outputs: data.logOutputs,
    };
  }
  return data;
}

function createNodeOutputPublisher(runId: string, scope?: RequestScope) {
  const mediaUrls = new Map<string, string>();
  async function publish(value: unknown): Promise<unknown> {
    if (typeof value === 'string') {
      const existing = mediaUrls.get(value);
      if (existing) return existing;
      const media = decodeInlineWorkflowMedia(value);
      if (!media) return value;
      const url = writeWorkflowRuntimeAsset(runId, media.bytes, media.mimeType, scope);
      mediaUrls.set(value, url);
      return url;
    }
    if (Array.isArray(value)) {
      const items: unknown[] = [];
      for (const item of value) items.push(await publish(item));
      return items;
    }
    if (!value || typeof value !== 'object') return value;
    const entries: Array<[string, unknown]> = [];
    for (const [key, item] of Object.entries(value)) entries.push([key, await publish(item)]);
    return Object.fromEntries(entries);
  }
  return async (result: PlainObject) => (await publish(result)) as PlainObject;
}

export class ExecutionService {
  repository: ExecutionRepository;
  runningExecutions: Map<string, RunningExecution>;
  recentExecutions: Map<string, RecentExecution>;
  private recoveringRuns = new Set<string>();

  constructor(repository: ExecutionRepository = workflowsRepository) {
    this.repository = repository;
    this.runningExecutions = new Map();
    this.recentExecutions = new Map();
  }

  getRun(runId: string): RunningExecution | null {
    return this.runningExecutions.get(runId) || null;
  }

  listHistory(workflowId: string, options: ExecutionScopeOptions = {}) {
    return listExecutionHistory(workflowId, options.scope).map((entry) =>
      publicExecutionHistory(
        entry.status === 'running' && !this.getRun(entry.runId) ? { ...entry, status: 'interrupted' } : entry,
      ),
    );
  }

  async recoverVideo(runId: string, recoveryId: string, scope?: RequestScope) {
    const entry = readExecutionHistory(runId, scope);
    const recovery = entry?.videoRecoveries?.find((item) => item.id === recoveryId);
    if (!entry || !recovery || !isResourceVisibleForScope(entry, scope)) {
      throw new NotFoundError('VIDEO_RECOVERY_NOT_FOUND', '找不到可取回的视频任务。');
    }
    if (this.getRun(runId) || this.recoveringRuns.has(runId)) {
      throw new ConflictError('VIDEO_RECOVERY_BUSY', '当前运行或取回任务尚未结束。');
    }
    const apiConfig = settingsService.buildRuntimeConfig({}, scope);
    const modelForLookup =
      recovery.configId && recovery.model && !recovery.model.includes('::')
        ? `${recovery.configId}::${recovery.model}`
        : recovery.model;
    const config = resolveRuntimeApiConfig({}, apiConfig, modelForLookup);
    if (config.baseUrl !== recovery.baseUrl || config.configId !== recovery.configId || !config.apiKey) {
      throw new ConflictError('VIDEO_RECOVERY_CONFIG_CHANGED', '请恢复该任务原来的模型连接后再取回视频。');
    }
    this.recoveringRuns.add(runId);
    try {
      const output = await recoverVideoResult({
        apiKey: config.apiKey,
        baseUrl: recovery.baseUrl,
        providerConfig: config.providerConfig,
        taskId: recovery.taskId,
        endpoint: recovery.endpoint,
        model: recovery.model,
        scope,
        signal: AbortSignal.timeout(120_000),
      });
      try {
        saveExecutionHistory(
          {
            ...entry,
            outputs: [...entry.outputs, output],
            videoRecoveries: entry.videoRecoveries?.filter((item) => item.id !== recoveryId),
          },
          scope,
        );
      } catch (error) {
        const outputPath = safeResolveWithin(
          getScopedStoragePaths(scope).generatedDir,
          output.slice('/api/outputs/'.length),
        );
        if (outputPath) fs.rmSync(outputPath, { force: true });
        throw error;
      }
      return { output };
    } finally {
      this.recoveringRuns.delete(runId);
    }
  }

  getStatus(runId: string, options: ExecutionScopeOptions = {}) {
    this.pruneRecentExecutions();

    const run = this.getRun(runId);
    if (!run) {
      const recentRun = this.recentExecutions.get(runId);
      if (recentRun) {
        if (!isResourceVisibleForScope(recentRun, options.scope)) {
          return { status: 'idle', runId };
        }
        logger.info('execution status resolved from recent cache', {
          runId,
          processInstanceId: getProcessInstanceId(),
          status: recentRun.status?.status,
        });
        return recentRun.status;
      }
      const entry = readExecutionHistory(runId, options.scope);
      if (entry && isResourceVisibleForScope(entry, options.scope)) {
        return entry.status === 'running'
          ? {
              ...publicExecutionHistory(entry, true),
              status: 'failed',
              interrupted: true,
              error: '上次运行被后端重启中断。',
            }
          : publicExecutionHistory(entry, true);
      }
      logger.warn('execution status fell back to idle', {
        runId,
        processInstanceId: getProcessInstanceId(),
        runningExecutionCount: this.runningExecutions.size,
        recentExecutionCount: this.recentExecutions.size,
      });
      return { status: 'idle', runId };
    }

    if (!isResourceVisibleForScope(run, options.scope)) {
      return { status: 'idle', runId };
    }

    logger.info('execution status resolved from active run', {
      runId,
      processInstanceId: getProcessInstanceId(),
      aborted: run.abortController.signal.aborted,
    });
    return {
      status: 'running',
      runId,
      workflowId: run.workflowId,
      source: run.source,
      snapshotVersion: run.snapshotVersion,
      totalSteps: run.totalSteps,
      successCount: run.completedNodes.size,
      completedNodeIds: [...run.completedNodes],
      activeNodeProgress: Object.fromEntries(Array.from(run.activeNodes, ([id, node]) => [id, node.progress])),
      activeNodeStartedAt: Object.fromEntries(Array.from(run.activeNodes, ([id, node]) => [id, node.startedAt])),
    };
  }

  cancel(runId: string, options: ExecutionScopeOptions = {}) {
    const run = this.runningExecutions.get(runId);
    if (!run) {
      logger.warn('execution cancel ignored because run was missing', {
        runId,
        processInstanceId: getProcessInstanceId(),
      });
      return false;
    }
    if (!isResourceVisibleForScope(run, options.scope)) {
      logger.warn('execution cancel ignored because run is outside request scope', {
        runId,
        processInstanceId: getProcessInstanceId(),
      });
      return false;
    }
    logger.warn('execution cancel requested', {
      runId,
      workflowId: run.workflowId,
      processInstanceId: getProcessInstanceId(),
    });
    run.abortController.abort();
    return true;
  }

  pruneRecentExecutions(now = Date.now()) {
    for (const [runId, entry] of this.recentExecutions.entries()) {
      if (entry.expiresAt <= now) {
        this.recentExecutions.delete(runId);
      }
    }
  }

  rememberRecentExecution(status: RunStatus, _scope?: RequestScope, now = Date.now()) {
    this.pruneRecentExecutions(now);
    this.recentExecutions.set(status.runId, {
      status,
      expiresAt: now + RECENT_RUN_TTL_MS,
    });
  }

  async execute(
    workflowId: string,
    body: PlainObject,
    res: SseResponse,
    requestId?: string,
    options: ExecutionScopeOptions = {},
  ) {
    const scope = options.scope;
    const persistedWorkflow =
      body.source === 'draft'
        ? (() => {
            try {
              return this.repository.read(workflowId).workflow;
            } catch {
              return null;
            }
          })()
        : this.repository.read(workflowId).workflow;
    const draftWorkflow =
      body.source === 'draft'
        ? {
            ...(persistedWorkflow || {
              id: workflowId,
              name: cleanString(body.name, 200) || workflowId,
              version: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              settings: {},
            }),
            id: workflowId,
            name: cleanString(body.name, 200) || persistedWorkflow?.name || workflowId,
            nodes: body.nodes,
            edges: body.edges,
          }
        : undefined;
    const snapshot = createExecutionSnapshot({ persistedWorkflow, draftWorkflow });

    const runLogger = createWorkflowRunLogger(snapshot, { requestId, scope });
    const abortController = new AbortController();
    activateWorkflowRuntime(snapshot.runId, snapshot.workflowId, scope);
    const totalSteps = snapshot.nodes.filter(
      (node) => isExecutableNodeType(String(node.type || '')) && !node.data?.disabled,
    ).length;
    const completedNodes = new Set<string>();
    const failedNodes = new Set<string>();
    const activeNodes = new Map<string, ActiveNodeExecution>();
    this.runningExecutions.set(snapshot.runId, {
      runId: snapshot.runId,
      workflowId,
      source: snapshot.source,
      snapshotVersion: snapshot.snapshotVersion,
      abortController,
      activeNodes,
      completedNodes,
      totalSteps,
    });
    logger.info('execution run registered', {
      runId: snapshot.runId,
      workflowId,
      source: snapshot.source,
      snapshotVersion: snapshot.snapshotVersion,
      processInstanceId: getProcessInstanceId(),
      runningExecutionCount: this.runningExecutions.size,
    });
    let terminalStatus: RunStatus | null = null;
    const startedAt = Date.now();
    const outputs = new Set<string>();
    const videoRecoveries: VideoRecovery[] = [];
    const upstreamTargets = new Set(snapshot.edges.map((edge) => edge.target));
    const inputs = snapshot.nodes
      .filter((node) => node.type === 'io' && !upstreamTargets.has(node.id))
      .slice(0, 50)
      .map((node) => {
        const nodeData = asPlainObject(node.data);
        const content = [nodeData.fileUrl, ...[nodeData.content].flat(2)];
        return {
          nodeId: cleanString(node.id, 120),
          text: typeof nodeData.text === 'string' ? nodeData.text.slice(0, 2000) : '',
          files: [
            ...new Set<string>(
              content.filter(
                (value: unknown): value is string =>
                  typeof value === 'string' && /^\/api\/(files|outputs)\//.test(value),
              ),
            ),
          ].slice(0, 20),
        };
      });
    const nodeResults: ExecutionNodeResult[] = [];
    const history: ExecutionHistoryEntry = {
      runId: snapshot.runId,
      workflowId: snapshot.workflowId,
      source: snapshot.source,
      snapshotVersion: snapshot.snapshotVersion,
      status: 'running',
      startedAt,
      nodeCount: snapshot.nodes.length,
      failures: [],
      inputs,
      outputs: [],
    };
    const persistHistory = (entry: ExecutionHistoryEntry) => {
      try {
        saveExecutionHistory(entry, scope);
      } catch {
        logger.warn('execution history write failed', { runId: snapshot.runId });
      }
    };
    persistHistory(history);

    const sendSSE = (event: string, rawData: PlainObject) => {
      let data = rawData;
      runLogger.log(event, buildRunLogData(event, data));
      const nodeId = typeof data.nodeId === 'string' ? data.nodeId : undefined;
      const activeNode = nodeId ? activeNodes.get(nodeId) : undefined;
      if (nodeId && event === WORKFLOW_SSE_EVENTS.NODE_STARTED) {
        const node: ActiveNodeExecution = activeNode ?? { startedAt: Date.now(), progress: { phase: 'preparing' } };
        activeNodes.set(nodeId, node);
        data = { ...data, startedAt: node.startedAt };
      }
      if (activeNode && event === WORKFLOW_SSE_EVENTS.NODE_PROGRESS && data.nodeProgress) {
        const progress = updateNodeRunProgress(activeNode.progress, data.nodeProgress as WorkflowNodeProgress);
        if (progress) activeNode.progress = progress;
      }
      if (event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED) {
        if (nodeId) {
          completedNodes.add(nodeId);
          activeNodes.delete(nodeId);
          nodeResults.push({
            nodeId,
            outputs: asPlainObject(data.outputs),
            duration: typeof data.duration === 'number' ? data.duration : undefined,
          });
        }
        collectExecutionOutputUrls(data.outputs, outputs);
        const completedNodeId = cleanString(data.nodeId, 120);
        if (completedNodeId) {
          for (let i = videoRecoveries.length - 1; i >= 0; i -= 1) {
            if (videoRecoveries[i].nodeId === completedNodeId) {
              videoRecoveries.splice(i, 1);
            }
          }
        }
      }
      if (nodeId && event === WORKFLOW_SSE_EVENTS.NODE_FAILED) {
        activeNodes.delete(nodeId);
        if (!data.interrupted) {
          failedNodes.add(nodeId);
          if (history.failures.length < 100) {
            history.failures.push({ nodeId: cleanString(nodeId, 120), error: cleanString(data.error, 500) });
          }
        }
      }
      logger.info('workflow event', { runId: runLogger.runId, workflowId, event });
      if (event === WORKFLOW_SSE_EVENTS.RUN_COMPLETED) {
        terminalStatus = {
          status: 'completed',
          runId: snapshot.runId,
          workflowId: snapshot.workflowId,
          source: snapshot.source,
          snapshotVersion: snapshot.snapshotVersion,
          finishedAt: Date.now(),
          totalDuration: typeof data.totalDuration === 'number' ? data.totalDuration : undefined,
          successCount: typeof data.successCount === 'number' ? data.successCount : undefined,
          failCount: typeof data.failCount === 'number' ? data.failCount : undefined,
        };
      } else if (event === WORKFLOW_SSE_EVENTS.RUN_FAILED || event === WORKFLOW_SSE_EVENTS.VALIDATION_FAILED) {
        terminalStatus = {
          status: 'failed',
          runId: snapshot.runId,
          workflowId: snapshot.workflowId,
          source: snapshot.source,
          snapshotVersion: snapshot.snapshotVersion,
          finishedAt: Date.now(),
          error: typeof data.error === 'string' ? data.error : undefined,
        };
      } else if (event === WORKFLOW_SSE_EVENTS.RUN_CANCELLED) {
        terminalStatus = {
          status: 'cancelled',
          runId: snapshot.runId,
          workflowId: snapshot.workflowId,
          source: snapshot.source,
          snapshotVersion: snapshot.snapshotVersion,
          finishedAt: Date.now(),
          error: typeof data.error === 'string' ? data.error : undefined,
        };
      }
      if (terminalStatus) {
        const outcome = {
          totalDuration: terminalStatus.totalDuration ?? Date.now() - startedAt,
          successCount: terminalStatus.successCount ?? completedNodes.size,
          failCount: terminalStatus.failCount ?? failedNodes.size,
          totalSteps,
        };
        Object.assign(terminalStatus, outcome, { outputs: [...outputs], nodeResults, failures: history.failures });
        persistHistory({ ...history, ...terminalStatus, outputs: [...outputs], nodeResults, videoRecoveries });
        data = { ...data, ...outcome };
      }
      if (res.writableEnded) return false;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        return true;
      } catch {
        return false;
      }
    };

    sendSSE(WORKFLOW_SSE_EVENTS.RUN_LOG, { runId: runLogger.runId });
    sendSSE(WORKFLOW_SSE_EVENTS.SNAPSHOT_BUILT, {
      runId: snapshot.runId,
      workflowId: snapshot.workflowId,
      workflowVersion: snapshot.workflowVersion,
      snapshotVersion: snapshot.snapshotVersion,
      source: snapshot.source,
    });
    sendSSE(WORKFLOW_SSE_EVENTS.RUN_STARTED, {
      runId: snapshot.runId,
      workflowId: snapshot.workflowId,
      workflowVersion: snapshot.workflowVersion,
      snapshotVersion: snapshot.snapshotVersion,
      source: snapshot.source,
      totalSteps,
    });

    try {
      const apiConfig = settingsService.buildRuntimeConfig(asPlainObject(body.apiConfig), scope);
      const cachedNodeOutputs = extractCachedNodeOutputs(body.cachedNodeOutputs);
      await runWithRequestContext({ requestId, runId: runLogger.runId }, async () => {
        await executeWorkflow(
          cachedNodeOutputs ? { ...snapshot, cachedNodeOutputs } : snapshot,
          {
            ...apiConfig,
            runId: snapshot.runId,
            generationWorkflowId: snapshot.workflowId,
            generationRecords: new Map(),
            scope,
            abortSignal: abortController.signal,
            recordVideoRecovery(task: Omit<VideoRecovery, 'id'>) {
              const exists = videoRecoveries.some((item) => item.nodeId === task.nodeId && item.taskId === task.taskId);
              if (exists || videoRecoveries.length >= 100) return;
              videoRecoveries.push({ ...task, id: randomUUID() });
              // 提交阶段即持久化 taskId，即使服务重启或超时也能从历史记录取回已扣费视频。
              persistHistory({ ...history, outputs: [...outputs], nodeResults, videoRecoveries: [...videoRecoveries] });
            },
          },
          sendSSE,
          {
            publishNodeOutputs: createNodeOutputPublisher(snapshot.runId, scope),
            getNodeLogOutputs(nodeOutputs: PlainObject) {
              return sanitizeNodeOutputsForLogs(nodeOutputs, runLogger);
            },
          },
        );
      });
      runLogger.close('completed');
    } catch (error) {
      const message = error instanceof Error ? error.message : '执行引擎内部错误';
      sendSSE(abortController.signal.aborted ? WORKFLOW_SSE_EVENTS.RUN_CANCELLED : WORKFLOW_SSE_EVENTS.RUN_FAILED, {
        runId: snapshot.runId,
        status: abortController.signal.aborted ? 'cancelled' : 'error',
        error: message,
      });
      runLogger.close(abortController.signal.aborted ? 'cancelled' : 'error', { error: message });
    } finally {
      this.runningExecutions.delete(snapshot.runId);
      retainWorkflowRuntime(snapshot.runId, scope);
      const completedStatus = terminalStatus as RunStatus | null;
      logger.info('execution run removed from active registry', {
        runId: snapshot.runId,
        workflowId,
        terminalStatus: completedStatus?.status ?? null,
        processInstanceId: getProcessInstanceId(),
        runningExecutionCount: this.runningExecutions.size,
      });
      if (completedStatus) {
        this.rememberRecentExecution(completedStatus, scope, Date.now());
        logger.info('execution terminal status cached', {
          runId: snapshot.runId,
          workflowId,
          terminalStatus: completedStatus.status,
          processInstanceId: getProcessInstanceId(),
          recentExecutionCount: this.recentExecutions.size,
        });
      }
      if (!res.writableEnded) {
        res.end();
      }
    }
  }
}

export const executionService = new ExecutionService();
