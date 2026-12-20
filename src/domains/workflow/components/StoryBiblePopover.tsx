import { Check, Plus, Sparkle, Trash } from '@phosphor-icons/react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  formatStoryBibleContext,
  getStoryBibleStorageKey,
  loadStoryBible,
  STORY_BIBLE_TEMPLATES,
  STORY_BIBLE_UPDATED_EVENT,
  type StoryBibleEntry,
  type StoryBibleKind,
  type StoryBibleUpdatedDetail,
  saveStoryBible,
} from '@/domains/workflow/lib/storyBibleStorage';

const KIND_OPTIONS: ReadonlyArray<{ value: StoryBibleKind; label: string }> = [
  { value: 'character', label: '角色' },
  { value: 'world', label: '画风' },
  { value: 'brand', label: '品牌' },
];

const KIND_BADGE_LABELS: Record<StoryBibleKind, string> = {
  character: '角色',
  world: '画风',
  brand: '品牌',
};

function createEntryId(kind: StoryBibleKind): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${kind}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export interface StoryBiblePopoverProps {
  selectedIds: string[];
  scopeKey?: string;
  onChangeSelection: (nextIds: string[], formattedContext: string) => void;
}

export function StoryBiblePopover({ selectedIds, scopeKey, onChangeSelection }: StoryBiblePopoverProps) {
  const normalizedScope = scopeKey?.trim() || 'default';
  const [entries, setEntries] = useState<StoryBibleEntry[]>(() => loadStoryBible(normalizedScope));
  const [creating, setCreating] = useState(false);
  const [draftKind, setDraftKind] = useState<StoryBibleKind>('character');
  const [draftName, setDraftName] = useState('');
  const [draftTraits, setDraftTraits] = useState('');
  const [draftForbidden, setDraftForbidden] = useState('');

  useEffect(() => {
    setEntries(loadStoryBible(normalizedScope));
  }, [normalizedScope]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const storageKey = getStoryBibleStorageKey(normalizedScope);

    const handleCustomUpdate = (event: Event) => {
      const detail = (event as CustomEvent<StoryBibleUpdatedDetail>).detail;
      if (detail?.scopeKey && detail.scopeKey !== normalizedScope) return;
      const nextEntries = detail?.entries ? detail.entries : loadStoryBible(normalizedScope);
      setEntries(nextEntries);
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key && event.key !== storageKey) return;
      setEntries(loadStoryBible(normalizedScope));
    };

    window.addEventListener(STORY_BIBLE_UPDATED_EVENT, handleCustomUpdate);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(STORY_BIBLE_UPDATED_EVENT, handleCustomUpdate);
      window.removeEventListener('storage', handleStorage);
    };
  }, [normalizedScope]);

  const emitSelection = useCallback(
    (nextEntries: StoryBibleEntry[], nextIds: string[]) => {
      const validSet = new Set(nextEntries.map((entry) => entry.id));
      const cleanedIds = nextIds.filter((id, idx, list) => validSet.has(id) && list.indexOf(id) === idx);
      onChangeSelection(cleanedIds, formatStoryBibleContext(nextEntries, cleanedIds));
    },
    [onChangeSelection],
  );

  const handleToggleCard = useCallback(
    (id: string) => {
      const exists = selectedIds.includes(id);
      const nextIds = exists ? selectedIds.filter((item) => item !== id) : [...selectedIds, id];
      emitSelection(entries, nextIds);
    },
    [emitSelection, entries, selectedIds],
  );

  const handleDeleteCard = useCallback(
    (id: string) => {
      const nextEntries = entries.filter((entry) => entry.id !== id);
      setEntries(nextEntries);
      saveStoryBible(nextEntries, normalizedScope);
      const nextIds = selectedIds.filter((item) => item !== id);
      emitSelection(nextEntries, nextIds);
    },
    [emitSelection, entries, normalizedScope, selectedIds],
  );

  const handleAddTemplate = useCallback(
    (template: StoryBibleEntry) => {
      const nextEntry: StoryBibleEntry = {
        ...template,
        id: createEntryId(template.kind),
      };
      const nextEntries = [...entries, nextEntry];
      setEntries(nextEntries);
      saveStoryBible(nextEntries, normalizedScope);
      emitSelection(nextEntries, [...selectedIds, nextEntry.id]);
    },
    [emitSelection, entries, normalizedScope, selectedIds],
  );

  const handleSubmitCreate = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const name = draftName.trim();
      const traits = draftTraits.trim();
      const forbidden = draftForbidden.trim();
      if (!name || !traits) return;

      const nextEntry: StoryBibleEntry = {
        id: createEntryId(draftKind),
        kind: draftKind,
        name,
        traits,
        ...(forbidden ? { forbidden } : {}),
      };
      const nextEntries = [...entries, nextEntry];
      setEntries(nextEntries);
      saveStoryBible(nextEntries, normalizedScope);
      emitSelection(nextEntries, [...selectedIds, nextEntry.id]);

      setDraftName('');
      setDraftTraits('');
      setDraftForbidden('');
      setCreating(false);
    },
    [draftForbidden, draftKind, draftName, draftTraits, emitSelection, entries, normalizedScope, selectedIds],
  );

  const canSubmit = draftName.trim().length > 0 && draftTraits.trim().length > 0;

  return (
    <div className="story-bible-manager nodrag nowheel">
      {entries.length > 0 ? (
        <div className="story-bible-list" role="group" aria-label="已保存设定卡">
          {entries.map((entry) => {
            const checked = selectedIds.includes(entry.id);
            return (
              <div key={entry.id} className="story-bible-card" data-selected={checked || undefined}>
                <button
                  type="button"
                  className="story-bible-card__toggle"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={(event) => {
                    event.stopPropagation();
                    handleToggleCard(entry.id);
                  }}
                >
                  <span className="story-bible-card__checkbox" aria-hidden="true">
                    {checked && <Check size={11} weight="bold" />}
                  </span>
                  <span className="story-bible-card__body">
                    <span className="story-bible-card__head">
                      <span className="story-bible-kind-badge" data-kind={entry.kind}>
                        {KIND_BADGE_LABELS[entry.kind]}
                      </span>
                      <span className="story-bible-card__name">{entry.name}</span>
                    </span>
                    <span className="story-bible-card__traits">{entry.traits}</span>
                    {entry.forbidden && <span className="story-bible-card__forbidden">禁用：{entry.forbidden}</span>}
                  </span>
                </button>
                <button
                  type="button"
                  className="story-bible-card__delete"
                  aria-label={`删除设定卡 ${entry.name}`}
                  title="删除设定卡"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleDeleteCard(entry.id);
                  }}
                >
                  <Trash size={13} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="story-bible-empty">
          <p className="story-bible-empty__hint">暂无设定卡，一键添加常用模板保持角色与画风一致：</p>
          <div className="story-bible-templates">
            {STORY_BIBLE_TEMPLATES.map((template) => (
              <button
                key={template.id}
                type="button"
                className="story-bible-template-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  handleAddTemplate(template);
                }}
              >
                <Sparkle size={12} aria-hidden="true" />
                <span>{template.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {creating ? (
        <form className="story-bible-form" onSubmit={handleSubmitCreate}>
          <div className="story-bible-kind-tabs" role="radiogroup" aria-label="设定卡分类">
            {KIND_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className="story-bible-kind-tab"
                aria-pressed={draftKind === option.value}
                onClick={(event) => {
                  event.stopPropagation();
                  setDraftKind(option.value);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="story-bible-input"
            placeholder="设定卡名称（如：女主林夏 / 赛博胶片）"
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            onPointerDown={(event) => event.stopPropagation()}
          />
          <textarea
            className="story-bible-textarea"
            rows={2}
            placeholder="核心特征词（外貌、服饰、色调、镜头规范等）"
            value={draftTraits}
            onChange={(event) => setDraftTraits(event.target.value)}
            onPointerDown={(event) => event.stopPropagation()}
          />
          <input
            type="text"
            className="story-bible-input"
            placeholder="禁用词（可选，如：水印、畸变、塑料感）"
            value={draftForbidden}
            onChange={(event) => setDraftForbidden(event.target.value)}
            onPointerDown={(event) => event.stopPropagation()}
          />
          <div className="story-bible-form__actions">
            <button
              type="button"
              className="story-bible-secondary-btn"
              onClick={(event) => {
                event.stopPropagation();
                setCreating(false);
              }}
            >
              取消
            </button>
            <button type="submit" className="style-panel-primary-btn story-bible-save-btn" disabled={!canSubmit}>
              保存并绑定
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className="story-bible-add-btn"
          onClick={(event) => {
            event.stopPropagation();
            setCreating(true);
          }}
        >
          <Plus size={13} weight="bold" aria-hidden="true" />
          <span>新建设定卡</span>
        </button>
      )}
    </div>
  );
}
