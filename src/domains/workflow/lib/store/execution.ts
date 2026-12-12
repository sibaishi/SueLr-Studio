import { imageMentions } from '@/shared/workflow/prompt-images';
import { fileRawStore } from '@/domains/workflow/components/nodes/io/fileRawStore';
import * as api from '@/domains/workflow/lib/api/execution';
import { getNodeDef } from '@/domains/workflow/lib/constants';
import {
  filterExecutionGraphToUpstreamTarget,
  projectWorkflowToExecutionGraph,
} from '@/domains/workflow/lib/executionGraph';
import {
  type InputOrderMap,
  buildWorkflowPayload,
  filterAiInputSlots,
  formatLogDetails,
  getAiNodesMissingValidOutputs,
  getNodeDisplayName,
  getNodeDisplayNameById,
  gid,
  readInputOrder,
} from '@/domains/workflow/lib/store/helpers';
import {
  clearActiveRunSnapshot,
  loadActiveRunSnapshot,
  saveActiveRunSnapshot,
} from '@/domains/workflow/lib/store/persistence';
import { createExecutionStartPatch } from '@/domains/workflow/lib/store/runtimeState';
import type { WorkflowState, WorkflowStoreGet, WorkflowStoreSet } from '@/domains/workflow/lib/store/types';
import { normalizeProjectModels } from '@/domains/workflow/lib/projectModels';
import { notifyWorkflowComplete } from '@/shared/providers/notification';
import type { Edge, Node } from '@xyflow/react';

type WorkflowStoreExecutionActions = Pick<
  WorkflowState,
  | 'executeWorkflow'
  | 'executeWorkflowToNode'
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
const RUN_TO_NODE_BLOCKED_TYPES = new Set(['ai']);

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
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 1) return '不到 1 秒';
  return `不到 ${seconds} 秒`;
}

function shouldPersistIoOutput(state: WorkflowState, nodeId: string, outputs: Record<string, unknown>) {
  const node = state.nodes.find((item) => item.id === nodeId);
  if (node?.type !== 'io') return false;
  if (!Object.prototype.hasOwnProperty.call(outputs, 'result')) return false;
  return state.edges.some((edge) => edge.target === nodeId && String(edge.targetHandle || '') === 'input');
}

