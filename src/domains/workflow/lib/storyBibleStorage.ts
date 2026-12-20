export type StoryBibleKind = 'character' | 'world' | 'brand';

export interface StoryBibleEntry {
  id: string;
  kind: StoryBibleKind;
  name: string;
  traits: string;
  forbidden?: string;
}

export interface StoryBibleUpdatedDetail {
  scopeKey: string;
  entries: StoryBibleEntry[];
}

export const STORY_BIBLE_UPDATED_EVENT = 'suelr:story-bible-updated';
const STORY_BIBLE_STORAGE_PREFIX = 'suelr_story_bible_v1:';

const KIND_CONTEXT_LABELS: Record<StoryBibleKind, string> = {
  character: '角色',
  world: '世界观',
  brand: '品牌',
};

export const STORY_BIBLE_TEMPLATES: ReadonlyArray<StoryBibleEntry> = [
  {
    id: 'tpl-character-lead',
    kind: 'character',
    name: '主角外貌卡',
    traits: '25岁东亚女性，齐肩黑发微卷，琥珀色眼眸，左颊浅酒窝，身穿米白色风衣与银色细框眼镜，自然淡妆',
    forbidden: '发色变化、年龄偏移、面部畸变、多余配饰',
  },
  {
    id: 'tpl-world-style',
    kind: 'world',
    name: '视觉画风卡',
    traits: '35mm 电影胶片质感，低饱和青橙色调，柔和丁达尔逆光，细腻胶片颗粒，克制留白构图',
    forbidden: '廉价塑料感3D、过度锐化、高饱和荧光色、杂乱水印',
  },
  {
    id: 'tpl-brand-guide',
    kind: 'brand',
    name: '品牌规范卡',
    traits: '极简现代商业美学，主色暖岩灰与香槟金点缀，柔和棚拍漫反射光，主体居中突出材质与轮廓',
    forbidden: '杂乱促销贴纸、畸变文字、低质拼贴、竞品标识',
  },
];

function normalizeScopeKey(scopeKey?: string): string {
  const trimmed = typeof scopeKey === 'string' ? scopeKey.trim() : '';
  return trimmed || 'default';
}

export function getStoryBibleStorageKey(scopeKey?: string): string {
  return `${STORY_BIBLE_STORAGE_PREFIX}${normalizeScopeKey(scopeKey)}`;
}

function isStoryBibleKind(value: unknown): value is StoryBibleKind {
  return value === 'character' || value === 'world' || value === 'brand';
}

function normalizeEntry(raw: unknown): StoryBibleEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const traits = typeof record.traits === 'string' ? record.traits.trim() : '';
  const kind: StoryBibleKind = isStoryBibleKind(record.kind) ? record.kind : 'character';
  if (!id || !name || !traits) return null;

  const forbidden = typeof record.forbidden === 'string' ? record.forbidden.trim() : '';
  return forbidden ? { id, kind, name, traits, forbidden } : { id, kind, name, traits };
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadStoryBible(scopeKey?: string): StoryBibleEntry[] {
  const storage = getSafeStorage();
  if (!storage) return [];

  try {
    const raw = storage.getItem(getStoryBibleStorageKey(scopeKey));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeEntry).filter((entry): entry is StoryBibleEntry => entry !== null);
  } catch {
    return [];
  }
}

export function saveStoryBible(entries: StoryBibleEntry[], scopeKey?: string): void {
  const normalizedScope = normalizeScopeKey(scopeKey);
  const normalized = entries.map(normalizeEntry).filter((entry): entry is StoryBibleEntry => entry !== null);
  const storage = getSafeStorage();

  if (storage) {
    try {
      storage.setItem(getStoryBibleStorageKey(normalizedScope), JSON.stringify(normalized));
    } catch {
      // Ignore storage quota or private mode failures
    }
  }

  if (
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function' &&
    typeof CustomEvent === 'function'
  ) {
    window.dispatchEvent(
      new CustomEvent<StoryBibleUpdatedDetail>(STORY_BIBLE_UPDATED_EVENT, {
        detail: { scopeKey: normalizedScope, entries: normalized },
      }),
    );
  }
}

export function formatStoryBibleContext(entries: StoryBibleEntry[], selectedIds?: string[]): string {
  if (!Array.isArray(selectedIds) || selectedIds.length === 0 || !Array.isArray(entries) || entries.length === 0) {
    return '';
  }

  const selectedSet = new Set(selectedIds.map((id) => String(id).trim()).filter(Boolean));
  if (selectedSet.size === 0) return '';

  const lines: string[] = [];
  for (const entry of entries) {
    if (!selectedSet.has(entry.id)) continue;
    const name = entry.name.trim();
    const traits = entry.traits.trim();
    if (!name || !traits) continue;

    const kindLabel = KIND_CONTEXT_LABELS[entry.kind] || '角色';
    const forbidden = entry.forbidden?.trim();
    const base = `【${kindLabel}】${name}：${traits}`;
    lines.push(forbidden ? `${base}；禁用：${forbidden}` : base);
  }

  return lines.join('\n');
}
