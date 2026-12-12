import { useEffect, useRef, useState } from 'react';
import type { AssetBatchChange, AssetMetadata, AssetPage, LibraryAsset } from '../lib/api/assets';

type AssetResult<T = unknown> = { success: boolean; data?: T; error?: string };
export type AssetLibrarySource = {
  list: (query: URLSearchParams, signal: AbortSignal) => Promise<AssetResult<AssetPage>>;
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

export function useAssetPage(
  sourceApi: AssetLibrarySource,
  pickType?: LibraryAsset['type'],
  lastExecutionTime?: number | null,
) {
  const [query, setQuery] = useState(defaults);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState(emptyPage);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedId, select] = useState<string>();
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const importedUrl = useRef<string | undefined>(undefined);
  const grid = useRef<HTMLDivElement>(null);
  const lastSearch = useRef('');
  const itemsById = new Map(data.items.map((item) => [item.id, item]));
  const selected = selectedId ? itemsById.get(selectedId) : undefined;
  const batchAssets = [...checkedIds].flatMap((id) => itemsById.get(id) ?? []);

  function changeQuery(patch: Partial<typeof query>, url?: string) {
    setLoading(true);
    importedUrl.current = url;
    setCheckedIds(new Set());
    select(undefined);
    setQuery((previous) => ({ ...previous, page: 1, ...patch }));
    grid.current?.scrollTo(0, 0);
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
        const ids = new Set(next.items.map((item) => item.id));
        const url = importedUrl.current;
        importedUrl.current = undefined;
        setData(next);
        select((current) =>
          url ? next.items.find((item) => item.url === url)?.id : current && ids.has(current) ? current : undefined,
        );
        setCheckedIds((current) => new Set([...current].filter((id) => ids.has(id))));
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
  }, [query, pickType, revision, lastExecutionTime, sourceApi]);

  function updateItem(asset: LibraryAsset) {
    setData((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === asset.id ? { ...item, ...asset } : item)),
    }));
  }

  return {
    query,
    changeQuery,
    reset: () => changeQuery(defaults),
    showImported: (url?: string) => changeQuery(defaults, url),
    data,
    loading,
    loadError,
    refresh,
    grid,
    selected,
    select,
    checkedIds,
    setCheckedIds,
    batchAssets,
    updateItem,
  };
}
