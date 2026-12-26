import type { Edge, Node } from '@xyflow/react';
import { fileRawStore, uploadUrlStore } from '@/domains/workflow/components/nodes/io/fileRawStore';
import * as api from '@/domains/workflow/lib/api/execution';
import { getNodeDef } from '@/domains/workflow/lib/constants';
import {
  filterExecutionGraphToUpstreamTarget,
  projectWorkflowToExecutionGraph,
} from '@/domains/workflow/lib/executionGraph';
import { classifyIoValue } from '@/domains/workflow/lib/ioNodeFiles';
import { normalizeProjectModels } from '@/domains/workflow/lib/projectModels';
import {
  buildWorkflowPayload,
  filterAiInputSlots,
  formatLogDetails,
  getNodeDisplayName,
  getNodeDisplayNameById,
  gid,
  type InputOrderMap,
  readInputOrder,
} from '@/domains/workflow/lib/store/helpers';
import {
  findMatchingOutputVersion,
  findMatchingOutputVersionIndex,
  MAX_NODE_OUTPUT_HISTORY,
  saveWorkflowNodeHistory,
} from '@/domains/workflow/lib/store/nodeHistoryPersistence';
import {
  clearActiveRunSnapshot,
  loadActiveRunSnapshot,
  saveActiveRunSnapshot,
} from '@/domains/workflow/lib/store/persistence';
import { createExecutionStartPatch } from '@/domains/workflow/lib/store/runtimeState';
import type {
  ExecutionLogEntry,
  WorkflowDocument,
  WorkflowState,
  WorkflowStoreGet,
  WorkflowStoreSet,
} from '@/domains/workflow/lib/store/types';
import { notifyWorkflowComplete } from '@/shared/providers/notification';
import {
  updateNodeRunProgress,
  type WorkflowExecutionSummary,
  type WorkflowNodeProgress,
} from '@/shared/workflow/execution-progress';
import {
  activePromptFields,
  missingReference,
  promptBindings,
  promptMentions,
  referenceIds,
} from '@/shared/workflow/prompt-images';

type WorkflowStoreExecutionActions = Pick<
  WorkflowState,
  | 'executeWorkflow'
  | 'executeWorkflowToNode'
  | 'selectNodeOutputVersion'
  | 'removeNodeOutputVersion'
  | 'clearNodeOutputHistory'
  | 'cancelWorkflowExecution'
  | 'restoreExecutionRun'
  | 'syncExecutionRunStatus'
>;

const MULTI_INPUT_NODE_TYPES = new Set(['ai', 'io']);

function sortEdgesByInputOrder(nodes: Node[], edges: Edge[]) {
  const multiInputNodes = nodes.filter((n) => MULTI_INPUT_NODE_TYPES.has(n.type || ''));
  if (multiInputNodes.length === 0) return edges;

  const multiInputNodeIds = new Set(multiInputNodes.map((n) => n.id));

  // Group edges by their target (only for multi-input nodes)
  const targetEdgeMap = new Map<string, Edge[]>();
  const otherEdges: Edge[] = [];
  for (const edge of edges) {
    if (multiInputNodeIds.has(edge.target)) {
      const group = targetEdgeMap.get(edge.target) || [];
      group.push(edge);
      targetEdgeMap.set(edge.target, group);
    } else {
      otherEdges.push(edge);
    }
  }

  // Sort each group by inputOrder (type-grouped, then edge priority within type)
  for (const node of multiInputNodes) {
    const nodeEdges = targetEdgeMap.get(node.id);
    if (!nodeEdges || nodeEdges.length <= 1) continue;

    const inputOrder: InputOrderMap = readInputOrder(node);
    if (Object.keys(inputOrder).length === 0) continue;

    // Build ordered edge list: type groups in fixed order, edges within each group by priority
    const typeOrderKeys = ['text', 'image', 'video', 'audio'];
    const orderedEdgeIds: string[] = [];
    const seen = new Set<string>();

    for (const type of typeOrderKeys) {
      const typeEdges = inputOrder[type];
      if (typeEdges) {
        for (const eid of typeEdges) {
          if (!seen.has(eid)) {
            seen.add(eid);
            orderedEdgeIds.push(eid);
          }
        }
      }
    }
    // Legacy compat: _legacy edges come after typed groups
    const legacyEdges = inputOrder._legacy;
    if (legacyEdges) {
      for (const eid of legacyEdges) {
        if (!seen.has(eid)) {
          seen.add(eid);
          orderedEdgeIds.push(eid);
        }
      }
    }

    const orderMap = new Map(orderedEdgeIds.map((id, i) => [id, i]));
    nodeEdges.sort((a, b) => {
      const ai = orderMap.get(a.id);
      const bi = orderMap.get(b.id);
      if (ai !== undefined && bi !== undefined) return ai - bi;
      if (ai !== undefined) return -1;
      if (bi !== undefined) return 1;
      return 0;
    });
  }

  // Reconstruct edges array: sorted groups after otherEdges
  const sorted: Edge[] = [...otherEdges];
  for (const [, group] of targetEdgeMap) {
    sorted.push(...group);
  }
  return sorted;
}

const AI_RESULT_NODE_TYPES = new Set(['ai']);
const RUN_TO_NODE_BLOCKED_TYPES = new Set<string>();

export { MAX_NODE_OUTPUT_HISTORY };

function collectDownstreamNodeIds(sourceNodeId: string, edges: Edge[]): Set<string> {
  const downstream = new Set<string>();
  const queue = [sourceNodeId];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    for (const edge of edges) {
      if (edge.source !== current || downstream.has(edge.target)) continue;
      downstream.add(edge.target);
      queue.push(edge.target);
    }
  }
  return downstream;
}

function omitRecordKeys<T>(record: Record<string, T> | undefined, keysToOmit: Iterable<string>): Record<string, T> {
  const next = { ...(record || {}) };
  for (const key of keysToOmit) {
    delete next[key];
  }
  return next;
}
const TRANSIENT_SIGNATURE_DATA_KEYS = new Set([
  '_thumbnails',
  '_modeModels',
  'selectedOutputIndices',
  'ioKind',
  'selected',
  'measured',
  'width',
  'height',
  'locked',
  'collapsed',
  'label',
]);

function stableStringify(value: unknown): string {
  if (value === null) return 'null';
  const valueType = typeof value;
  if (valueType === 'boolean' || valueType === 'number') return JSON.stringify(value);
  if (valueType === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',')}]`;
  }
  if (valueType === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entryValue = record[key];
      if (entryValue === undefined || typeof entryValue === 'function' || typeof entryValue === 'symbol') continue;
      parts.push(`${JSON.stringify(key)}:${stableStringify(entryValue)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

function hashSignaturePayload(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `sig_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${input.length}`;
}

function extractExecutionRelevantNodeData(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (TRANSIENT_SIGNATURE_DATA_KEYS.has(key) || value === undefined) continue;
    result[key] = value;
  }
  return result;
}

