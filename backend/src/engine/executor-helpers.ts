import { activePromptFields } from '../../../src/shared/workflow/prompt-images.ts';
import { WORKFLOW_SSE_EVENTS } from '../platform/logging/workflow-events.ts';
import { getNodeTypeLabel } from './contracts/node-registry.ts';
import { classifyByValue } from './nodes/ai/helpers.ts';
import { inputMediaIds } from './nodes/ai/prompt-images.ts';
import type { WorkflowNode } from './nodes/types.ts';

type WorkflowEdge = {
  id?: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
};

type WorkflowOutputs = Record<string, Record<string, unknown> | undefined>;

type SendSSE = (event: string, data: Record<string, unknown>) => unknown;

export function getNodeDisplayName(node: WorkflowNode | undefined, nodes: WorkflowNode[]): string {
  if (!node) return '未知节点';
  const baseLabel = getNodeTypeLabel(String(node.type || ''));
  const sameTypeNodes = nodes.filter((item) => item.type === node.type);
  if (sameTypeNodes.length <= 1) return baseLabel;
  const index = sameTypeNodes.findIndex((item) => item.id === node.id);
  return index >= 0 ? `${baseLabel} ${index + 1}` : baseLabel;
}

export function failWorkflowAtNode({
  node,
  nodes,
  index,
  total,
  error,
  sendSSE,
}: {
  node: WorkflowNode;
  nodes: WorkflowNode[];
  index: number;
  total: number;
  error: string;
  sendSSE: SendSSE;
}): never {
  const nodeLabel = getNodeDisplayName(node, nodes);
  sendSSE(WORKFLOW_SSE_EVENTS.NODE_STARTED, {
    nodeId: node.id,
    nodeType: node.type,
    index,
    total,
  });
  sendSSE(WORKFLOW_SSE_EVENTS.NODE_FAILED, {
    nodeId: node.id,
    error,
  });
  const terminationError = new Error(error || `${nodeLabel} 执行失败`) as Error & {
    workflowTerminated?: boolean;
    nodeErrorAlreadySent?: boolean;
  };
  terminationError.workflowTerminated = true;
  terminationError.nodeErrorAlreadySent = true;
  throw terminationError;
}

export function validateWorkflow(nodes: WorkflowNode[], edges: WorkflowEdge[], supportedTypes: Set<string>): void {
  const nodeIds = new Set(nodes.map((node) => node.id));
  if (nodeIds.size !== nodes.length) {
    throw new Error('存在重复的节点 ID');
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.source)) {
      throw new Error(`连线引用了不存在的源节点: ${edge.source}`);
    }
    if (!nodeIds.has(edge.target)) {
      throw new Error(`连线引用了不存在的目标节点: ${edge.target}`);
    }
  }

  for (const node of nodes) {
    if (!supportedTypes.has(String(node.type || ''))) {
      throw new Error(`不支持的节点类型: ${node.type}`);
    }
  }
}

export function topoSort(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
  const inDegree: Record<string, number> = {};
  const adjacency: Record<string, string[]> = {};

  nodes.forEach((node) => {
    if (!node.id) return;
    inDegree[node.id] = 0;
    adjacency[node.id] = [];
  });

  edges.forEach((edge) => {
    inDegree[edge.target] = (inDegree[edge.target] || 0) + 1;
    if (adjacency[edge.source]) {
      adjacency[edge.source].push(edge.target);
    }
  });

  const queue = nodes.filter((node) => node.id && inDegree[node.id] === 0).map((node) => String(node.id));
  const result: WorkflowNode[] = [];

  while (queue.length > 0) {
    const nodeId = queue.shift();
    const node = nodes.find((item) => item.id === nodeId);
    if (node) result.push(node);

    for (const target of adjacency[String(nodeId)] || []) {
      inDegree[target] -= 1;
      if (inDegree[target] === 0) {
        queue.push(target);
      }
    }
  }

  if (result.length !== nodes.length) {
    throw new Error('工作流中存在循环依赖，请检查节点连线');
  }

  return result;
}

