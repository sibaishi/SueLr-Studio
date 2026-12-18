import { BookmarkSimple, X } from '@phosphor-icons/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { IconButton } from '@/ui/CanvasPrimitives';
import { Button, TextInput } from '@/ui/FormPrimitives';
import { MenuItem } from '@/ui/MenuPrimitives';
import type { AssetSearchQuery } from './useAssetPage';

type SavedSearch = { name: string; query: AssetSearchQuery };

function isSavedSearch(value: unknown): value is SavedSearch {
  if (!value || typeof value !== 'object' || !('name' in value) || !('query' in value)) return false;
  const { name, query } = value;
  if (typeof name !== 'string' || !name.trim() || name.length > 60 || !query || typeof query !== 'object') return false;
  const search = query as Partial<AssetSearchQuery>;
  return (
    typeof search.search === 'string' &&
    search.search.length <= 200 &&
    typeof search.category === 'string' &&
    search.category.length <= 60 &&
    typeof search.favorite === 'boolean' &&
    ['all', 'image', 'video', 'audio', 'text', 'data', 'file'].includes(search.type ?? '') &&
    ['all', 'uploaded', 'generated'].includes(search.source ?? '') &&
    ['newest', 'oldest', 'name', 'size'].includes(search.sort ?? '') &&
    ['none', 'type', 'source', 'category', 'date'].includes(search.group ?? '')
  );
}

function matches(current: AssetSearchQuery, saved: AssetSearchQuery) {
  return (
    current.search.trim() === saved.search &&
    current.category === saved.category &&
    current.favorite === saved.favorite &&
    current.type === saved.type &&
    current.source === saved.source &&
    current.sort === saved.sort &&
    current.group === saved.group
  );
}

export function useAssetSavedSearches(project: boolean) {
  const storageKey = project ? 'suelr-asset-library-saved-searches' : 'suelr-gallery-asset-saved-searches';
  const [searches, setSearches] = useState<SavedSearch[]>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      return Array.isArray(stored) ? stored.filter(isSavedSearch) : [];
    } catch {
      return [];
    }
  });

  function store(next: SavedSearch[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSearches(next);
      return '';
    } catch {
      return '无法写入本地常用搜索';
    }
  }

  return {
    searches,
    add(name: string, query: AssetSearchQuery) {
      const label = name.trim();
      if (!label) return '请输入常用搜索的名称';
      if (searches.some((item) => item.name === label)) return '已有同名常用搜索';
      return store([...searches, { name: label, query: { ...query, search: query.search.trim() } }]);
    },
    remove: (name: string) => store(searches.filter((item) => item.name !== name)),
  };
}

export function AssetSavedSearchList({
  searches,
  query,
  onApply,
  onRemove,
}: {
  searches: SavedSearch[];
  query: AssetSearchQuery;
  onApply: (search: AssetSearchQuery) => void;
  onRemove: (name: string) => void;
}) {
  if (!searches.length) return null;
  return (
    <>
      <h3>常用搜索</h3>
      {searches.map((item) => (
        <div key={item.name} className="asset-library__saved-search">
          <MenuItem title={item.name} aria-pressed={matches(query, item.query)} onClick={() => onApply(item.query)}>
            <BookmarkSimple />
            <span>{item.name}</span>
          </MenuItem>
          <IconButton
            compact
            label={`移除常用搜索 ${item.name}`}
            icon={<X size={14} />}
            onClick={() => onRemove(item.name)}
          />
        </div>
      ))}
    </>
  );
}

export function AssetSaveSearchForm({
  initialName,
  onSave,
  onCancel,
}: {
  initialName: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialName.slice(0, 60));
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const input = form.current?.querySelector('input');
    input?.focus({ preventScroll: true });
    input?.select();
  }, []);
  return (
    <form
      ref={form}
      className="asset-library__save-search"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) onSave(name);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onCancel();
      }}
    >
      <TextInput aria-label="常用搜索名称" placeholder="常用搜索名称" maxLength={60} value={name} onChange={setName} />
      <Button small type="submit" disabled={!name.trim()}>
        保存
      </Button>
      <Button small variant="secondary" onClick={onCancel}>
        取消
      </Button>
    </form>
  );
}
