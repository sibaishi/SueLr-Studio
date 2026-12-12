// Offsets are UTF-16 positions in the plain prompt. Repeated mentions have independent bindings.
export type ImageBinding = { offset: number; id: string; length?: number };
export type ImageMention = ImageBinding & { token: string; number: number };

export function readImageBindings(value: unknown): ImageBinding[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item) =>
      Number.isSafeInteger(item?.offset) &&
      typeof item.id === 'string' &&
      (item.length === undefined || Number.isSafeInteger(item.length)),
  );
}

export function imageMentions(prompt: string, bindings: unknown, ids: string[]): ImageMention[] {
  const saved = new Map(readImageBindings(bindings).map((ref) => [ref.offset, ref]));
  const mentions: ImageMention[] = [];
  for (const match of prompt.matchAll(/@image(\d+)/gi)) {
    const offset = match.index;
    const known = saved.get(offset);
    // A digit typed immediately after an existing chip is part of the prose.
    const token = known?.length && known.length >= 7 ? match[0].slice(0, known.length) : match[0];
    const previous = mentions.at(-1);
    const adjacent = previous && previous.offset + previous.token.length === offset;
    if (
      known === undefined &&
      ((!adjacent && /[\w.+-]/.test(prompt[offset - 1] || '')) || /\w/.test(prompt[offset + token.length] || ''))
    )
      continue;
    const id = known?.id || ids[Number(match[1]) - 1] || '';
    const number = id ? ids.indexOf(id) + 1 : 0;
    mentions.push({ offset, token, id, number, length: token.length });
  }
  return mentions;
}

export function formatImagePrompt(prompt: string, mentions: ImageMention[], label: (number: number) => string) {
  let result = '';
  let cursor = 0;
  for (const { offset, token, number } of mentions) {
    if (!number) throw new Error(`参考图引用 ${token} 已失效，请重新选择图片或删除标签。`);
    result += prompt.slice(cursor, offset) + label(number);
    cursor = offset + token.length;
  }
  return result + prompt.slice(cursor);
}

// Legacy IO nodes may contain only URLs/data, without a file ID. Never persist the image bytes in a binding.
export function legacyImageId(edgeId: string, value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return `${edgeId}/legacy-${value.length}-${hash >>> 0}`;
}
