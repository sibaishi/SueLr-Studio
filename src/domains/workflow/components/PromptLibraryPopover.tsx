import { Check, MagnifyingGlass, X } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';

export interface PromptTagItem {
  label: string;
  value: string;
}

export interface PromptTagCategory {
  id: 'style' | 'composition' | 'camera' | 'lighting';
  label: string;
  tags: ReadonlyArray<PromptTagItem>;
}

export const PROMPT_TAG_CATEGORIES: ReadonlyArray<PromptTagCategory> = [
  {
    id: 'style',
    label: '画风质感',
    tags: [
      { label: '电影胶片 35mm', value: '电影胶片 35mm' },
      { label: '柯达 Portra 暖调', value: '柯达 Portra 暖调' },
      { label: '赛博朋克霓虹', value: '赛博朋克霓虹' },
      { label: '新海诚清透光影', value: '新海诚清透光影' },
      { label: '中式水墨留白', value: '中式水墨留白' },
      { label: '极简商业棚拍', value: '极简商业棚拍' },
      { label: '超写实 8K 微距', value: '超写实 8K 微距' },
      { label: '皮克斯柔光 3D', value: '皮克斯柔光 3D' },
    ],
  },
  {
    id: 'composition',
    label: '镜头构图',
    tags: [
      { label: '特写肖像', value: '特写肖像' },
      { label: '中景半身', value: '中景半身' },
      { label: '广角低机位仰拍', value: '广角低机位仰拍' },
      { label: '航拍鸟瞰俯视', value: '航拍鸟瞰俯视' },
      { label: '三分法构图', value: '三分法构图' },
      { label: '浅景深大光圈虚化', value: '浅景深大光圈虚化' },
      { label: '中心对称构图', value: '中心对称构图' },
      { label: '过肩镜头', value: '过肩镜头' },
    ],
  },
  {
    id: 'camera',
    label: '运镜语言',
    tags: [
      { label: '缓慢推进 Dolly In', value: '缓慢推进 Dolly In' },
      { label: '环绕跟拍 Orbit', value: '环绕跟拍 Orbit' },
      { label: '拉远揭示 Pull Back', value: '拉远揭示 Pull Back' },
      { label: '纪实手持微晃', value: '纪实手持微晃' },
      { label: '希区柯克变焦', value: '希区柯克变焦' },
      { label: '高速俯冲穿越', value: '高速俯冲穿越' },
      { label: '水平平移跟拍', value: '水平平移跟拍' },
    ],
  },
  {
    id: 'lighting',
    label: '光影氛围',
    tags: [
      { label: '伦勃朗三角侧光', value: '伦勃朗三角侧光' },
      { label: '丁达尔体积光', value: '丁达尔体积光' },
      { label: '蓝调暮色', value: '蓝调暮色' },
      { label: '黄金时刻逆光', value: '黄金时刻逆光' },
      { label: '柔和漫射窗光', value: '柔和漫射窗光' },
      { label: '霓虹双色轮廓光', value: '霓虹双色轮廓光' },
      { label: '薄雾空气透视', value: '薄雾空气透视' },
    ],
  },
];

function splitPromptSegments(prompt: string): string[] {
  return String(prompt || '')
    .split(/[,，]/)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function normalizeTagKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function hasPromptTag(currentPrompt: string, tagValue: string): boolean {
  const normalizedTarget = normalizeTagKey(tagValue);
  if (!normalizedTarget) return false;
  return splitPromptSegments(currentPrompt).some((segment) => normalizeTagKey(segment) === normalizedTarget);
}

export function togglePromptTag(currentPrompt: string, tagValue: string): string {
  const cleanedTag = String(tagValue || '').trim();
  if (!cleanedTag) return currentPrompt;

  const targetKey = normalizeTagKey(cleanedTag);
  const segments = splitPromptSegments(currentPrompt);
  const exists = segments.some((segment) => normalizeTagKey(segment) === targetKey);

  if (exists) {
    return segments.filter((segment) => normalizeTagKey(segment) !== targetKey).join(', ');
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const segment of segments) {
    const key = normalizeTagKey(segment);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(segment);
  }
  deduped.push(cleanedTag);
  return deduped.join(', ');
}

export interface PromptLibraryPopoverProps {
  prompt: string;
  mode?: string;
  onChangePrompt: (nextPrompt: string) => void;
}

export function PromptLibraryPopover({ prompt, mode, onChangePrompt }: PromptLibraryPopoverProps) {
  const defaultCategory: PromptTagCategory['id'] = mode === 'video' ? 'camera' : 'style';
  const [activeCategory, setActiveCategory] = useState<PromptTagCategory['id']>(defaultCategory);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setActiveCategory(mode === 'video' ? 'camera' : 'style');
  }, [mode]);

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const visibleTags = useMemo(() => {
    if (trimmedQuery) {
      return PROMPT_TAG_CATEGORIES.flatMap((category) =>
        category.tags
          .filter(
            (tag) =>
              tag.label.toLowerCase().includes(trimmedQuery) ||
              tag.value.toLowerCase().includes(trimmedQuery) ||
              category.label.toLowerCase().includes(trimmedQuery),
          )
          .map((tag) => ({ ...tag, categoryLabel: category.label })),
      );
    }

    const current =
      PROMPT_TAG_CATEGORIES.find((category) => category.id === activeCategory) || PROMPT_TAG_CATEGORIES[0];
    return current.tags.map((tag) => ({ ...tag, categoryLabel: current.label }));
  }, [activeCategory, trimmedQuery]);

  return (
    <div className="prompt-library-panel nodrag nowheel">
      <div className="prompt-library-search">
        <MagnifyingGlass size={13} className="prompt-library-search__icon" aria-hidden="true" />
        <input
          type="text"
          className="prompt-library-search__input"
          placeholder="搜索风格、构图、运镜或光影..."
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          onPointerDown={(event) => event.stopPropagation()}
        />
        {searchQuery && (
          <button
            type="button"
            className="prompt-library-search__clear"
            aria-label="清空搜索"
            onClick={(event) => {
              event.stopPropagation();
              setSearchQuery('');
            }}
          >
            <X size={11} weight="bold" />
          </button>
        )}
      </div>

      {!trimmedQuery && (
        <div className="prompt-library-tabs" role="tablist" aria-label="提示词分类">
          {PROMPT_TAG_CATEGORIES.map((category) => (
            <button
              key={category.id}
              type="button"
              role="tab"
              className="prompt-library-tab"
              aria-selected={activeCategory === category.id}
              onClick={(event) => {
                event.stopPropagation();
                setActiveCategory(category.id);
              }}
            >
              {category.label}
            </button>
          ))}
        </div>
      )}

      <div className="prompt-library-pills" role="group" aria-label="风格词条">
        {visibleTags.length > 0 ? (
          visibleTags.map((tag) => {
            const active = hasPromptTag(prompt, tag.value);
            return (
              <button
                key={`${tag.categoryLabel}-${tag.value}`}
                type="button"
                className="prompt-library-pill"
                aria-pressed={active}
                onClick={(event) => {
                  event.stopPropagation();
                  onChangePrompt(togglePromptTag(prompt, tag.value));
                }}
              >
                {active && <Check size={11} weight="bold" aria-hidden="true" />}
                <span>{tag.label}</span>
              </button>
            );
          })
        ) : (
          <p className="prompt-library-empty">未找到匹配词条</p>
        )}
      </div>
    </div>
  );
}