function resolveLegacyOutputAlias(sourceOutput: Record<string, unknown> | undefined, sourceHandle?: string): unknown {
  if (!sourceOutput || typeof sourceOutput !== 'object') return undefined;

  if (sourceHandle === 'image' && Array.isArray(sourceOutput.images)) {
    return sourceOutput.images[0];
  }

  if (sourceHandle === 'images' && sourceOutput.image !== undefined) {
    return Array.isArray(sourceOutput.image) ? sourceOutput.image : [sourceOutput.image];
  }

  if (sourceHandle === 'video' && Array.isArray(sourceOutput.videos)) {
    return sourceOutput.videos[0];
  }

  if (sourceHandle === 'videos' && sourceOutput.video !== undefined) {
    return Array.isArray(sourceOutput.video) ? sourceOutput.video : [sourceOutput.video];
  }

  if (sourceHandle === 'audio' && Array.isArray(sourceOutput.audios)) {
    return sourceOutput.audios[0];
  }

  if (sourceHandle === 'audios' && sourceOutput.audio !== undefined) {
    return Array.isArray(sourceOutput.audio) ? sourceOutput.audio : [sourceOutput.audio];
  }

  return undefined;
}

function applyAiSelectedOutputFilter(value: unknown, sourceNode: WorkflowNode | undefined): unknown {
  if (sourceNode?.type !== 'ai' || !Array.isArray(value) || value.length <= 1) return value;
  const raw = sourceNode.data?.selectedOutputIndices;
  if (!Array.isArray(raw) || raw.length === 0) return value;
  const indices = Array.from(
    new Set(
      raw
        .map((entry) => (typeof entry === 'number' ? Math.trunc(entry) : Number.NaN))
        .filter((index) => Number.isInteger(index) && index >= 0 && index < value.length),
    ),
  ).sort((a, b) => a - b);
  if (indices.length === 0 || indices.length >= value.length) return value;
  const subset = indices.map((index) => value[index]);
  return subset.length === 1 ? subset[0] : subset;
}

// Native panels can interleave individual files from the same edge with
// other inputs. Keep each value, reference ID and source together when sorting.
function slotOrderFor(node: WorkflowNode) {
  const order = node.data?.inputOrder;
  if (!order || typeof order !== 'object' || Array.isArray(order)) return null;
  const ranks = new Map<string, Map<string, number>>();
  for (const [kind, keys] of Object.entries(order)) {
    if (!['text', 'image', 'video', 'audio'].includes(kind) || !Array.isArray(keys)) continue;
    if (!keys.some((key) => typeof key === 'string' && /\/(?:f.+|text|out_\d+|pass_\d+)$/.test(key))) continue;
    ranks.set(kind, new Map(keys.map((key, index) => [key, index])));
  }
  return ranks.size ? ranks : null;
}

