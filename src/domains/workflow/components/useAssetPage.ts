import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AssetBatchChange, AssetMetadata, AssetPage, LibraryAsset } from '../lib/api/assets';

type AssetResult<T = unknown> = { success: boolean; data?: T; error?: string };
export type AssetLibrarySource = {
  list: (query: URLSearchParams, signal: AbortSignal) => Promise<AssetResult<AssetPage>>;
  resolve: (ids: string[]) => Promise<AssetResult<LibraryAsset[]>>;
  upload: (file: File) => Promise<AssetResult & { url?: string }>;
  update: (id: string, patch: Partial<AssetMetadata>) => Promise<AssetResult<LibraryAsset>>;
  remove: (id: string) => Promise<AssetResult>;
  batch: (ids: string[], change: AssetBatchChange) => Promise<AssetResult<{ count: number }>>;
};

const emptyPage: AssetPage = { items: [], total: 0, page: 1, pageSize: 48, categories: [], libraryTotal: 0 };
const defaults = {
  search: '',
  type: 'all',
  source: 'all',
  category: '',
  favorite: false,
  sort: 'newest',
  group: 'none',
  page: 1,
};
export type AssetSearchQuery = Omit<typeof defaults, 'page'>;
type Query = typeof defaults;
type Position = { top: number; id?: string; offset?: number };
type Location = { query: Query; position: Position };
type SearchVisit = { searchEntry?: boolean; searchOrigin?: Location };
type Visit = Location & SearchVisit;

function capturePosition(grid: HTMLDivElement | null): Position {
  if (!grid) return { top: 0 };
  const top = grid.getBoundingClientRect().top;
  const first = Array.from(grid.querySelectorAll<HTMLElement>('[data-library-asset]')).find(
    (card) => card.getBoundingClientRect().bottom > top,
  );
  return {
    top: grid.scrollTop,
    id: first?.dataset.libraryAsset,
    offset: first ? first.getBoundingClientRect().top - top : undefined,
  };
}