function classifyOutputUrl(value: string): string {
  if (value.startsWith('data:video/') || /\.(mp4|webm|mov)(\?|$)/i.test(value)) return 'video';
  if (value.startsWith('data:audio/') || /\.(mp3|wav|ogg)(\?|$)/i.test(value)) return 'audio';
  return 'image';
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
} {
  const empty = {
    content: [],
    text: '',
    _fileKinds: [] as string[],
    _fileIds: [] as number[],
    _fileNames: [] as string[],
  };

  if (typeof result === 'string') {
    if (/^(https?:\/\/|\/api\/|blob:)/.test(result)) {
      const kind = classifyOutputUrl(result);
      return { ...empty, content: [result], _fileKinds: [kind], _fileNames: [deriveFileName(result, kind, 0)] };
    }
    // Never persist base64 data URLs — they must be materialized by the backend first
    if (result.startsWith('data:')) {
      return empty;
    }
    return { ...empty, text: result };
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
        if (!s || !s.trim()) continue;
        // Never persist base64 data URLs — they must be materialized by the backend first
        if (s.startsWith('data:')) continue;
        if (/^(https?:\/\/|\/api\/|blob:)/.test(s)) {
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

    return {
      content: files,
      text: textParts.join('\n'),
      _fileKinds: fileKinds,
      _fileIds: [],
      _fileNames: fileNames,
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

function buildSyncedExecutionSummary(status: {
  totalDuration?: number;
  successCount?: number;
  failCount?: number;
}) {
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
  };
}

function settleLingeringNodeExecutions(
  state: WorkflowState,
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
  const runWorkflow = async (options: { targetNodeId?: string } = {}) => {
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

    const aiNodesMissingOutputs = options.targetNodeId
      ? []
      : getAiNodesMissingValidOutputs(executableGraph.nodes, executableGraph.edges);
    if (aiNodesMissingOutputs.length > 0) {
      const labels = aiNodesMissingOutputs.map((node) => getNodeDisplayName(node, executableGraph.nodes));
      const nodeWarnings = Object.fromEntries(
        aiNodesMissingOutputs.map((node) => [node.id, '后方未连接有效且未被禁用的输出节点']),
      );

      set({
        lastExecutionStatus: 'error',
        lastExecutionError: `以下 AI 节点后方未连接有效且未被禁用的输出节点：${labels.join('、')}`,
        nodeWarnings,
        workflowWarningMessage: `无法启动工作流：${labels.length} 个 AI 节点未连接有效输出`,
      });
      return;
    }

    const nodeWarnings: Record<string, string> = {};
    const configs = state.workflowRuntimeConfigs.filter((config) => config.enabled !== false);
    const hasCredentials = configs.some((config) => config.apiKeySet || config.apiKey?.trim());
    for (const node of executableGraph.nodes) {
      if (node.type !== 'ai') continue;
      const { mode, prompt, promptImageRefs } = node.data;
      if ((mode === 'image' || mode === 'video') && typeof prompt === 'string' && /@image\d/i.test(prompt)) {
        const slots = filterAiInputSlots(node.id, mode, executableGraph.edges, executableGraph.nodes).acceptedSlots;
        const ids = slots.filter((slot) => slot.type === 'image').map((slot) => slot.id);
        const missing = imageMentions(prompt, promptImageRefs, ids).find((mention) => !mention.number);
        if (missing) {
          nodeWarnings[node.id] = `参考图引用 ${missing.token} 已失效，请重新选择图片或删除标签。`;
          continue;
        }
      }
      if (state.workflowRuntimeConfigs.length === 0) continue;
      const model = typeof node.data.model === 'string' ? node.data.model.trim() : '';
      const separator = model.indexOf('::');
      const config = separator > 0 ? configs.find((item) => item.id === model.slice(0, separator)) : undefined;
      if (separator > 0 && !config) {
        nodeWarnings[node.id] = '所选模型的连接已停用或移除，请重新选择模型。';
      } else if (config ? !config.apiKeySet && !config.apiKey?.trim() : !hasCredentials) {
        nodeWarnings[node.id] = '缺少 API Key，请配置模型连接。';
      } else if (!model) {
        nodeWarnings[node.id] = '请选择已启用的项目模型。';
      } else if (config) {
        const projectModel = normalizeProjectModels(config.projectModels).find(
          (item) => item.modelId === model.slice(separator + 2),
        );
        if (!projectModel?.configured || projectModel.type !== (node.data.mode || 'chat')) {
          nodeWarnings[node.id] = '所选模型不可用或能力不匹配，请检查项目模型设置。';
        }
      }
    }

    if (state.workflowId === 'starter_image_to_image') {
      const reference = executableGraph.nodes.find((node) => node.id === 'reference' && node.type === 'io');
      if (
        reference &&
        executableGraph.edges.some((edge) => edge.source === reference.id && edge.target === 'generate') &&
        !executableGraph.edges.some((edge) => edge.target === reference.id) &&
        !reference.data.fileUrl &&
        !(Array.isArray(reference.data.content) && reference.data.content.some(Boolean))
      ) {
        nodeWarnings[reference.id] = '请添加参考图或绘制草图。';
      }
    }

    if (Object.keys(nodeWarnings).length > 0) {
      set({
        nodeWarnings,
        workflowWarningMessage: '请修复以下问题后再执行工作流。',
      });
      return;
    }

    const requestedAt = Date.now();
    set(
      createExecutionStartPatch(options.targetNodeId ? '正在准备运行到节点...' : '准备执行工作流...', [
        {
          id: `log_${gid()}`,
          timestamp: Date.now(),
          level: 'info',
          message: options.targetNodeId
            ? `从 ${getNodeDisplayName(targetNode || undefined, state.nodes)} 开始跑`
            : `「${state.workflowName}」动了`,
          details: {
            nodeCount: executableGraph.nodes.length,
            edgeCount: executableGraph.edges.length,
            ...(options.targetNodeId ? { targetNodeId: options.targetNodeId } : {}),
          },
        },
      ]),
    );

    // Reorder edges for multi-input nodes (ai) based on inputOrder
    const sortedEdges = sortEdgesByInputOrder(executableGraph.nodes, executableGraph.edges);

    // Collect per-edge accepted IO file indices for _rawContent trimming.
    // IMPORTANT: Do NOT drop any edges here — dropping an edge breaks the
    // topological dependency graph sent to the backend. Mid-stream IO nodes
    // have empty data before execution, so slot expansion yields zero slots
    // and acceptedEdgeIds would not include their incoming edges, resulting
    // in those edges being removed from the payload and breaking execution
    // order (e.g. Ai starting before upstream IO completes).
    const ioFileTrimMap = new Map<string, Set<number>>(); // edgeId → accepted fileIdx
    for (const node of executableGraph.nodes) {
      if (node.type !== 'ai') continue;
      const nodeData = (node.data || {}) as Record<string, unknown>;
      const mode = (nodeData.mode as string) || 'chat';
      const result = filterAiInputSlots(node.id, mode, sortedEdges, executableGraph.nodes);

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
      const rawImageIds: number[] = [];
      const appendFile = (value: string, fid: number) => {
        rawFiles.push(value);
        if (value.startsWith('data:image/')) rawImageIds.push(fid);
      };
      if (fileIds?.length) {
        const fileOrder: number[] = (nd._fileOrder as number[]) || [];
        const content: string[] = Array.isArray(nd.content) ? (nd.content as string[]) : [];
        const orderMap = new Map(fileOrder.map((id, i) => [id, i]));
        const sortedEntries = fileIds
          .map((fid, idx) => ({ fid, idx, order: orderMap.get(fid) ?? 9999 }))
          .sort((a, b) => a.order - b.order || a.idx - b.idx);
        try {
          for (const { fid, idx } of sortedEntries) {
            // If trim map exists and this IO feeds ai nodes, only include accepted file indices
            if (acceptedIndices && !acceptedIndices.has(idx)) continue;
            const b64 = fileRawStore.getBase64(fid);
            if (b64) {
              appendFile(b64, fid);
            } else {
              // fileRawStore is empty after page refresh; fall back to server URL
              const url = content[idx];
              if (typeof url === 'string' && url.startsWith('data:')) {
                appendFile(url, fid);
              } else if (typeof url === 'string' && /^(\/api\/(files|outputs)\/|https?:\/\/)/.test(url)) {
                try {
                  const response = await fetch(url);
                  if (response.ok) {
                    const blob = await response.blob();
                    const fetchedB64 = await new Promise<string>((resolve, reject) => {
                      const reader = new FileReader();
                      reader.onload = () => resolve(String(reader.result));
                      reader.onerror = () => reject(new Error('read failed'));
                      reader.readAsDataURL(blob);
                    });
                    appendFile(fetchedB64, fid);
                  }
                } catch {
                  /* fetch failed, skip this file */
                }
              }
            }
          }
        } catch {
          /* fileRawStore not available, skip */
        }
      }

      // ── Detect passthrough IO nodes (have incoming edges from upstream) ──
      const incomingEdges = payload.edges.filter((e) => e.target === pnode.id && e.targetHandle !== 'output');
      const isPassthrough = incomingEdges.length > 0;

      // Combine text + files into _rawContent for backend executor (text first)
      // Skip for passthrough IO nodes: their _rawContent is assembled from upstream below
      if (!isPassthrough && (nodeText || rawFiles.length > 0)) {
        const combined: string[] = [];
        if (nodeText) combined.push(nodeText);
        combined.push(...rawFiles);
        if (!fileIds?.length && Array.isArray(nd.content)) {
          combined.push(...nd.content.filter((item) => typeof item === 'string' && /^(data:|https?:|\/api\/)/.test(item)));
        }
        nd._rawContent = combined.length === 1 ? combined[0] : combined;
        nd._rawImageIds = rawImageIds;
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
          const assembledImageIds = [...rawImageIds];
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

                try {
                  for (const { fid, idx } of matchingFiles) {
                    const b64 = fileRawStore.getBase64(fid);
                    if (b64) {
                      assembledFiles.push(b64);
                      if (type === 'image') assembledImageIds.push(fid);
                      assembledFileTypes.push(upType);
                    } else {
                      const url = upContent[idx];
                      if (
                        url &&
                        typeof url === 'string' &&
                        (url.startsWith('/api/files/') || (url.startsWith('http') && !url.startsWith('blob:')))
                      ) {
                        try {
                          const response = await fetch(url);
                          if (response.ok) {
                            const blob = await response.blob();
                            const fetchedB64 = await new Promise<string>((resolve, reject) => {
                              const reader = new FileReader();
                              reader.onload = () => resolve(String(reader.result));
                              reader.onerror = () => reject(new Error('read failed'));
                              reader.readAsDataURL(blob);
                            });
                            assembledFiles.push(fetchedB64);
                            if (type === 'image') assembledImageIds.push(fid);
                            assembledFileTypes.push(upType);
                          }
                        } catch {
                          /* fetch failed, skip this file */
                        }
                      }
                    }
                  }
                } catch {
                  /* fileRawStore not available, skip */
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
            nd._rawImageIds = assembledImageIds;
          }
        }
      }
    }

    const runtimeApiConfig =
      state.workflowRuntimeConfigs.length > 0 ? { configs: state.workflowRuntimeConfigs } : undefined;

    const callbacks: api.SSECallbacks = {
      onStreamDisconnect: (message) => {
        if (get().currentRunId) {
          set({ executionMessage: '连接已断开，正在查询运行状态…' });
          void get().syncExecutionRunStatus();
          return;
        }
        callbacks.onWorkflowError?.({ error: message });
      },
      onNodeStart: (data) => {
        const nodeLabel = getNodeDisplayNameById(data.nodeId, get().nodes);
        get().addExecutionLog({
          level: 'info',
          message: `${nodeLabel} 上场，第 ${data.index + 1}/${data.total} 轮`,
          nodeId: data.nodeId,
          details: data,
        });
        set((currentState) => {
          const startedCount = (currentState.nodeExecutionStartedCounts[data.nodeId] || 0) + 1;
          const activeCount = (currentState.nodeExecutionActiveCounts[data.nodeId] || 0) + 1;
          const expectedCount = Math.max(
            currentState.nodeExecutionExpectedCounts[data.nodeId] || 0,
            startedCount,
          );

          return {
            executionProgress: { current: data.index + 1, total: data.total },
            executionMessage: `正在执行：${nodeLabel}`,
            executingNodeId: data.nodeId,
            nodeExecStatus: {
              ...currentState.nodeExecStatus,
              [data.nodeId]: 'running',
            },
            nodeExecutionStartedAt: {
              ...currentState.nodeExecutionStartedAt,
              [data.nodeId]: currentState.nodeExecutionStartedAt[data.nodeId] || Date.now(),
            },
            nodeExecutionTime: {
              ...currentState.nodeExecutionTime,
              [data.nodeId]: 0,
            },
            nodeExecutionActiveCounts: {
              ...currentState.nodeExecutionActiveCounts,
              [data.nodeId]: activeCount,
            },
            nodeExecutionStartedCounts: {
              ...currentState.nodeExecutionStartedCounts,
              [data.nodeId]: startedCount,
            },
            nodeExecutionExpectedCounts: {
              ...currentState.nodeExecutionExpectedCounts,
              [data.nodeId]: expectedCount,
            },
          };
        });
      },
      onNodeProgress: (data) => {
        const nodeLabel = getNodeDisplayNameById(data.nodeId, get().nodes);
        get().addExecutionLog({
          level: 'info',
          message: data.message || `${nodeLabel} 跑着……`,
          nodeId: data.nodeId,
          details: formatLogDetails(data.message || data),
        });
        set({
          executionMessage: `正在执行：${nodeLabel}`,
          executingNodeId: data.nodeId,
        });
      },
      onNodeComplete: (data) => {
        const nodeLabel = getNodeDisplayNameById(data.nodeId, get().nodes);
        const sanitizedOutputs = sanitizeNodeOutputs(data.outputs);
        get().addExecutionLog({
          level: 'success',
          message: `${nodeLabel} 搞定 · ${formatHumanDuration(data.duration)}`,
          nodeId: data.nodeId,
          details: formatLogDetails(data.logOutputs ?? sanitizedOutputs),
        });
        set((currentState) => {
          const persistIoOutput = shouldPersistIoOutput(currentState, data.nodeId, sanitizedOutputs);
          const activeCount = Math.max(0, (currentState.nodeExecutionActiveCounts[data.nodeId] || 0) - 1);
          const completedCount = (currentState.nodeExecutionCompletedCounts[data.nodeId] || 0) + 1;
          const expectedCount = Math.max(
            currentState.nodeExecutionExpectedCounts[data.nodeId] || 0,
            completedCount,
          );
          const allKnownExecutionsCompleted = activeCount === 0 && completedCount >= expectedCount;
          const startedAt = currentState.nodeExecutionStartedAt[data.nodeId];
          const aggregateDuration = startedAt ? Math.max(0, Date.now() - startedAt) : data.duration;
          return {
            executionMessage: `${nodeLabel} 执行完成`,
            nodes: persistIoOutput
              ? currentState.nodes.map((node) =>
                  node.id === data.nodeId
                    ? {
                        ...node,
                        data: {
                          ...node.data,
                          ...(persistIoOutput ? buildIoOutputMetadata(sanitizedOutputs.result) : {}),
                        },
                      }
                    : node,
                )
              : currentState.nodes,
            hasUnsavedChanges: persistIoOutput ? true : currentState.hasUnsavedChanges,
            nodeExecStatus: {
              ...currentState.nodeExecStatus,
              [data.nodeId]: allKnownExecutionsCompleted ? 'success' : 'running',
            },
            nodeExecutionTime: {
              ...currentState.nodeExecutionTime,
              [data.nodeId]: allKnownExecutionsCompleted ? aggregateDuration : 0,
            },
            nodeExecutionActiveCounts: {
              ...currentState.nodeExecutionActiveCounts,
              [data.nodeId]: activeCount,
            },
            nodeExecutionCompletedCounts: {
              ...currentState.nodeExecutionCompletedCounts,
              [data.nodeId]: completedCount,
            },
            nodeExecutionExpectedCounts: {
              ...currentState.nodeExecutionExpectedCounts,
              [data.nodeId]: expectedCount,
            },
            nodeOutputs: {
              ...currentState.nodeOutputs,
              [data.nodeId]: sanitizedOutputs,
            },
            aiResultOutputs: AI_RESULT_NODE_TYPES.has(
              currentState.nodes.find((node) => node.id === data.nodeId)?.type || '',
            )
              ? {
                  ...currentState.aiResultOutputs,
                  [data.nodeId]: sanitizedOutputs,
                }
              : currentState.aiResultOutputs,
          };
        });
      },
      onNodeError: (data) => {
        const nodeLabel = getNodeDisplayNameById(data.nodeId, get().nodes);
        get().addExecutionLog({
          level: 'error',
          message: `${nodeLabel} 没跑通，点开看`,
          nodeId: data.nodeId,
          details: formatLogDetails(data.error),
        });
        set((currentState) => ({
          executionMessage: `${nodeLabel} 执行失败`,
          nodeExecStatus: {
            ...currentState.nodeExecStatus,
            [data.nodeId]: 'error',
          },
          nodeExecutionTime: {
            ...currentState.nodeExecutionTime,
            [data.nodeId]: currentState.nodeExecutionStartedAt[data.nodeId]
              ? Math.max(0, Date.now() - currentState.nodeExecutionStartedAt[data.nodeId])
              : 0,
          },
          nodeExecutionActiveCounts: {
            ...currentState.nodeExecutionActiveCounts,
            [data.nodeId]: Math.max(0, (currentState.nodeExecutionActiveCounts[data.nodeId] || 0) - 1),
          },
          nodeErrors: {
            ...currentState.nodeErrors,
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
        saveActiveRunSnapshot({
          runId: data.runId,
          workflowId: data.workflowId,
          source: data.source,
          snapshotVersion: data.snapshotVersion,
        });
        set({ currentRunId: data.runId, lastExecutionRunId: data.runId });
        // 落盘日志由 workflow-run-logger 处理，面板不展示
      },
      onWorkflowComplete: (data) => {
        clearActiveRunSnapshot();
        const latestState = get();
        const nextAiResultOutputs = Object.fromEntries(
          latestState.nodes
            .filter((node) => AI_RESULT_NODE_TYPES.has(node.type || '') && latestState.nodeOutputs[node.id])
            .map((node) => [node.id, latestState.nodeOutputs[node.id]]),
        );
        get().addExecutionLog({
          level: data.failCount > 0 ? 'error' : 'success',
          message: `画布收工 · ${data.successCount} 步成 ${data.failCount} 步败 · ${formatHumanDuration(data.totalDuration)}`,
          details: formatLogDetails(data),
        });
        const isPartialFailure = data.failCount > 0;
        set({
          isExecuting: false,
          executionProgress: null,
          executionMessage: isPartialFailure ? '工作流执行完成，但有节点失败' : '工作流执行完成',
          currentRunId: null,
          lastExecutionRunId: get().lastExecutionRunId,
          executingNodeId: null,
          lastExecutionStatus: isPartialFailure ? 'error' : 'success',
          lastExecutionTime: data.totalDuration,
          lastExecutionSummary: {
            successCount: data.successCount,
            failCount: data.failCount,
            totalDuration: data.totalDuration,
          },
          aiResultOutputs: nextAiResultOutputs,
        });
        notifyWorkflowComplete(
          isPartialFailure ? '工作流执行完成（部分失败）' : '工作流执行完成',
          `${data.successCount} 成功 / ${data.failCount} 失败 · ${data.totalDuration}ms`,
        );
      },
      onWorkflowError: (data) => {
        clearActiveRunSnapshot();
        get().addExecutionLog({
          level: 'error',
          message: '画布停了，没跑完',
          details: formatLogDetails(data.error),
        });
        set({
          isExecuting: false,
          executionProgress: null,
          executionMessage: '工作流执行失败',
          currentRunId: null,
          lastExecutionRunId: get().lastExecutionRunId,
          executingNodeId: null,
          lastExecutionStatus: 'error',
          lastExecutionError: data.error || '未知错误',
          lastExecutionTime: data.totalDuration ?? Date.now() - requestedAt,
          lastExecutionSummary: null,
        });
        notifyWorkflowComplete('工作流执行失败', typeof data.error === 'string' ? data.error : '发生未知错误');
      },
    };
    if (runtimeApiConfig) {
      await api.executeWorkflow(
        state.workflowId,
        { name: state.workflowName, nodes: payload.nodes, edges: payload.edges },
        callbacks,
        runtimeApiConfig,
      );
    } else {
      await api.executeWorkflow(
        state.workflowId,
        { name: state.workflowName, nodes: payload.nodes, edges: payload.edges },
        callbacks,
      );
    }
  };

  return {
    executeWorkflow: async () => {
      await runWorkflow();
    },

    executeWorkflowToNode: async (nodeId: string) => {
      await runWorkflow({ targetNodeId: nodeId });
    },

    cancelWorkflowExecution: async () => {
      const state = get();
      if (!state.isExecuting) return;

      get().addExecutionLog({
        level: 'info',
        message: '用户请求停止工作流',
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
        isExecuting: true,
        executionMessage: state.executionMessage || '已恢复工作流执行状态...',
        currentRunId: status.runId,
        lastExecutionRunId: status.runId,
        lastExecutionStatus: null,
        lastExecutionError: null,
      }));

      get().addExecutionLog({
        level: 'info',
        message: '已恢复执行运行状态',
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
        if (!state.isExecuting) {
          set({
            isExecuting: true,
            executionMessage: '\u5df2\u91cd\u65b0\u8fde\u63a5\u5230\u5de5\u4f5c\u6d41\u6267\u884c...',
          });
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
          message:
            syncedStatus.status === 'cancelled'
              ? '\u5de5\u4f5c\u6d41\u6267\u884c\u5df2\u505c\u6b62'
              : '\u5de5\u4f5c\u6d41\u6267\u884c\u5931\u8d25',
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
