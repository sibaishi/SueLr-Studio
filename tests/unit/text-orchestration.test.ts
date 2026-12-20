import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hasPromptTag,
  PROMPT_TAG_CATEGORIES,
  togglePromptTag,
} from '@/domains/workflow/components/PromptLibraryPopover';
import {
  formatStoryBibleContext,
  getStoryBibleStorageKey,
  loadStoryBible,
  STORY_BIBLE_TEMPLATES,
  STORY_BIBLE_UPDATED_EVENT,
  type StoryBibleEntry,
  saveStoryBible,
} from '@/domains/workflow/lib/storyBibleStorage';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('storyBibleStorage', () => {
  let memoryStorage: Storage;

  beforeEach(() => {
    memoryStorage = createMemoryStorage();
    vi.stubGlobal('localStorage', memoryStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('provides 3 curated starter templates', () => {
    expect(STORY_BIBLE_TEMPLATES).toHaveLength(3);
    expect(STORY_BIBLE_TEMPLATES.map((item) => item.name)).toEqual(['主角外貌卡', '视觉画风卡', '品牌规范卡']);
    expect(STORY_BIBLE_TEMPLATES.map((item) => item.kind)).toEqual(['character', 'world', 'brand']);
  });

  it('persists and loads entries cleanly with scope keys', () => {
    const entries: StoryBibleEntry[] = [
      {
        id: 'char-1',
        kind: 'character',
        name: '林夏',
        traits: '黑色短发，银色耳骨夹，米白风衣',
        forbidden: '长发、墨镜',
      },
      {
        id: 'world-1',
        kind: 'world',
        name: '雨夜赛博',
        traits: '35mm胶片，潮湿霓虹反光',
      },
    ];

    saveStoryBible(entries);
    expect(memoryStorage.getItem(getStoryBibleStorageKey())).toBeTruthy();
    expect(loadStoryBible()).toEqual(entries);

    saveStoryBible([entries[1]], 'project-alpha');
    expect(getStoryBibleStorageKey('project-alpha')).toBe('suelr_story_bible_v1:project-alpha');
    expect(loadStoryBible('project-alpha')).toEqual([entries[1]]);
    expect(loadStoryBible()).toEqual(entries);
  });

  it('falls back safely to empty list when localStorage JSON is invalid', () => {
    memoryStorage.setItem(getStoryBibleStorageKey(), '{broken-json');
    expect(loadStoryBible()).toEqual([]);

    memoryStorage.setItem(getStoryBibleStorageKey('obj'), JSON.stringify({ not: 'an-array' }));
    expect(loadStoryBible('obj')).toEqual([]);
  });

  it('dispatches suelr:story-bible-updated event when saving in browser', () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });

    const entry: StoryBibleEntry = {
      id: 'brand-1',
      kind: 'brand',
      name: '极简科技',
      traits: '香槟金点缀，暖灰纯色背景',
    };
    saveStoryBible([entry], 'workspace-1');

    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    const dispatched = dispatchEvent.mock.calls[0]?.[0] as CustomEvent<{
      scopeKey: string;
      entries: StoryBibleEntry[];
    }>;
    expect(dispatched.type).toBe(STORY_BIBLE_UPDATED_EVENT);
    expect(dispatched.detail).toEqual({
      scopeKey: 'workspace-1',
      entries: [entry],
    });
  });

  it('formats selected cards with kind labels and optional forbidden words', () => {
    const entries: StoryBibleEntry[] = [
      {
        id: 'c1',
        kind: 'character',
        name: '林夏',
        traits: '齐肩黑发，琥珀色眼眸',
        forbidden: '发色偏移、水印',
      },
      {
        id: 'w1',
        kind: 'world',
        name: '胶片纪实',
        traits: '35mm 胶片颗粒，柔和逆光',
      },
      {
        id: 'b1',
        kind: 'brand',
        name: '极简棚拍',
        traits: '纯白背景，居中构图',
        forbidden: '促销贴纸',
      },
    ];

    expect(formatStoryBibleContext(entries, [])).toBe('');
    expect(formatStoryBibleContext(entries, undefined)).toBe('');
    expect(formatStoryBibleContext(entries, ['non-existent'])).toBe('');

    const formatted = formatStoryBibleContext(entries, ['c1', 'w1', 'b1']);
    expect(formatted).toBe(
      [
        '【角色】林夏：齐肩黑发，琥珀色眼眸；禁用：发色偏移、水印',
        '【世界观】胶片纪实：35mm 胶片颗粒，柔和逆光',
        '【品牌】极简棚拍：纯白背景，居中构图；禁用：促销贴纸',
      ].join('\n'),
    );
  });
});

describe('PromptLibraryPopover helpers', () => {
  it('exposes 4 curated bilingual prompt tag categories', () => {
    expect(PROMPT_TAG_CATEGORIES.map((category) => category.label)).toEqual([
      '画风质感',
      '镜头构图',
      '运镜语言',
      '光影氛围',
    ]);
    for (const category of PROMPT_TAG_CATEGORIES) {
      expect(category.tags.length).toBeGreaterThanOrEqual(7);
    }
  });

  it('appends tags cleanly to empty or existing prompts', () => {
    expect(togglePromptTag('', '电影胶片 35mm')).toBe('电影胶片 35mm');
    expect(togglePromptTag('   ', '特写肖像')).toBe('特写肖像');
    expect(togglePromptTag('雨夜街头的女孩', '电影胶片 35mm')).toBe('雨夜街头的女孩, 电影胶片 35mm');
    expect(togglePromptTag('雨夜街头的女孩, ', '丁达尔体积光')).toBe('雨夜街头的女孩, 丁达尔体积光');
  });

  it('removes and deduplicates existing tags cleanly across punctuation styles', () => {
    expect(togglePromptTag('电影胶片 35mm', '电影胶片 35mm')).toBe('');
    expect(togglePromptTag('雨夜街头的女孩, 电影胶片 35mm', '电影胶片 35mm')).toBe('雨夜街头的女孩');
    expect(togglePromptTag('电影胶片 35mm, 雨夜街头的女孩, 特写肖像', '电影胶片 35mm')).toBe(
      '雨夜街头的女孩, 特写肖像',
    );
    expect(togglePromptTag('雨夜街头的女孩，电影胶片 35mm，特写肖像', '电影胶片 35mm')).toBe(
      '雨夜街头的女孩, 特写肖像',
    );
    expect(togglePromptTag('缓慢推进 Dolly In, 雨夜镜头, 缓慢推进 dolly in', '缓慢推进 Dolly In')).toBe('雨夜镜头');
  });

  it('detects active prompt tags consistently', () => {
    const prompt = '雨夜街头的女孩, 缓慢推进 Dolly In, 丁达尔体积光';
    expect(hasPromptTag(prompt, '缓慢推进 Dolly In')).toBe(true);
    expect(hasPromptTag(prompt, '缓慢推进 dolly in')).toBe(true);
    expect(hasPromptTag(prompt, '丁达尔体积光')).toBe(true);
    expect(hasPromptTag(prompt, '赛博朋克霓虹')).toBe(false);
  });
});