export function useAssetPage(
  sourceApi: AssetLibrarySource,
  pickType?: LibraryAsset['type'],
  lastExecutionTime?: number | null,
  keepSelection = false,
) {
  const [query, setQuery] = useState(defaults);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState(emptyPage);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selection, setSelection] = useState(new Map<string, LibraryAsset>());
  const [history, setHistory] = useState<{ back: Visit[]; forward: Visit[] } & SearchVisit>({
    back: [],
    forward: [],
  });
  const importedUrl = useRef<string | undefined>(undefined);
  const restorePosition = useRef<Position | undefined>(undefined);
  const grid = useRef<HTMLDivElement>(null);
  const lastSearch = useRef('');
  const itemsById = new Map(data.items.map((item) => [item.id, item]));
  const checkedIds = new Set(selection.keys());
  const batchAssets = [...selection.values()];

  function setCheckedIds(ids: Set<string>) {
    setSelection((current) => {
      const next = new Map<string, LibraryAsset>();
      for (const id of ids) {
        const item = itemsById.get(id) ?? current.get(id);
        if (item) next.set(id, item);
      }
      return next;
    });
  }

  function snapshot(): Visit {
    return {
      query: { ...query, page: loading ? query.page : data.page },
      position: restorePosition.current ?? capturePosition(grid.current),
      searchEntry: history.searchEntry,
      searchOrigin: history.searchOrigin,
    };
  }

  function loadVisit(visit: Visit, url?: string) {
    setLoading(true);
    importedUrl.current = url;
    restorePosition.current = visit.position;
    if (!keepSelection) setSelection(new Map());
    setQuery({ ...visit.query });
  }

  function travel(direction: 'back' | 'forward') {
    const visit = history[direction].at(-1);
    if (!visit) return;
    const other = direction === 'back' ? 'forward' : 'back';
    setHistory({
      ...history,
      [direction]: history[direction].slice(0, -1),
      [other]: [...history[other], snapshot()],
      searchEntry: visit.searchEntry,
      searchOrigin: visit.searchOrigin,
    });
    loadVisit(visit);
  }

  function changeQuery(patch: Partial<Query>, url?: string) {
    const searchOnly = Object.keys(patch).length === 1 && patch.search !== undefined;
    if (searchOnly && patch.search === query.search) return;
    if (searchOnly && !patch.search && history.searchEntry && history.back.length) {
      travel('back');
      return;
    }
    const visit = snapshot();
    const next = (searchOnly && !patch.search && history.searchOrigin) || {
      query: { ...query, page: 1, ...patch },
      position: { top: 0 },
    };
    const same = Object.entries(next.query).every(([key, value]) => visit.query[key as keyof Query] === value);
    if (same && !url) return;
    const coalesceSearch = searchOnly && history.searchEntry;
    setHistory({
      back: coalesceSearch || (same && !visit.position.top) ? history.back : [...history.back, visit].slice(-60),
      forward: [],
      searchEntry: searchOnly && (history.searchEntry || !query.search),
      searchOrigin: next.query.search ? (history.searchOrigin ?? visit) : undefined,
    });
    loadVisit(next, url);
  }

  function refresh() {
    setLoading(true);
    setRevision((value) => value + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    async function load() {
      const params = new URLSearchParams({
        ...query,
        type: pickType ?? query.type,
        favorite: query.favorite ? 'true' : 'all',
        page: String(query.page),
      });
      try {
        const result = await sourceApi.list(params, controller.signal);
        if (controller.signal.aborted) return;
        if (!result.success || !result.data) throw new Error(result.error || '读取资产库失败');
        const next = result.data;
        const visible = new Map(next.items.map((item) => [item.id, item]));
        const url = importedUrl.current;
        importedUrl.current = undefined;
        setData(next);
        const imported = url && next.items.find((item) => item.url === url);
        setSelection((current) => {
          if (imported && (!keepSelection || !current.size)) return new Map([[imported.id, imported]]);
          const nextSelection = new Map<string, LibraryAsset>();
          for (const [id, item] of current) {
            const currentAsset = visible.get(id);
            if (currentAsset || keepSelection) nextSelection.set(id, currentAsset ?? item);
          }
          return nextSelection;
        });
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : '读取资产库失败');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    const debounce = query.search && lastSearch.current !== query.search;
    lastSearch.current = query.search;
    const timer = window.setTimeout(load, debounce ? 180 : 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, pickType, revision, lastExecutionTime, sourceApi, keepSelection]);

  useLayoutEffect(() => {
    const position = restorePosition.current;
    const list = grid.current;
    if (loading || !position) return;
    restorePosition.current = undefined;
    if (!list) return;
    const anchor = position.id && list.querySelector<HTMLElement>(`[data-library-asset="${CSS.escape(position.id)}"]`);
    list.scrollTop =
      anchor && position.offset !== undefined
        ? list.scrollTop + anchor.getBoundingClientRect().top - list.getBoundingClientRect().top - position.offset
        : position.top;
  });

  function updateItem(asset: LibraryAsset) {
    setData((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === asset.id ? { ...item, ...asset } : item)),
    }));
    setSelection((current) => (current.has(asset.id) ? new Map(current).set(asset.id, asset) : current));
  }

  return {
    query,
    changeQuery,
    reset: () => changeQuery(defaults),
    showImported: (url?: string) => changeQuery(defaults, url),
    canGoBack: history.back.length > 0,
    canGoForward: history.forward.length > 0,
    travel,
    data,
    loading,
    loadError,
    refresh,
    grid,
    keepScrollPosition: () => {
      if (!loading && grid.current) restorePosition.current = capturePosition(grid.current);
    },
    checkedIds,
    setCheckedIds,
    batchAssets,
    updateItem,
  };
}
