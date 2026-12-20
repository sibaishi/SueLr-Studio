// Plain prompt offsets use UTF-16, as do DOM ranges. The ID follows a source across reordering.
export const referenceTypes = ['text', 'image', 'video', 'audio'] as const;
export type ReferenceType = (typeof referenceTypes)[number];
export type PromptBinding = { offset: number; id: string; length?: number };
export type PromptMention = PromptBinding & { type: ReferenceType; token: string; number: number };
export type ReferenceIds = Record<ReferenceType, string[]>;
export const referenceLabels = { text: '文本', image: '参考图', video: '参考视频', audio: '参考音频' };

// Switching to chat keeps the generation draft on the node. Only legacy chat templates use prompt.
export function activePromptFields(data: Record<string, unknown>): ('prompt' | 'systemPrompt')[] {
  if (data.mode && data.mode !== 'chat') return ['prompt'];
  if (Array.isArray(data.promptRefs) || Array.isArray(data.promptImageRefs)) return ['systemPrompt'];
  return ['systemPrompt', 'prompt'];
}

export function promptBindings(data: Record<string, unknown>, field: 'prompt' | 'systemPrompt') {
  return field === 'prompt' ? (data.promptRefs ?? data.promptImageRefs) : data.systemPromptRefs;
}

export function referenceIds(slots: { type: ReferenceType; id: string }[] = []): ReferenceIds {
  const ids: ReferenceIds = { text: [], image: [], video: [], audio: [] };
  for (const slot of slots) ids[slot.type].push(slot.id);
  return ids;
}

export function readPromptBindings(value: unknown): PromptBinding[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item) =>
      Number.isSafeInteger(item?.offset) &&
      item.offset >= 0 &&
      typeof item.id === 'string' &&
      (item.length === undefined || Number.isSafeInteger(item.length)),
  );
}

export function promptMentions(prompt: string, bindings: unknown, ids: ReferenceIds): PromptMention[] {
  const saved = new Map(readPromptBindings(bindings).map((ref) => [ref.offset, ref]));
  const mentions: PromptMention[] = [];
  for (const match of prompt.matchAll(/@(text|image|video|audio)(\d+)/gi)) {
    const offset = match.index;
    const type = match[1].toLowerCase() as ReferenceType;
    const known = saved.get(offset);
    // A digit typed immediately after an existing chip is part of the prose.
    const token = known?.length && known.length >= type.length + 2 ? match[0].slice(0, known.length) : match[0];
    const previous = mentions.at(-1);
    const adjacent = previous && previous.offset + previous.token.length === offset;
    if (
      !known &&
      ((!adjacent && /[\w.+-]/.test(prompt[offset - 1] || '')) || /\w/.test(prompt[offset + token.length] || ''))
    )
      continue;
    const id = known?.id || ids[type][Number(match[2]) - 1] || '';
    const number = id ? ids[type].indexOf(id) + 1 : 0;
    mentions.push({ offset, type, token, id, number, length: token.length });
  }
  return mentions;
}

export function missingReference({ type, token }: PromptMention) {
  return `${referenceLabels[type]}引用 ${token} 已失效，请重新选择素材或删除标签。`;
}

export function imageMentions(prompt: string, bindings: unknown, ids: string[]) {
  return promptMentions(prompt, bindings, { ...referenceIds(), image: ids }).filter(
    (mention) => mention.type === 'image',
  );
}

// Legacy IO nodes may contain only URLs/data, without a file ID. Never persist media bytes in a binding.
export function legacyImageId(edgeId: string, value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return `${edgeId}/legacy-${value.length}-${hash >>> 0}`;
}
