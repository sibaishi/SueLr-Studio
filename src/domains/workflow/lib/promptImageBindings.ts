import { imageMentions, legacyImageId, readImageBindings } from '@/shared/workflow/prompt-images';
import type { Edge, Node } from '@xyflow/react';
import { filterAiInputSlots } from './store/helpers';
import { resolveWorkflowConnections } from './executionGraph';

// Copying a subgraph assigns new edge IDs. Uncopied sources must stay missing.
export function remapImageBindings(nodes: Node[], edges: Map<string, string>) {
  return nodes.map((node) => {
    const bindings = readImageBindings(node.data.promptImageRefs);
    if (node.type !== 'ai' || !bindings.length) return node;
    const data = { ...node.data };
    data.promptImageRefs = bindings.map((ref) => {
      const { id } = ref;
      const index = id.search(/\/(?:f\d+|legacy-\d+-\d+)$/);
      const edge = edges.get(id) ?? (index < 0 ? undefined : edges.get(id.slice(0, index)));
      return { ...ref, id: edge ? edge + (edges.has(id) ? '' : id.slice(index)) : id };
    });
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
// The first file edit on legacy IO nodes also assigns real file IDs to their original URLs.
export function refreshImageBindings(nodes: Node[], edges: Edge[]) {
  const connections = resolveWorkflowConnections(nodes, edges);
  return nodes.map((node) => {
    const { mode, prompt, promptImageRefs } = node.data;
    if (node.type !== 'ai' || (mode !== 'image' && mode !== 'video') || typeof prompt !== 'string') return node;
    const bindings = readImageBindings(promptImageRefs);
    if (!bindings.length) return node;
    const slots = filterAiInputSlots(node.id, mode, connections, nodes).acceptedSlots.filter(
      (slot) => slot.type === 'image',
    );
    const aliases = new Map<string, string>();
    if (bindings.some(({ id }) => id.includes('/legacy-'))) {
      for (const slot of slots) {
        if (slot.fileId === undefined || slot.fileIdx === undefined) continue;
        const content = nodes.find((n) => n.id === slot.sourceNodeId)?.data.content;
        const value = Array.isArray(content) && content[slot.fileIdx];
        if (typeof value === 'string') aliases.set(legacyImageId(slot.edgeId, value), slot.id);
      }
    }
    const refs = bindings.map((ref) => ({ ...ref, id: aliases.get(ref.id) ?? ref.id }));
    const mentions = imageMentions(
      prompt,
      refs,
      slots.map((slot) => slot.id),
    );
    let cursor = 0;
    let updated = '';
    const nextRefs = mentions.map(({ offset, token, number, id }) => {
      updated += prompt.slice(cursor, offset);
      const label = number ? `@image${number}` : token;
      const ref = { offset: updated.length, id, length: label.length };
      updated += label;
      cursor = offset + token.length;
      return ref;
    });
    updated += prompt.slice(cursor);
    if (updated === prompt && nextRefs.every((ref, i) => bindings[i]?.id === ref.id)) return node;
    return { ...node, data: { ...node.data, prompt: updated, promptImageRefs: nextRefs } };
  });
}