export function computeNodeExecutionSignatures(nodes: Node[], edges: Edge[]): Record<string, string> {
  const nodeById = new Map<string, Node>(nodes.map((node) => [node.id, node]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const incomingEdgesByTarget = new Map<string, Edge[]>();

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    outgoing.set(node.id, []);
    incomingEdgesByTarget.set(node.id, []);
  }

  for (const edge of edges) {
    const targetList = incomingEdgesByTarget.get(edge.target);
    if (targetList) {
      targetList.push(edge);
    }
    if (nodeById.has(edge.source) && nodeById.has(edge.target)) {
      outgoing.get(edge.source)?.push(edge.target);
      inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
    }
  }

  const queue = nodes
    .filter((node) => (inDegree.get(node.id) || 0) === 0)
    .map((node) => node.id)
    .sort();
  const topoOrder: string[] = [];
  const visited = new Set<string>();

  while (queue.length > 0) {
    const currentId = queue.shift();
    if (!currentId || visited.has(currentId)) continue;
    visited.add(currentId);
    topoOrder.push(currentId);
    const nextReady: string[] = [];
    for (const targetId of outgoing.get(currentId) || []) {
      const nextDegree = (inDegree.get(targetId) || 0) - 1;
      inDegree.set(targetId, nextDegree);
      if (nextDegree === 0) nextReady.push(targetId);
    }
    if (nextReady.length > 0) {
      queue.push(...nextReady);
      queue.sort();
    }
  }

  // Fallback for cyclic graphs so signature computation never drops nodes.
  if (topoOrder.length < nodes.length) {
    const remaining = nodes
      .map((node) => node.id)
      .filter((id) => !visited.has(id))
      .sort();
    topoOrder.push(...remaining);
  }

  const signatures: Record<string, string> = {};
  for (const nodeId of topoOrder) {
    const node = nodeById.get(nodeId);
    if (!node) continue;
    const incomingSpecs = (incomingEdgesByTarget.get(nodeId) || [])
      .map((edge) => {
        const sourceNode = nodeById.get(edge.source);
        const sourceSelection =
          sourceNode?.type === 'ai' && Array.isArray(sourceNode.data?.selectedOutputIndices)
            ? sourceNode.data.selectedOutputIndices
            : null;
        return {
          source: edge.source,
          sourceHandle: edge.sourceHandle ?? '',
          targetHandle: edge.targetHandle ?? '',
          upstreamSignature: signatures[edge.source] ?? '',
          upstreamSelection: sourceSelection,
        };
      })
      .sort((a, b) => {
        const keyA = `${a.source}|${a.sourceHandle}|${a.targetHandle}|${a.upstreamSignature}|${JSON.stringify(a.upstreamSelection)}`;
        const keyB = `${b.source}|${b.sourceHandle}|${b.targetHandle}|${b.upstreamSignature}|${JSON.stringify(b.upstreamSelection)}`;
        return keyA.localeCompare(keyB);
      });

    const payload = stableStringify({
      type: node.type || '',
      data: extractExecutionRelevantNodeData(node.data),
      incoming: incomingSpecs,
    });
    signatures[nodeId] = hashSignaturePayload(payload);
  }

  return signatures;
}

function sanitizeSavedFile(file: unknown) {
  if (!file || typeof file !== 'object') return file;
  const record = file as Record<string, unknown>;
  return {
    type: typeof record.type === 'string' ? record.type : '',
    name: typeof record.name === 'string' ? record.name : '',
    url: typeof record.url === 'string' ? record.url : '',
    thumbnailUrl: typeof record.thumbnailUrl === 'string' ? record.thumbnailUrl : '',
    mimeType: typeof record.mimeType === 'string' ? record.mimeType : '',
    width: typeof record.width === 'number' ? record.width : undefined,
    height: typeof record.height === 'number' ? record.height : undefined,
  };
}

function sanitizeNodeOutputValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeNodeOutputValue(item));
  }

  if (!value || typeof value !== 'object') return value;

  const record = value as Record<string, unknown>;
  if (typeof record.url === 'string') {
    return sanitizeSavedFile(record);
  }

  const sanitizedEntries = Object.entries(record)
    .filter(([key]) => !['rawData', 'rawImages', 'request'].includes(key))
    .map(([key, entryValue]) => [key, sanitizeNodeOutputValue(entryValue)] as const);
  return Object.fromEntries(sanitizedEntries);
}

function sanitizeNodeOutputs(outputs: Record<string, unknown>) {
  const sanitized = sanitizeNodeOutputValue(outputs);
  return sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)
    ? (sanitized as Record<string, unknown>)
    : outputs;
}

function formatHumanDuration(ms: number): string {
  const safeMs = Math.max(0, ms);
  if (safeMs < 1000) return `${Math.max(0.1, Number((safeMs / 1000).toFixed(1)))} 秒`;
  return `${(safeMs / 1000).toFixed(1)} 秒`;
}

function shouldPersistIoOutput(
  state: Pick<WorkflowState, 'nodes' | 'edges'>,
  nodeId: string,
  outputs: Record<string, unknown>,
) {
  const node = state.nodes.find((item) => item.id === nodeId);
  if (node?.type !== 'io') return false;
  if (!Object.hasOwn(outputs, 'result')) return false;
  return state.edges.some((edge) => edge.target === nodeId && String(edge.targetHandle || '') === 'input');
}

function classifyOutputUrl(value: string): string {
  if (value.startsWith('data:video/') || /\.(mp4|webm|mov)(\?|$)/i.test(value)) return 'video';
  if (value.startsWith('data:audio/') || /\.(mp3|wav|ogg)(\?|$)/i.test(value)) return 'audio';
  return 'image';
}

