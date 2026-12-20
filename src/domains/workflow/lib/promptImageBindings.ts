import type { Edge, Node } from '@xyflow/react';
import { legacyImageId, promptMentions, readPromptBindings, referenceIds } from '@/shared/workflow/prompt-images';
import { resolveWorkflowConnections } from './executionGraph';
import { filterAiInputSlots } from './store/helpers';

const bindingKeys = ['promptRefs', 'systemPromptRefs', 'promptImageRefs'] as const;

// Copying a subgraph assigns new edge IDs. Uncopied sources must stay missing.
export function remapImageBindings(nodes: Node[], edges: Map<string, string>) {
  return nodes.map((node) => {
    if (node.type !== 'ai' || !bindingKeys.some((key) => readPromptBindings(node.data[key]).length)) return node;
    const data = { ...node.data };
    for (const key of bindingKeys) {
      if (!Array.isArray(data[key])) continue;
      data[key] = readPromptBindings(data[key]).map((ref) => {
        const { id } = ref;
        const index = id.search(/\/(?:text|f\d+|legacy-\d+-\d+)$/);
        const edge = edges.get(id) ?? (index < 0 ? undefined : edges.get(id.slice(0, index)));
        return { ...ref, id: edge ? edge + (edges.has(id) ? '' : id.slice(index)) : id };
      });
    }
    if (data.inputOrder && typeof data.inputOrder === 'object') {
      const remap = (ids: unknown) => (Array.isArray(ids) ? ids.map((id) => edges.get(id) ?? id) : ids);
      data.inputOrder = Array.isArray(data.inputOrder)
        ? remap(data.inputOrder)
        : Object.fromEntries(Object.entries(data.inputOrder).map(([type, ids]) => [type, remap(ids)]));
    }
    return { ...node, data };
  });
}

// Keep exported plain text readable after reorder, including transitions from 9 to 10.
export function refreshImageBindings(nodes: Node[], edges: Edge[]) {
  const connections = resolveWorkflowConnections(nodes, edges);
  return nodes.map((node) => {
    if (node.type !== 'ai' || !bindingKeys.some((key) => readPromptBindings(node.data[key]).length)) return node;
    const slots = filterAiInputSlots(node.id, String(node.data.mode || 'chat'), connections, nodes).acceptedSlots;
    const ids = referenceIds(slots);
    const aliases = new Map<string, string>();
    if (bindingKeys.some((key) => readPromptBindings(node.data[key]).some(({ id }) => id.includes('/legacy-')))) {
      for (const slot of slots) {
        if (slot.fileId === undefined || slot.fileIdx === undefined) continue;
        const content = nodes.find((n) => n.id === slot.sourceNodeId)?.data.content;
        const value = Array.isArray(content) && content[slot.fileIdx];
        if (typeof value === 'string') aliases.set(legacyImageId(slot.edgeId, value), slot.id);
      }
    }
    const patch: Record<string, unknown> = {};
    for (const field of ['prompt', 'systemPrompt'] as const) {
      const prompt = node.data[field];
      const key =
        field === 'systemPrompt' ? 'systemPromptRefs' : node.data.promptRefs ? 'promptRefs' : 'promptImageRefs';
      const bindings = readPromptBindings(node.data[key]);
      if (typeof prompt !== 'string' || !bindings.length) continue;
      const refs = bindings.map((ref) => ({ ...ref, id: aliases.get(ref.id) ?? ref.id }));
      const mentions = promptMentions(prompt, refs, ids);
      let cursor = 0;
      let updated = '';
      const nextRefs = mentions.map(({ offset, type, token, number, id }) => {
        updated += prompt.slice(cursor, offset);
        const label = number ? `@${type}${number}` : token;
        const ref = { offset: updated.length, id, length: label.length };
        updated += label;
        cursor = offset + token.length;
        return ref;
      });
      updated += prompt.slice(cursor);
      if (updated === prompt && nextRefs.every((ref, i) => bindings[i]?.id === ref.id)) continue;
      patch[field] = updated;
      patch[key] = nextRefs;
    }
    return Object.keys(patch).length ? { ...node, data: { ...node.data, ...patch } } : node;
  });
}