export function collectInputs(
  node: WorkflowNode,
  edges: WorkflowEdge[],
  outputs: WorkflowOutputs,
  nodes?: WorkflowNode[],
): Record<string, unknown> {
  const collected: Record<string, unknown[]> = {};
  const typeMap = nodes
    ? new Map(nodes.filter((n) => n.id && n.type).map((n) => [String(n.id), String(n.type)]))
    : null;
  const collectedTypes: Record<string, string[]> = {};
  const collectedEdgeIds: Record<string, string[]> = {};
  const isAi = node.type === 'ai';
  const prompts = isAi
    ? activePromptFields(node.data ?? {})
        .map((field) => node.data?.[field])
        .join('\n')
    : '';
  let labels: string[] = [];
  const order = isAi || node.type === 'io' ? slotOrderFor(node) : null;
  const media = (['image', 'video', 'audio'] as const).filter(
    (type) => order?.has(type) || new RegExp(`@${type}\\d`, 'i').test(prompts),
  );
  const mediaIds: Record<string, string[][]> = { image: [], video: [], audio: [] };
  edges
    .filter((edge) => edge.target === node.id)
    .forEach((edge) => {
      const sourceOutput = outputs[edge.source];
      if (sourceOutput) {
        const sourceNode = nodes?.find((n) => n.id === edge.source);
        const sourceHandle = edge.sourceHandle || '';
        const targetHandle = edge.targetHandle || '';
        const directValue = sourceOutput[sourceHandle];
        const rawValue = directValue !== undefined ? directValue : resolveLegacyOutputAlias(sourceOutput, sourceHandle);
        const value = applyAiSelectedOutputFilter(rawValue, sourceNode);
        if (value !== undefined) {
          if ((isAi || order) && targetHandle === 'input') {
            labels.push(
              String(
                sourceNode?.data?.label ||
                  sourceNode?.data?.title ||
                  (sourceNode?.type && prompts.includes('{{') ? getNodeTypeLabel(sourceNode.type) : ''),
              ),
            );
            for (const type of media)
              mediaIds[type].push(inputMediaIds(String(edge.id || ''), sourceNode, value, type));
          }
          const collectedValues = collected[targetHandle] || [];
          collectedValues.push(value);
          collected[targetHandle] = collectedValues;
          if (typeMap) {
            const sourceTypes = collectedTypes[targetHandle] || [];
            sourceTypes.push(typeMap.get(edge.source) || '');
            collectedTypes[targetHandle] = sourceTypes;
          }
          const sourceEdgeIds = collectedEdgeIds[targetHandle] || [];
          sourceEdgeIds.push(String(edge.id || ''));
          collectedEdgeIds[targetHandle] = sourceEdgeIds;
        }
      }
    });
  if (order && collected.input) {
    const slots = collected.input.flatMap((value, index) => {
      const edge = collectedEdgeIds.input[index];
      const counts = { text: 0, image: 0, video: 0, audio: 0 };
      return (Array.isArray(value) ? value : [value]).map((item, offset) => {
        const kind = classifyByValue(item) ?? 'text';
        const position = counts[kind]++;
        const id = mediaIds[kind]?.[index]?.[position];
        const ranks = order.get(kind);
        const rank =
          ranks?.get(kind === 'text' ? `${edge}/text` : (id ?? '')) ??
          ranks?.get(`${edge}/out_${offset}`) ??
          ranks?.get(`${edge}/pass_${offset}`) ??
          ranks?.get(edge);
        return { item, index, edge, kind, id, rank };
      });
    });
    if (slots.some((slot) => slot.rank !== undefined)) {
      // Only permute positions of the same modality. Unlisted items stay in source order.
      for (const kind of order.keys()) {
        const group = slots.filter((slot) => slot.kind === kind);
        group.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
        let next = 0;
        for (const [index, slot] of slots.entries()) {
          if (slot.kind === kind) slots[index] = group[next++];
        }
      }
      collected.input = slots.map((slot) => slot.item);
      collectedEdgeIds.input = slots.map((slot) => slot.edge);
      if (typeMap) collectedTypes.input = slots.map((slot) => collectedTypes.input[slot.index]);
      labels = slots.map((slot) => labels[slot.index]);
      for (const type of media) {
        mediaIds[type] = slots.map((slot) => (slot.kind === type && slot.id !== undefined ? [slot.id] : []));
      }
    }
  }
  const result: Record<string, unknown> = Object.fromEntries(
    Object.entries(collected).map(([key, values]) => [key, values.length === 1 ? values[0] : values]),
  );
  if (labels.some(Boolean)) result._inputLabels = labels;
  for (const type of media)
    result[{ image: '_inputImageIds', video: '_inputVideoIds', audio: '_inputAudioIds' }[type]] = mediaIds[type];
  if (typeMap) {
    for (const [handle, types] of Object.entries(collectedTypes)) {
      if (collected[handle].length > 0) {
        result[`_${handle}Types`] = types;
      }
    }
  }
  for (const [handle, edgeIds] of Object.entries(collectedEdgeIds)) {
    if (collected[handle].length > 0) {
      result[`_${handle}EdgeIds`] = edgeIds;
    }
  }
  return result;
}