async function resolveIoExecutionMedia(value: string | undefined, fileId: number) {
  if (value && /^(data:|\/api\/(?:files|outputs|assistant\/files|runtime\/workflows)\/)/.test(value)) return value;
  const uploaded = uploadUrlStore.get(fileId);
  if (uploaded) return uploaded;
  const local = fileRawStore.getBase64(fileId);
  if (local) return local;
  if (!value || !/^https?:\/\//.test(value)) return '';
  try {
    const response = await fetch(value);
    if (!response.ok) return '';
    const blob = await response.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

function isTransientIoOutput(value: string) {
  return /^(data:|blob:|\/api\/runtime\/workflows\/)/.test(value);
}

function deriveFileName(url: string, kind: string, index: number): string {
  // Try to extract filename from /api/files/123/filename.ext paths
  const apiMatch = url.match(/\/api\/files\/\d+\/([^/?]+)/);
  if (apiMatch) return decodeURIComponent(apiMatch[1]);
  // For http/https URLs, extract last path segment
  const httpMatch = url.match(/https?:\/\/[^?]*\/([^/?]+)(?:\?|$)/);
  if (httpMatch) return decodeURIComponent(httpMatch[1]);
  // For data URIs, use type prefix
  const dataMatch = url.match(/^data:([\w.+-]+\/[\w.+-]+)/);
  if (dataMatch) {
    const ext = dataMatch[1].split('/')[1] || kind;
    return `${kind}_${index + 1}.${ext}`;
  }
  // Fallback: kind + index
  return `${kind}_${index + 1}`;
}

function buildIoOutputMetadata(result: unknown): {
  content: unknown;
  text: string;
  _fileKinds: string[];
  _fileIds: number[];
  _fileNames: string[];
  ioKind?: 'text' | 'image' | 'video' | 'audio';
} {
  const empty = {
    content: [],
    text: '',
    _fileKinds: [] as string[],
    _fileIds: [] as number[],
    _fileNames: [] as string[],
  };

  if (typeof result === 'string') {
    if (isTransientIoOutput(result)) return empty;
    if (/^(https?:\/\/|\/api\/)/.test(result)) {
      const kind = classifyOutputUrl(result) as 'image' | 'video' | 'audio';
      return {
        ...empty,
        content: [result],
        _fileKinds: [kind],
        _fileNames: [deriveFileName(result, kind, 0)],
        ioKind: kind,
      };
    }
    return { ...empty, text: result, ...(result.trim() ? { ioKind: 'text' as const } : {}) };
  }

  if (Array.isArray(result)) {
    const files: string[] = [];
    const fileKinds: string[] = [];
    const fileNames: string[] = [];
    const textParts: string[] = [];

    // Recursively flatten nested arrays (multiple upstream edges combine into one IO node)
    const flatten = (arr: unknown[]): void => {
      for (const item of arr) {
        if (Array.isArray(item)) {
          flatten(item);
          continue;
        }
        const s = String(item);
        if (!s?.trim()) continue;
        if (isTransientIoOutput(s)) continue;
        if (/^(https?:\/\/|\/api\/)/.test(s)) {
          const kind = classifyOutputUrl(s);
          files.push(s);
          fileKinds.push(kind);
          fileNames.push(deriveFileName(s, kind, files.length - 1));
        } else {
          textParts.push(s);
        }
      }
    };
    flatten(result);

    const uniqueKinds = new Set<string>(fileKinds);
    if (textParts.length > 0) uniqueKinds.add('text');
    const inferredIoKind =
      uniqueKinds.size === 1 ? (Array.from(uniqueKinds)[0] as 'text' | 'image' | 'video' | 'audio') : undefined;

    return {
      content: files,
      text: textParts.join('\n'),
      _fileKinds: fileKinds,
      _fileIds: [],
      _fileNames: fileNames,
      ...(inferredIoKind ? { ioKind: inferredIoKind } : {}),
    };
  }

  return { ...empty, content: result };
}

function isRunToNodeAllowed(node: Node | undefined) {
  if (!node || node.type === 'group' || node.data?.disabled || RUN_TO_NODE_BLOCKED_TYPES.has(node.type || ''))
    return false;
  const def = getNodeDef(node.type || '');
  return Boolean(def && ((def.inputs?.length || 0) > 0 || (def.maxInputs || 0) > 0));
}

function buildSyncedExecutionSummary(
  status: Partial<WorkflowExecutionSummary> & { status?: string },
): WorkflowExecutionSummary | null {
  if (
    typeof status.totalDuration !== 'number' ||
    typeof status.successCount !== 'number' ||
    typeof status.failCount !== 'number'
  ) {
    return null;
  }

  return {
    totalDuration: status.totalDuration,
    successCount: status.successCount,
    failCount: status.failCount,
    ...(typeof status.totalSteps === 'number' ? { totalSteps: status.totalSteps } : {}),
    ...(status.status === 'cancelled' ? { cancelled: true } : {}),
  };
}

function restoreRunningProgress(
  state: WorkflowState,
  status: {
    totalSteps?: number;
    successCount?: number;
    activeNodeProgress?: Record<string, WorkflowNodeProgress>;
    activeNodeStartedAt?: Record<string, number>;
    completedNodeIds?: string[];
  },
): Partial<WorkflowState> {
  if (!status.activeNodeProgress || !status.completedNodeIds) return {};
  const completedIds = new Set(status.completedNodeIds);
  const nodeExecStatus = { ...state.nodeExecStatus };
  const nodeExecutionStartedAt = { ...state.nodeExecutionStartedAt };
  for (const node of state.nodes) {
    if (Object.hasOwn(status.activeNodeProgress, node.id)) {
      nodeExecStatus[node.id] = 'running';
      nodeExecutionStartedAt[node.id] =
        status.activeNodeStartedAt?.[node.id] ?? nodeExecutionStartedAt[node.id] ?? Date.now();
    } else if (completedIds.has(node.id)) {
      nodeExecStatus[node.id] = 'success';
    } else if (nodeExecStatus[node.id] === 'running') {
      delete nodeExecStatus[node.id];
      delete nodeExecutionStartedAt[node.id];
    }
  }
  return {
    nodeExecStatus,
    nodeExecutionStartedAt,
    nodeRunProgress: status.activeNodeProgress,
    executionProgress:
      status.totalSteps === undefined
        ? state.executionProgress
        : { current: status.successCount ?? completedIds.size, total: status.totalSteps },
  };
}

function settleLingeringNodeExecutions(
  state: Pick<
    WorkflowState,
    'nodeExecStatus' | 'nodeExecutionTime' | 'nodeExecutionStartedAt' | 'nodeExecutionActiveCounts' | 'nodeErrors'
  >,
  options: {
    status: 'success' | 'error';
    fallbackError?: string | null;
  },
) {
  const nextNodeExecStatus = { ...state.nodeExecStatus };
  const nextNodeExecutionTime = { ...state.nodeExecutionTime };
  const nextNodeExecutionActiveCounts = { ...state.nodeExecutionActiveCounts };
  const nextNodeErrors = { ...state.nodeErrors };
  const now = Date.now();
  let changed = false;

  for (const [nodeId, status] of Object.entries(state.nodeExecStatus)) {
    if (status !== 'running') continue;
    changed = true;
    nextNodeExecStatus[nodeId] = options.status;
    nextNodeExecutionActiveCounts[nodeId] = 0;
    nextNodeExecutionTime[nodeId] = state.nodeExecutionStartedAt[nodeId]
      ? Math.max(0, now - state.nodeExecutionStartedAt[nodeId])
      : (nextNodeExecutionTime[nodeId] ?? 0);

    if (options.status === 'error') {
      nextNodeErrors[nodeId] = nextNodeErrors[nodeId] || options.fallbackError || '执行已结束，但未收到节点失败详情';
    }
  }

  if (!changed) return null;

  return {
    nodeExecStatus: nextNodeExecStatus,
    nodeExecutionTime: nextNodeExecutionTime,
    nodeExecutionActiveCounts: nextNodeExecutionActiveCounts,
    nodeErrors: nextNodeErrors,
  };
}

export function createWorkflowExecutionActions(
  set: WorkflowStoreSet,
  get: WorkflowStoreGet,
): WorkflowStoreExecutionActions {
  const streamingRunIds = new Set<string>();

  const runWorkflow = async (options: { targetNodeId?: string; force?: boolean } = {}) => {
    const state = get();
    if (state.isExecuting || state.nodes.length === 0) return;

    const fullExecutableGraph = projectWorkflowToExecutionGraph(state.nodes, state.edges);
    const executableGraph = options.targetNodeId
      ? filterExecutionGraphToUpstreamTarget(fullExecutableGraph, options.targetNodeId)
      : fullExecutableGraph;
    const targetNode = options.targetNodeId ? state.nodes.find((node) => node.id === options.targetNodeId) : null;

    if (options.targetNodeId && !isRunToNodeAllowed(targetNode || undefined)) {
      set({
        lastExecutionStatus: 'error',
        lastExecutionError: '目标节点不存在或不可执行',
        workflowWarningMessage: '无法运行到该节点：目标节点不存在或不可执行',
      });
      return;
    }

    if (options.targetNodeId && executableGraph.nodes.length === 0) {
      set({
        lastExecutionStatus: 'error',
        lastExecutionError: '目标节点不存在或不可执行',
        workflowWarningMessage: '无法运行到该节点：目标节点不存在或不可执行',
      });
      return;
    }

    const nodeWarnings: Record<string, string> = {};
    const configs = state.workflowRuntimeConfigs.filter((config) => config.enabled !== false);
    const hasCredentials = configs.some((config) => config.apiKeySet || config.apiKey?.trim());
    for (const node of executableGraph.nodes) {
      if (node.type !== 'ai') continue;
      const { mode } = node.data;
      const fields = activePromptFields(node.data);
      if (fields.some((field) => /@(text|image|video|audio)\d/i.test(String(node.data[field] || '')))) {
        const slots = filterAiInputSlots(
          node.id,
          String(mode || 'chat'),
          executableGraph.edges,
          executableGraph.nodes,
        ).acceptedSlots;
        const ids = referenceIds(slots);
        const missing = fields
          .flatMap((field) => promptMentions(String(node.data[field] || ''), promptBindings(node.data, field), ids))
          .find((m) => !m.number);
        if (missing) {
          nodeWarnings[node.id] = missingReference(missing);
          continue;
        }
      }
      if (state.workflowRuntimeConfigs.length === 0) continue;
      if (!mode && !node.data.model) {
        nodeWarnings[node.id] = '请先在控制台选择 AI 节点类型与模型。';
        continue;
      }
      const model = typeof node.data.model === 'string' ? node.data.model.trim() : '';
      const separator = model.indexOf('::');
      const config = separator > 0 ? configs.find((item) => item.id === model.slice(0, separator)) : undefined;
      if (separator > 0 && !config) {
        nodeWarnings[node.id] = '所选模型的连接已停用或移除，请重新选择模型。';
      } else if (config ? !config.apiKeySet && !config.apiKey?.trim() : !hasCredentials) {
        nodeWarnings[node.id] = '缺少 API 密钥，请配置模型连接。';
      } else if (!model) {
        nodeWarnings[node.id] = '请选择已启用的项目模型。';
      } else if (config) {
        const projectModel = normalizeProjectModels(config.projectModels).find(
          (item) => item.modelId === model.slice(separator + 2),
        );
        const expectedMode = node.data.mode || 'chat';
        const modeCompatible =
          projectModel?.type === expectedMode ||
          (expectedMode === 'image' && projectModel?.type === 'midjourney') ||
          (expectedMode === 'midjourney' && projectModel?.type === 'image');
        if (!projectModel?.configured || !modeCompatible) {
          nodeWarnings[node.id] = '所选模型不可用或能力不匹配，请检查项目模型设置。';
        }
      }
    }

    for (const node of executableGraph.nodes) {
      if (node.type !== 'io') continue;
      const isRequiredReference =
        node.data.requireReferenceImage === true && executableGraph.edges.some((edge) => edge.source === node.id);
      const isLegacyStarterReference =
        state.workflowId === 'starter_image_to_image' &&
        node.id === 'reference' &&
        executableGraph.edges.some((edge) => edge.source === node.id && edge.target === 'generate');
      if (
        (isRequiredReference || isLegacyStarterReference) &&
        !executableGraph.edges.some((edge) => edge.target === node.id) &&
        !node.data.fileUrl &&
        !(Array.isArray(node.data.content) && node.data.content.some(Boolean))
      ) {
        nodeWarnings[node.id] = '请添加参考图或绘制草图。';
      }
    }

    if (Object.keys(nodeWarnings).length > 0) {
      set({
        nodeWarnings,
        workflowWarningMessage: '请修复以下问题后再执行工作流。',
      });
      return;
    }

    // Reorder edges for multi-input nodes (ai) based on inputOrder
    const sortedEdges = sortEdgesByInputOrder(executableGraph.nodes, executableGraph.edges);
    const computedSignatures = computeNodeExecutionSignatures(executableGraph.nodes, sortedEdges);
    const cachedNodeOutputs: Record<string, Record<string, unknown>> = {};
    if (!options.force) {
      for (const node of executableGraph.nodes) {
        if (node.id === options.targetNodeId) continue;
        const previousSignature = state.nodeInputSignatures[node.id];
        const previousOutput = state.nodeOutputs[node.id];
        if (previousSignature && previousSignature === computedSignatures[node.id] && previousOutput) {
          cachedNodeOutputs[node.id] = previousOutput;
        }
      }
    }

    const executableNodeIds = new Set(executableGraph.nodes.map((node) => node.id));
    const aiNodeIds = new Set(
      state.nodes.filter((node) => AI_RESULT_NODE_TYPES.has(node.type || '')).map((node) => node.id),
    );
    const retainedNodeOutputs: Record<string, Record<string, unknown>> = { ...cachedNodeOutputs };
    for (const [nodeId, output] of Object.entries(state.nodeOutputs)) {
      if (!executableNodeIds.has(nodeId) || aiNodeIds.has(nodeId)) {
        retainedNodeOutputs[nodeId] = output;
      }
    }

    const requestedAt = Date.now();
    set({
      ...createExecutionStartPatch(
        options.targetNodeId ? '正在准备运行到节点...' : '准备执行工作流...',
        [
          {
            id: `log_${gid()}`,
            timestamp: Date.now(),
            level: 'info',
            message: options.targetNodeId
              ? `运行到「${getNodeDisplayName(targetNode || undefined, state.nodes)}」`
              : `开始运行「${state.workflowName}」`,
            details: {
              nodeCount: executableGraph.nodes.length,
              edgeCount: executableGraph.edges.length,
              ...(options.targetNodeId ? { targetNodeId: options.targetNodeId } : {}),
            },
          },
        ],
        retainedNodeOutputs,
      ),
      executionProgress: { current: 0, total: executableGraph.nodes.length },
    });

    // Collect per-edge accepted IO file indices for _rawContent trimming.
    // IMPORTANT: Do NOT drop any edges here — dropping an edge breaks the
    // topological dependency graph sent to the backend. Mid-stream IO nodes
    // have empty data before execution, so slot expansion yields zero slots
    // and acceptedEdgeIds would not include their incoming edges, resulting
    // in those edges being removed from the payload and breaking execution
    // order (e.g. Ai starting before upstream IO completes).
    const ioFileTrimMap = new Map<string, Set<number>>(); // edgeId → accepted fileIdx
    const videoImageSlots = new Set<string>();
    for (const node of executableGraph.nodes) {
      if (node.type !== 'ai') continue;
      const nodeData = (node.data || {}) as Record<string, unknown>;
      const mode = (nodeData.mode as string) || 'chat';
      const result = filterAiInputSlots(node.id, mode, sortedEdges, executableGraph.nodes);
      if (mode === 'video') {
        for (const slot of result.acceptedSlots) {
          if (slot.type === 'image' && slot.fileIdx !== undefined) {
            videoImageSlots.add(`${slot.sourceNodeId}/${slot.fileIdx}`);
          }
        }
      }

      for (const [edgeId, indices] of result.acceptedIoFileIndices) {
        const existing = ioFileTrimMap.get(edgeId) || new Set();
        for (const idx of indices) existing.add(idx);
        ioFileTrimMap.set(edgeId, existing);
      }
    }
    const executableGraphOrdered = { nodes: executableGraph.nodes, edges: sortedEdges };

    const payload = buildWorkflowPayload(
      state.workflowId,
      state.workflowName,
      executableGraphOrdered.nodes,
      executableGraphOrdered.edges,
    );

    // Inject _rawContent for io nodes into PAYLOAD only (not store)
    for (const pnode of payload.nodes) {
      if (pnode.type !== 'io') continue;
      const nd = pnode.data as Record<string, unknown>;
      const fileIds: number[] | undefined = nd._fileIds as number[] | undefined;
      const nodeText = nd.text as string | undefined;
      const incomingEdges = payload.edges.filter((e) => e.target === pnode.id && e.targetHandle !== 'output');
      const isPassthrough = incomingEdges.length > 0;

      // Determine which file indices to include: union of accepted indices across
      // all edges from this IO node to ai targets (untrimmed if feeding non-ai nodes)
      let acceptedIndices: Set<number> | null = null;
      for (const [edgeId, indices] of ioFileTrimMap) {
        const edge = payload.edges.find((e) => e.id === edgeId);
        if (edge && edge.source === pnode.id) {
          if (!acceptedIndices) acceptedIndices = new Set();
          for (const idx of indices) acceptedIndices.add(idx);
        }
      }

      const rawFiles: string[] = [];
      const rawIds = { image: [] as number[], video: [] as number[], audio: [] as number[] };
      const appendFile = (value: string, fid: number) => {
        rawFiles.push(value);
        const kind = classifyIoValue(value);
        if (kind !== 'text') rawIds[kind].push(fid);
      };
      if (fileIds?.length) {
        const fileOrder: number[] = (nd._fileOrder as number[]) || [];
        const content: string[] = Array.isArray(nd.content) ? (nd.content as string[]) : [];
        const orderMap = new Map(fileOrder.map((id, i) => [id, i]));
        const sortedEntries = fileIds
          .map((fid, idx) => ({ fid, idx, order: orderMap.get(fid) ?? 9999 }))
          .sort((a, b) => a.order - b.order || a.idx - b.idx);
        for (const { fid, idx } of sortedEntries) {
          if (acceptedIndices && !acceptedIndices.has(idx)) continue;
          const value = await resolveIoExecutionMedia(content[idx], fid);
          if (!value && !isPassthrough && videoImageSlots.has(`${pnode.id}/${idx}`)) {
            const message = '视频输入图片读取失败，请等待上传完成或重新选择图片。';
            set({
              isExecuting: false,
              lastExecutionStatus: 'error',
              lastExecutionError: message,
              executionMessage: message,
              nodeWarnings: { [pnode.id]: message },
              workflowWarningMessage: message,
            });
            return;
          }
          if (value) appendFile(value, fid);
        }
      }

      // Combine text + files into _rawContent for backend executor (text first)
      // Skip for passthrough IO nodes: their _rawContent is assembled from upstream below
      if (!isPassthrough && (nodeText || rawFiles.length > 0)) {
        const combined: string[] = [];
        if (nodeText) combined.push(nodeText);
        combined.push(...rawFiles);
        if (!fileIds?.length && Array.isArray(nd.content)) {
          combined.push(
            ...nd.content.filter((item) => typeof item === 'string' && /^(data:|https?:|\/api\/)/.test(item)),
          );
        }
        nd._rawContent = combined.length === 1 ? combined[0] : combined;
        nd._rawImageIds = rawIds.image;
        nd._rawVideoIds = rawIds.video;
        nd._rawAudioIds = rawIds.audio;
      }

      // ── Passthrough IO: assemble _rawContent from upstream nodes in per-type order ──
      if (isPassthrough) {
        const graphNode = executableGraph.nodes.find((n) => n.id === pnode.id);
        const inputOrder: InputOrderMap = readInputOrder(graphNode ?? null);

        const hasPerType = Object.entries(inputOrder).some(
          ([k, v]) => k !== '_legacy' && Array.isArray(v) && v.length > 0,
        );

        if (hasPerType) {
          const typeOrderKeys = ['text', 'image', 'video', 'audio'] as const;
          const assembledTexts: string[] = [];
          const assembledTextTypes: string[] = [];
          const assembledFiles: string[] = [...rawFiles];
          const assembledFileTypes: string[] = rawFiles.map(() => 'io');

          for (const type of typeOrderKeys) {
            const typeEdgeIds = inputOrder[type] || [];

            // Build ordered upstream source list for this type
            const seenSources = new Set<string>();
            const orderedSources: string[] = [];
            for (const eid of typeEdgeIds) {
              const edge = incomingEdges.find((e) => e.id === eid);
              if (edge && !seenSources.has(edge.source)) {
                orderedSources.push(edge.source);
                seenSources.add(edge.source);
              }
            }
            // Append un-ordered sources at the end
            for (const edge of incomingEdges) {
              if (!seenSources.has(edge.source)) {
                orderedSources.push(edge.source);
                seenSources.add(edge.source);
              }
            }

            for (const sourceId of orderedSources) {
              const upNode = executableGraph.nodes.find((n) => n.id === sourceId);
              if (!upNode) continue;
              const upData = (upNode.data || {}) as Record<string, unknown>;
              const upType = upNode.type || '';

              if (type === 'text') {
                const upText = String(upData.text || '').trim();
                if (upText) {
                  assembledTexts.push(upText);
                  assembledTextTypes.push(upType);
                }
              } else {
                const upFileKinds: string[] = Array.isArray(upData._fileKinds) ? (upData._fileKinds as string[]) : [];
                const upFileIds: number[] = Array.isArray(upData._fileIds) ? (upData._fileIds as number[]) : [];
                const upContent: string[] = Array.isArray(upData.content) ? (upData.content as string[]) : [];
                const upFileOrder: number[] = Array.isArray(upData._fileOrder) ? (upData._fileOrder as number[]) : [];

                const orderMap = new Map(upFileOrder.map((fid, i) => [fid, i]));
                const matchingFiles = upFileIds
                  .map((fid, idx) => ({
                    fid,
                    idx,
                    kind: upFileKinds[idx] || 'other',
                    order: orderMap.get(fid) ?? 9999,
                  }))
                  .filter((f) => f.kind === type)
                  .sort((a, b) => a.order - b.order || a.idx - b.idx);

                for (const { fid, idx } of matchingFiles) {
                  const value = await resolveIoExecutionMedia(upContent[idx], fid);
                  if (!value) continue;
                  assembledFiles.push(value);
                  rawIds[type].push(fid);
                  assembledFileTypes.push(upType);
                }
              }
            }
          }

          // Rebuild _rawContent with per-type ordering + per-item source type tracking
          const combined: string[] = [];
          const combinedTypes: string[] = [];
          for (let i = 0; i < assembledTexts.length; i++) {
            combined.push(assembledTexts[i]);
            combinedTypes.push(assembledTextTypes[i]);
          }
          for (let i = 0; i < assembledFiles.length; i++) {
            combined.push(assembledFiles[i]);
            combinedTypes.push(assembledFileTypes[i]);
          }
          if (combined.length > 0) {
            nd._rawContent = combined.length === 1 ? combined[0] : combined;
            nd._rawContentSourceTypes = combinedTypes;
            nd._rawImageIds = rawIds.image;
            nd._rawVideoIds = rawIds.video;
            nd._rawAudioIds = rawIds.audio;
          }
        }
      }
    }

    const runDocumentId = state.activeDocumentId;
    const runtimeApiConfig =
      state.workflowRuntimeConfigs.length > 0 ? { configs: state.workflowRuntimeConfigs } : undefined;

    type RunDocumentSlice = Pick<
      WorkflowDocument,
      | 'workflowId'
      | 'nodes'
      | 'edges'
      | 'hasUnsavedChanges'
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
      | 'nodeOutputs'
      | 'nodeInputSignatures'
      | 'nodeOutputHistory'
      | 'aiResultOutputs'
      | 'executionLogs'
    >;

    const readRunDocument = (currentState: WorkflowState): RunDocumentSlice | null => {
      if (currentState.activeDocumentId === runDocumentId) {
        return currentState;
      }
      return currentState.documents.find((document) => document.documentId === runDocumentId) || null;
    };

    const patchRunDocument = (updater: (doc: RunDocumentSlice) => Partial<RunDocumentSlice> | null) => {
      set((currentState) => {
        if (currentState.activeDocumentId === runDocumentId) {
          const patch = updater(currentState);
          return patch ? patch : currentState;
        }
        let touched = false;
        const documents = currentState.documents.map((document) => {
          if (document.documentId !== runDocumentId) return document;
          const patch = updater(document);
          if (!patch) return document;
          touched = true;
          return { ...document, ...patch };
        });
        return touched ? { documents } : currentState;
      });
    };

    const appendRunLog = (entry: Omit<ExecutionLogEntry, 'id' | 'timestamp'>) => {
      if (get().activeDocumentId === runDocumentId) {
        get().addExecutionLog(entry);
        return;
      }
      patchRunDocument((doc) => ({
        executionLogs: [
          ...doc.executionLogs,
          {
            ...entry,
            id: gid(),
            timestamp: Date.now(),
          },
        ].slice(-300),
      }));
    };

    const failedNodeIds = new Set<string>();
    let streamingRunId: string | undefined;
    const callbacks: api.SSECallbacks = {
      onStreamDisconnect: (message) => {
        if (streamingRunId) streamingRunIds.delete(streamingRunId);
        const doc = readRunDocument(get());
        if (doc?.currentRunId) {
          patchRunDocument(() => ({ executionMessage: '连接已断开，正在查询运行状态…' }));
          if (get().activeDocumentId === runDocumentId) {
            void get().syncExecutionRunStatus();
          }
          return;
        }
        callbacks.onWorkflowError?.({ error: message });
      },
      onNodeStart: (data) => {
        const doc = readRunDocument(get());
        const nodeLabel = getNodeDisplayNameById(data.nodeId, doc?.nodes || []);
        appendRunLog({
          level: 'info',
          message: `${nodeLabel} 开始运行 · 第 ${data.index + 1}/${data.total} 步`,
          nodeId: data.nodeId,
          details: data,
        });
        patchRunDocument((currentDoc) => {
          const startedCount = (currentDoc.nodeExecutionStartedCounts[data.nodeId] || 0) + 1;
          const activeCount = (currentDoc.nodeExecutionActiveCounts[data.nodeId] || 0) + 1;
          const expectedCount = Math.max(currentDoc.nodeExecutionExpectedCounts[data.nodeId] || 0, startedCount);

          return {
            executionProgress: { current: currentDoc.executionProgress?.current ?? 0, total: data.total },
            nodeRunProgress: {
              ...currentDoc.nodeRunProgress,
              [data.nodeId]:
                activeCount > 1
                  ? (currentDoc.nodeRunProgress[data.nodeId] ?? { phase: 'preparing' })
                  : { phase: 'preparing' },
            },
            executionMessage: `正在执行：${nodeLabel}`,
            executingNodeId: data.nodeId,
            nodeExecStatus: {
              ...currentDoc.nodeExecStatus,
              [data.nodeId]: 'running',
            },
            nodeExecutionStartedAt: {
              ...currentDoc.nodeExecutionStartedAt,
              [data.nodeId]: currentDoc.nodeExecutionStartedAt[data.nodeId] ?? data.startedAt ?? Date.now(),
            },
            nodeExecutionTime: {
              ...currentDoc.nodeExecutionTime,
              [data.nodeId]: 0,
            },
            nodeExecutionActiveCounts: {
              ...currentDoc.nodeExecutionActiveCounts,
              [data.nodeId]: activeCount,
            },
            nodeExecutionStartedCounts: {
              ...currentDoc.nodeExecutionStartedCounts,
              [data.nodeId]: startedCount,
            },
            nodeExecutionExpectedCounts: {
              ...currentDoc.nodeExecutionExpectedCounts,
              [data.nodeId]: expectedCount,
            },
          };
        });
      },
      onNodeProgress: (data) => {
        const doc = readRunDocument(get());
        const nodeLabel = getNodeDisplayNameById(data.nodeId, doc?.nodes || []);
        appendRunLog({
          level: 'info',
          message: data.message || `${nodeLabel} 运行中`,
          nodeId: data.nodeId,
          details: formatLogDetails(data.message || data),
        });
        patchRunDocument((currentDoc) => {
          if (currentDoc.nodeExecStatus[data.nodeId] !== 'running' || !data.nodeProgress) return null;
          const previous = currentDoc.nodeRunProgress[data.nodeId];
          const progress = updateNodeRunProgress(previous, data.nodeProgress);
          if (!progress || progress === previous) return null;
          return { nodeRunProgress: { ...currentDoc.nodeRunProgress, [data.nodeId]: progress } };
        });
      },
      onNodeComplete: (data) => {
        const doc = readRunDocument(get());
        const nodeLabel = getNodeDisplayNameById(data.nodeId, doc?.nodes || []);
        const sanitizedOutputs = sanitizeNodeOutputs(data.outputs);
        const isCached = data.cached === true;
        appendRunLog({
          level: 'success',
          message: isCached
            ? `${nodeLabel} 已复用已有结果`
            : `${nodeLabel} 已完成 · ${formatHumanDuration(data.duration)}`,
          nodeId: data.nodeId,
          details: formatLogDetails(data.logOutputs ?? sanitizedOutputs),
        });
        patchRunDocument((currentDoc) => {
          const persistIoOutput = !isCached && shouldPersistIoOutput(currentDoc, data.nodeId, sanitizedOutputs);
          const activeCount = Math.max(0, (currentDoc.nodeExecutionActiveCounts[data.nodeId] || 0) - 1);
          const completedCount = (currentDoc.nodeExecutionCompletedCounts[data.nodeId] || 0) + 1;
          const expectedCount = Math.max(currentDoc.nodeExecutionExpectedCounts[data.nodeId] || 0, completedCount);
          const allKnownExecutionsCompleted = activeCount === 0 && completedCount >= expectedCount;
          const startedAt = currentDoc.nodeExecutionStartedAt[data.nodeId];
          const aggregateDuration = isCached ? 0 : startedAt ? Math.max(0, Date.now() - startedAt) : data.duration;
          const currentSignatures = currentDoc.nodeInputSignatures || {};
          const nextNodeInputSignatures =
            computedSignatures[data.nodeId] !== undefined
              ? {
                  ...currentSignatures,
                  [data.nodeId]: computedSignatures[data.nodeId],
                }
              : currentSignatures;
          const currentHistory = currentDoc.nodeOutputHistory || {};
          const previousHistory = currentHistory[data.nodeId] || [];
          const matchedCachedVersion = isCached
            ? findMatchingOutputVersion(previousHistory, sanitizedOutputs)
            : undefined;
          const resolvedOutputs = matchedCachedVersion ? matchedCachedVersion.outputs : sanitizedOutputs;
          const lastVersion = previousHistory[previousHistory.length - 1];
          const nextVersionNumber = (lastVersion?.versionNumber ?? previousHistory.length) + 1;
          const nextNodeOutputHistory = isCached
            ? currentHistory
            : {
                ...currentHistory,
                [data.nodeId]: [
                  ...previousHistory,
                  {
                    id: gid(),
                    timestamp: Date.now(),
                    versionNumber: nextVersionNumber,
                    outputs: sanitizedOutputs,
                  },
                ].slice(-MAX_NODE_OUTPUT_HISTORY),
              };
          const isCompletedAiNode = AI_RESULT_NODE_TYPES.has(
            currentDoc.nodes.find((node) => node.id === data.nodeId)?.type || '',
          );
          const shouldClearAiSelection = !isCached && isCompletedAiNode;
          const newlyCompleted = allKnownExecutionsCompleted && currentDoc.nodeExecStatus[data.nodeId] !== 'success';
          const progress = currentDoc.executionProgress;
          const nextNodeOutputs = {
            ...currentDoc.nodeOutputs,
            [data.nodeId]: resolvedOutputs,
          };
          if (isCompletedAiNode && !isCached) {
            saveWorkflowNodeHistory(currentDoc.workflowId, currentDoc.nodes, nextNodeOutputHistory, nextNodeOutputs);
          }
          return {
            ...(newlyCompleted && progress
              ? {
                  executionProgress: { current: Math.min(progress.current + 1, progress.total), total: progress.total },
                }
              : {}),
            executionMessage: isCached ? `${nodeLabel} 命中缓存` : `${nodeLabel} 执行完成`,
            nodes:
              persistIoOutput || shouldClearAiSelection
                ? currentDoc.nodes.map((node) =>
                    node.id === data.nodeId
                      ? {
                          ...node,
                          data: {
                            ...node.data,
                            ...(persistIoOutput ? buildIoOutputMetadata(sanitizedOutputs.result) : {}),
                            ...(shouldClearAiSelection ? { selectedOutputIndices: undefined } : {}),
                          },
                        }
                      : node,
                  )
                : currentDoc.nodes,
            hasUnsavedChanges: persistIoOutput ? true : currentDoc.hasUnsavedChanges,
            nodeExecStatus: {
              ...currentDoc.nodeExecStatus,
              [data.nodeId]: allKnownExecutionsCompleted ? 'success' : 'running',
            },
            nodeExecutionTime: {
              ...currentDoc.nodeExecutionTime,
              [data.nodeId]: allKnownExecutionsCompleted ? aggregateDuration : 0,
            },
            nodeExecutionActiveCounts: {
              ...currentDoc.nodeExecutionActiveCounts,
              [data.nodeId]: activeCount,
            },
            nodeExecutionCompletedCounts: {
              ...currentDoc.nodeExecutionCompletedCounts,
              [data.nodeId]: completedCount,
            },
            nodeExecutionExpectedCounts: {
              ...currentDoc.nodeExecutionExpectedCounts,
              [data.nodeId]: expectedCount,
            },
            nodeOutputs: nextNodeOutputs,
            nodeInputSignatures: nextNodeInputSignatures,
            nodeOutputHistory: nextNodeOutputHistory,
            aiResultOutputs: isCompletedAiNode
              ? {
                  ...currentDoc.aiResultOutputs,
                  [data.nodeId]: resolvedOutputs,
                }
              : currentDoc.aiResultOutputs,
          };
        });
      },
      onNodeError: (data) => {
        if (!data.interrupted) failedNodeIds.add(data.nodeId);
        const doc = readRunDocument(get());
        const nodeLabel = getNodeDisplayNameById(data.nodeId, doc?.nodes || []);
        appendRunLog({
          level: 'error',
          message: data.interrupted ? `${nodeLabel} 已中断` : `${nodeLabel} 运行失败`,
          nodeId: data.nodeId,
          details: formatLogDetails(data.error),
        });
        patchRunDocument((currentDoc) => ({
          executionMessage: `${nodeLabel} 执行失败`,
          nodeExecStatus: {
            ...currentDoc.nodeExecStatus,
            [data.nodeId]: 'error',
          },
          nodeExecutionTime: {
            ...currentDoc.nodeExecutionTime,
            [data.nodeId]: currentDoc.nodeExecutionStartedAt[data.nodeId]
              ? Math.max(0, Date.now() - currentDoc.nodeExecutionStartedAt[data.nodeId])
              : 0,
          },
          nodeExecutionActiveCounts: {
            ...currentDoc.nodeExecutionActiveCounts,
            [data.nodeId]: Math.max(0, (currentDoc.nodeExecutionActiveCounts[data.nodeId] || 0) - 1),
          },
          nodeErrors: {
            ...currentDoc.nodeErrors,
            [data.nodeId]: data.error,
          },
        }));
      },
      onWorkflowLog: (_data) => {
        // 落盘日志由 workflow-run-logger 处理，面板不展示
      },
      onSnapshotBuilt: (_data) => {
        // 落盘日志由 workflow-run-logger 处理，面板不展示
      },
      onRunStarted: (data) => {
        streamingRunId = data.runId;
        streamingRunIds.add(data.runId);
        saveActiveRunSnapshot({
          runId: data.runId,
          workflowId: data.workflowId,
          source: data.source,
          snapshotVersion: data.snapshotVersion,
        });
        patchRunDocument(() => ({ currentRunId: data.runId, lastExecutionRunId: data.runId }));
        // 落盘日志由 workflow-run-logger 处理，面板不展示
      },
      onWorkflowComplete: (data) => {
        clearActiveRunSnapshot();
        appendRunLog({
          level: data.failCount > 0 ? 'error' : 'success',
          message: `画布收工 · ${data.successCount} 步成 ${data.failCount} 步败 · ${formatHumanDuration(data.totalDuration)}`,
          details: formatLogDetails(data),
        });
        const hasFailures = data.failCount > 0;
        const resultMessage = hasFailures
          ? data.successCount > 0
            ? '工作流部分失败'
            : '工作流执行失败'
          : '工作流执行完成';
        patchRunDocument((currentDoc) => {
          const nextAiResultOutputs = Object.fromEntries(
            currentDoc.nodes
              .filter((node) => AI_RESULT_NODE_TYPES.has(node.type || '') && currentDoc.nodeOutputs[node.id])
              .map((node) => [node.id, currentDoc.nodeOutputs[node.id]]),
          );
          return {
            isExecuting: false,
            executionProgress: null,
            executionMessage: resultMessage,
            currentRunId: null,
            lastExecutionRunId: currentDoc.lastExecutionRunId,
            executingNodeId: null,
            lastExecutionStatus: hasFailures ? 'error' : 'success',
            lastExecutionTime: data.totalDuration,
            lastExecutionSummary: {
              successCount: data.successCount,
              failCount: data.failCount,
              totalDuration: data.totalDuration,
              totalSteps: data.totalSteps ?? currentDoc.executionProgress?.total,
            },
            aiResultOutputs: nextAiResultOutputs,
          };
        });
        notifyWorkflowComplete(
          resultMessage,
          `${data.successCount} 成功 / ${data.failCount} 失败 · ${data.totalDuration}ms`,
        );
      },
      onWorkflowError: (data) => {
        clearActiveRunSnapshot();
        let resultMessage = data.cancelled ? '工作流执行已停止' : '工作流执行失败';
        appendRunLog({
          level: 'error',
          message: '运行中断',
          details: formatLogDetails(data.error),
        });
        patchRunDocument((currentDoc) => {
          const successCount = data.successCount ?? currentDoc.executionProgress?.current ?? 0;
          const failCount = data.failCount ?? failedNodeIds.size;
          const totalDuration = data.totalDuration ?? Date.now() - requestedAt;
          if (!data.cancelled && successCount > 0 && failCount > 0) resultMessage = '工作流部分失败';
          const settledNodes = settleLingeringNodeExecutions(currentDoc, {
            status: 'error',
            fallbackError: data.error || '未知错误',
          });
          return {
            isExecuting: false,
            executionProgress: null,
            executionMessage: resultMessage,
            currentRunId: null,
            lastExecutionRunId: currentDoc.lastExecutionRunId,
            executingNodeId: null,
            lastExecutionStatus: 'error',
            lastExecutionError: data.error || '未知错误',
            lastExecutionTime: totalDuration,
            lastExecutionSummary:
              successCount > 0 || failCount > 0 || data.cancelled
                ? {
                    successCount,
                    failCount,
                    totalDuration,
                    totalSteps: data.totalSteps ?? currentDoc.executionProgress?.total,
                    ...(data.cancelled ? { cancelled: true } : {}),
                  }
                : null,
            ...settledNodes,
          };
        });
        notifyWorkflowComplete(resultMessage, typeof data.error === 'string' ? data.error : '发生未知错误');
      },
    };
    const draftPayload = {
      name: state.workflowName,
      nodes: payload.nodes,
      edges: payload.edges,
      ...(Object.keys(cachedNodeOutputs).length > 0 ? { cachedNodeOutputs } : {}),
    };
    try {
      if (runtimeApiConfig) {
        await api.executeWorkflow(state.workflowId, draftPayload, callbacks, runtimeApiConfig);
      } else {
        await api.executeWorkflow(state.workflowId, draftPayload, callbacks);
      }
    } finally {
      if (streamingRunId) streamingRunIds.delete(streamingRunId);
    }
  };

  return {
    executeWorkflow: async (options?: { force?: boolean }) => {
      await runWorkflow(options);
    },

    executeWorkflowToNode: async (nodeId: string, options?: { force?: boolean }) => {
      await runWorkflow({ targetNodeId: nodeId, force: options?.force });
    },

    selectNodeOutputVersion: (nodeId: string, versionId: string) => {
      set((currentState) => {
        const versions = currentState.nodeOutputHistory[nodeId];
        if (!versions?.length) return {};
        const selected = versions.find((entry) => entry.id === versionId);
        if (!selected) return {};
        const isAiNode = AI_RESULT_NODE_TYPES.has(currentState.nodes.find((node) => node.id === nodeId)?.type || '');
        const nextNodeOutputs = {
          ...currentState.nodeOutputs,
          [nodeId]: selected.outputs,
        };
        const downstreamIds = collectDownstreamNodeIds(nodeId, currentState.edges);
        const nextNodeInputSignatures =
          downstreamIds.size > 0
            ? omitRecordKeys(currentState.nodeInputSignatures, downstreamIds)
            : currentState.nodeInputSignatures;
        if (isAiNode) {
          saveWorkflowNodeHistory(
            currentState.workflowId,
            currentState.nodes,
            currentState.nodeOutputHistory,
            nextNodeOutputs,
          );
        }
        return {
          nodeOutputs: nextNodeOutputs,
          nodeInputSignatures: nextNodeInputSignatures,
          ...(isAiNode
            ? {
                aiResultOutputs: {
                  ...currentState.aiResultOutputs,
                  [nodeId]: selected.outputs,
                },
              }
            : {}),
        };
      });
    },

    removeNodeOutputVersion: (nodeId: string, versionId: string) => {
      set((currentState) => {
        const versions = currentState.nodeOutputHistory[nodeId];
        if (!versions?.length) return {};
        const removedIndex = versions.findIndex((entry) => entry.id === versionId);
        if (removedIndex < 0) return {};

        const activeIndex = findMatchingOutputVersionIndex(versions, currentState.nodeOutputs[nodeId]);
        const removedWasActive = activeIndex === removedIndex;
        const remaining = versions.filter((entry) => entry.id !== versionId);
        const isAiNode = AI_RESULT_NODE_TYPES.has(currentState.nodes.find((node) => node.id === nodeId)?.type || '');
        const nextHistory = { ...currentState.nodeOutputHistory };
        const nextNodeOutputs = { ...currentState.nodeOutputs };
        const nextAiResultOutputs = { ...currentState.aiResultOutputs };
        const downstreamIds = collectDownstreamNodeIds(nodeId, currentState.edges);
        let nextNodeInputSignatures = currentState.nodeInputSignatures;

        if (remaining.length === 0) {
          delete nextHistory[nodeId];
          delete nextNodeOutputs[nodeId];
          delete nextAiResultOutputs[nodeId];
          nextNodeInputSignatures = omitRecordKeys(currentState.nodeInputSignatures, [nodeId, ...downstreamIds]);
        } else {
          nextHistory[nodeId] = remaining;
          if (removedWasActive || !(nodeId in nextNodeOutputs)) {
            const replacement = remaining[Math.min(removedIndex, remaining.length - 1)];
            nextNodeOutputs[nodeId] = replacement.outputs;
            if (isAiNode) nextAiResultOutputs[nodeId] = replacement.outputs;
            if (downstreamIds.size > 0) {
              nextNodeInputSignatures = omitRecordKeys(currentState.nodeInputSignatures, downstreamIds);
            }
          }
        }

        if (isAiNode) {
          saveWorkflowNodeHistory(currentState.workflowId, currentState.nodes, nextHistory, nextNodeOutputs);
        }

        return {
          nodeOutputHistory: nextHistory,
          nodeOutputs: nextNodeOutputs,
          nodeInputSignatures: nextNodeInputSignatures,
          ...(isAiNode ? { aiResultOutputs: nextAiResultOutputs } : {}),
        };
      });
    },

    clearNodeOutputHistory: (nodeId: string, options?: { keepActive?: boolean }) => {
      set((currentState) => {
        const versions = currentState.nodeOutputHistory[nodeId];
        const hasOutput = nodeId in currentState.nodeOutputs;
        if (!versions?.length && !hasOutput) return {};

        const isAiNode = AI_RESULT_NODE_TYPES.has(currentState.nodes.find((node) => node.id === nodeId)?.type || '');
        const nextHistory = { ...currentState.nodeOutputHistory };
        const nextNodeOutputs = { ...currentState.nodeOutputs };
        const nextAiResultOutputs = { ...currentState.aiResultOutputs };
        const downstreamIds = collectDownstreamNodeIds(nodeId, currentState.edges);
        let nextNodeInputSignatures = currentState.nodeInputSignatures;

        if (options?.keepActive && versions?.length) {
          const activeVersion =
            findMatchingOutputVersion(versions, currentState.nodeOutputs[nodeId]) ?? versions[versions.length - 1];
          nextHistory[nodeId] = [activeVersion];
          nextNodeOutputs[nodeId] = activeVersion.outputs;
          if (isAiNode) nextAiResultOutputs[nodeId] = activeVersion.outputs;
        } else {
          delete nextHistory[nodeId];
          delete nextNodeOutputs[nodeId];
          delete nextAiResultOutputs[nodeId];
          nextNodeInputSignatures = omitRecordKeys(currentState.nodeInputSignatures, [nodeId, ...downstreamIds]);
        }

        if (isAiNode) {
          saveWorkflowNodeHistory(currentState.workflowId, currentState.nodes, nextHistory, nextNodeOutputs);
        }

        return {
          nodeOutputHistory: nextHistory,
          nodeOutputs: nextNodeOutputs,
          nodeInputSignatures: nextNodeInputSignatures,
          ...(isAiNode ? { aiResultOutputs: nextAiResultOutputs } : {}),
        };
      });
    },

    cancelWorkflowExecution: async () => {
      const state = get();
      if (!state.isExecuting) return;

      get().addExecutionLog({
        level: 'info',
        message: '已请求停止',
      });

      set({
        executionMessage: '正在停止工作流...',
      });

      try {
        if (!state.currentRunId) {
          clearActiveRunSnapshot();
          set({
            isExecuting: false,
            executionProgress: null,
            executionMessage: '工作流执行已停止',
            currentRunId: null,
            lastExecutionRunId: state.currentRunId || state.lastExecutionRunId,
            executingNodeId: null,
            lastExecutionStatus: 'error',
            lastExecutionError: '没有可取消的运行 ID',
          });
          return;
        }
        await api.cancelExecution(state.currentRunId);
      } catch {
        // Ignore cancellation request failures here; the SSE channel will settle the final state.
      }
    },

    restoreExecutionRun: async () => {
      const activeRun = loadActiveRunSnapshot();
      if (!activeRun) return;

      const statusResult = await api.fetchExecutionStatus(activeRun.runId);
      if (!statusResult.success || !statusResult.data || statusResult.data.status !== 'running') {
        clearActiveRunSnapshot();
        return;
      }

      const status = statusResult.data;
      if (status.workflowId && status.workflowId !== get().workflowId) {
        await get().loadWorkflow(status.workflowId);
      }

      set((state) => ({
        ...restoreRunningProgress(state, status),
        isExecuting: true,
        executionMessage: state.executionMessage || '已恢复工作流执行状态...',
        currentRunId: status.runId,
        lastExecutionRunId: status.runId,
        lastExecutionStatus: null,
        lastExecutionError: null,
      }));

      get().addExecutionLog({
        level: 'info',
        message: '已恢复运行状态',
        details: formatLogDetails(status),
      });
    },

    syncExecutionRunStatus: async () => {
      const state = get();
      if (!state.currentRunId) return;

      const statusResult = await api.fetchExecutionStatus(state.currentRunId);
      if (!statusResult.success || !statusResult.data || get().currentRunId !== state.currentRunId) return;

      const syncedStatus = statusResult.data;
      if (syncedStatus.status === 'running') {
        if (!streamingRunIds.has(syncedStatus.runId)) {
          set((currentState) => ({
            ...restoreRunningProgress(currentState, syncedStatus),
            ...(currentState.isExecuting
              ? {}
              : {
                  isExecuting: true,
                  executionMessage: '已重新连接到工作流执行...',
                }),
          }));
        }
        return;
      }

      clearActiveRunSnapshot();
      get().addExecutionLog({
        level: 'info',
        message: `\u6267\u884c\u8fd0\u884c\u72b6\u6001\u5df2\u540c\u6b65\u4e3a\uff1a${syncedStatus.status}`,
        details: formatLogDetails(syncedStatus),
      });

      if (syncedStatus.status === 'completed') {
        const currentState = get();
        const settledNodes = settleLingeringNodeExecutions(currentState, {
          status: typeof syncedStatus.failCount === 'number' && syncedStatus.failCount > 0 ? 'error' : 'success',
          fallbackError: syncedStatus.error || '工作流已结束，但部分节点未返回最终事件',
        });

        set({
          isExecuting: false,
          executionProgress: null,
          executionMessage: '\u5de5\u4f5c\u6d41\u6267\u884c\u5b8c\u6210',
          currentRunId: null,
          lastExecutionRunId: syncedStatus.runId || state.currentRunId || state.lastExecutionRunId,
          executingNodeId: null,
          lastExecutionStatus:
            typeof syncedStatus.failCount === 'number' && syncedStatus.failCount > 0 ? 'error' : 'success',
          lastExecutionTime: syncedStatus.totalDuration ?? null,
          lastExecutionError: syncedStatus.error ?? null,
          lastExecutionSummary: buildSyncedExecutionSummary(syncedStatus),
          ...settledNodes,
        });
        return;
      }

      if (syncedStatus.status === 'failed' || syncedStatus.status === 'cancelled') {
        const currentState = get();
        const fallbackError =
          syncedStatus.error ||
          (syncedStatus.status === 'cancelled'
            ? '\u5de5\u4f5c\u6d41\u6267\u884c\u5df2\u53d6\u6d88'
            : '\u672a\u77e5\u9519\u8bef');
        const settledNodes = settleLingeringNodeExecutions(currentState, {
          status: 'error',
          fallbackError,
        });

        get().addExecutionLog({
          level: 'error',
          message: syncedStatus.status === 'cancelled' ? '已停止' : '\u5de5\u4f5c\u6d41\u6267\u884c\u5931\u8d25',
          details: formatLogDetails(fallbackError),
        });

        set({
          isExecuting: false,
          executionProgress: null,
          executionMessage:
            syncedStatus.status === 'cancelled'
              ? '\u5de5\u4f5c\u6d41\u6267\u884c\u5df2\u505c\u6b62'
              : '\u5de5\u4f5c\u6d41\u6267\u884c\u5931\u8d25',
          currentRunId: null,
          lastExecutionRunId: syncedStatus.runId || state.currentRunId || state.lastExecutionRunId,
          executingNodeId: null,
          lastExecutionStatus: 'error',
          lastExecutionTime: syncedStatus.totalDuration ?? null,
          lastExecutionError: fallbackError,
          lastExecutionSummary: buildSyncedExecutionSummary(syncedStatus),
          ...settledNodes,
        });
        return;
      }

      set({
        isExecuting: false,
        executionProgress: null,
        executionMessage: null,
        currentRunId: null,
        lastExecutionRunId: state.currentRunId || state.lastExecutionRunId,
        executingNodeId: null,
      });
    },
  };
}
