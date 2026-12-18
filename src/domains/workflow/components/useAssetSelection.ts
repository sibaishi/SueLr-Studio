import { type KeyboardEvent, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { LibraryAsset } from '../lib/api/assets';

type Options = {
  items: LibraryAsset[];
  checkedIds: Set<string>;
  setCheckedIds: (ids: Set<string>) => void;
  limit: number;
  keepSelection: boolean;
  grid: RefObject<HTMLDivElement | null>;
  setError: (message: string) => void;
};

function verticalNeighbor(cards: HTMLButtonElement[], index: number, direction: number) {
  const current = cards[index].getBoundingClientRect();
  let nearest = index;
  let distance = Infinity;
  let row: number | undefined;
  for (let i = index + direction; cards[i]; i += direction) {
    const rect = cards[i].getBoundingClientRect();
    if (rect.top === current.top) continue;
    row ??= rect.top;
    if (rect.top !== row) break;
    const dx = Math.abs(rect.left - current.left);
    if (dx < distance) {
      nearest = i;
      distance = dx;
    }
  }
  return nearest;
}

export function useAssetSelection({ items, checkedIds, setCheckedIds, limit, keepSelection, grid, setError }: Options) {
  const [manual, setManual] = useState(false);
  const pageIds = new Set(items.map((item) => item.id));
  const outsidePage = keepSelection ? [...checkedIds].filter((id) => !pageIds.has(id)) : [];
  const batchMode = manual || checkedIds.size > 1 || outsidePage.length > 0;
  const range = useRef<{ anchor: string; base: string[] } | null>(null);
  // A refresh can remove or reorder items. Never reuse a range from an older result.
  useLayoutEffect(() => {
    range.current = null;
  }, [items]);

  function commit(ids: Set<string>) {
    if (ids.size > limit) {
      setError(`最多可选择 ${limit} 个文件`);
      return false;
    }
    setError('');
    setCheckedIds(ids);
    return true;
  }

  function single(id?: string) {
    range.current = null;
    commit(new Set(id ? [id] : []));
  }

  function choose(id: string, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) {
    if (limit <= 1) return single(id);
    const ordered = [...checkedIds];
    const anchor = ordered
      .slice()
      .reverse()
      .find((item) => pageIds.has(item));
    if (event.shiftKey && anchor) {
      const start = range.current ?? { anchor, base: ordered };
      const from = items.findIndex((item) => item.id === start.anchor);
      const to = items.findIndex((item) => item.id === id);
      if (from < 0 || to < 0) return;
      const interval = items.slice(Math.min(from, to), Math.max(from, to) + 1);
      if (to < from) interval.reverse();
      if (commit(new Set([...start.base, ...interval.map((item) => item.id)]))) range.current = start;
      return;
    }
    if (!manual && !(keepSelection && batchMode) && !event.ctrlKey && !event.metaKey && !event.shiftKey)
      return single(id);
    range.current = null;
    const next = new Set(checkedIds);
    if (!next.delete(id)) next.add(id);
    commit(next);
  }

  function selectPage() {
    range.current = null;
    commit(new Set([...(keepSelection ? checkedIds : []), ...pageIds]));
  }

  function clearPage() {
    range.current = null;
    commit(new Set(outsidePage));
  }

  function selectBox(ids: string[], additive: boolean) {
    range.current = null;
    commit(new Set([...(additive ? checkedIds : outsidePage), ...ids]));
  }

  function reorder(id: string, direction: number) {
    const ids = [...checkedIds];
    const index = ids.indexOf(id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    range.current = null;
    commit(new Set(ids));
  }

  function remove(id: string) {
    range.current = null;
    commit(new Set([...checkedIds].filter((item) => item !== id)));
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      if (limit > 1) selectPage();
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const cards = Array.from(grid.current?.querySelectorAll<HTMLButtonElement>('.asset-library__select') ?? []);
    if (!cards[index]) return;
    const next =
      event.key === 'ArrowRight'
        ? index + 1
        : event.key === 'ArrowLeft'
          ? index - 1
          : verticalNeighbor(cards, index, event.key === 'ArrowDown' ? 1 : -1);
    if (next === index || !items[next]) return;
    cards[next].focus({ preventScroll: true });
    cards[next].scrollIntoView({ block: 'nearest' });
    if (event.shiftKey && limit > 1) choose(items[next].id, event);
    else if (!batchMode) single(items[next].id);
  }

  function toggleBatchMode() {
    if (keepSelection) {
      setManual(!manual);
      return;
    }
    if (batchMode) single([...checkedIds].at(-1));
    setManual(!batchMode);
  }

  return {
    batchMode,
    manual,
    toggleBatchMode,
    exitManual: () => setManual(false),
    single,
    choose,
    selectPage,
    clearPage,
    selectBox,
    reorder,
    remove,
    navigate,
  };
}
