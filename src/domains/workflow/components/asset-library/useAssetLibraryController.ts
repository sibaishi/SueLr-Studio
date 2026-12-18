import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  type AssetBatchChange,
  type AssetMetadata,
  fetchAssets,
  type LibraryAsset,
  mutateAssetBatch,
  removeAsset,
  resolveLibraryAssets,
  updateAsset,
} from '../../lib/api/assets';
import { uploadFile } from '../../lib/api/files';
import { archiveLimit, downloadArchive, readArchiveAsset, safeArchiveName } from '../../lib/fileArchive';
import type { MenuAnchor } from '../AssetLibraryBrowser';
import type { QuickLook } from '../AssetLibraryPreview';
import { useAssetSavedSearches } from '../AssetSavedSearches';
import { type AssetDraft, canBackfill, validTags } from '../assetLibraryFields';
import type { GenerationActions } from '../ResultGenerationDetails';
import { useAssetMarquee } from '../useAssetMarquee';
import { type AssetLibrarySource, type AssetSearchQuery, useAssetPage } from '../useAssetPage';
import { useAssetSelection } from '../useAssetSelection';
import { useWorkflowConfirm } from '../WorkflowConfirmDialog';

export const imageAccept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
export const mediaAccept = `${imageAccept},video/mp4,video/webm,video/quicktime,video/x-m4v,video/ogg,audio/*`;
const viewPreferenceKey = 'suelr-asset-library-view';

function readViewPreference(): { layout: 'grid' | 'list'; thumbnailSize: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(viewPreferenceKey) ?? '{}');
    return {
      layout: saved?.layout === 'list' ? 'list' : 'grid',
      thumbnailSize: Number.isFinite(saved?.thumbnailSize) ? Math.min(224, Math.max(100, saved.thumbnailSize)) : 140,
    };
  } catch {
    return { layout: 'grid', thumbnailSize: 140 };
  }
}

export const projectSource: AssetLibrarySource = {
  list: fetchAssets,
  resolve: resolveLibraryAssets,
  upload: uploadFile,
  update: updateAsset,
  remove: removeAsset,
  batch: mutateAssetBatch,
};

export type AssetLibraryViewProps = {
  onClose: () => void;
  onPick?: (assets: LibraryAsset[]) => Promise<void>;
  pickLimit?: number;
  pickAction?: string;
  pickType?: LibraryAsset['type'];
  sourceApi: AssetLibrarySource;
  lastExecutionTime?: number | null;
  selectedIoId?: string;
  onBackfill: (asset: LibraryAsset, targetId?: string) => Promise<void>;
  onBatchBackfill?: (assets: LibraryAsset[]) => Promise<void>;
  theme?: 'dark' | 'light';
  generationActions?: GenerationActions;
};

export function useAssetLibraryController({
  onClose,
  onPick,
  pickLimit = 1,
  pickAction,
  pickType,
  sourceApi,
  lastExecutionTime,
  onBackfill,
  onBatchBackfill,
}: AssetLibraryViewProps) {
  const keepSelection = Boolean(onPick && pickLimit > 1);
  const {
    query,
    changeQuery,
    reset,
    showImported,
    canGoBack,
    canGoForward,
    travel,
    data,
    loading,
    loadError,
    refresh,
    grid,
    keepScrollPosition,
    checkedIds,
    setCheckedIds,
    batchAssets,
    updateItem,
  } = useAssetPage(sourceApi, pickType, lastExecutionTime, keepSelection);
  const { search, type, source, category, favorite, sort, group } = query;
  const filtered = Boolean(search || type !== 'all' || source !== 'all' || category || favorite);
  const scopedSearch = Boolean(source !== 'all' || category || favorite || type !== 'all');
  const confirm = useWorkflowConfirm();
  const [drafts, setDrafts] = useState<Record<string, AssetDraft>>({});

  function clearDrafts(ids: string[]) {
    setDrafts((current) => {
      const next = { ...current };
      for (const id of ids) delete next[id];
      return next;
    });
  }

  function setAssetDraft(assetId: string, draft?: AssetDraft) {
    if (draft) setDrafts((current) => ({ ...current, [assetId]: draft }));
    else clearDrafts([assetId]);
  }

  async function allowDiscard(ids = Object.keys(drafts)) {
    const count = ids.filter((id) => drafts[id]).length;
    return (
      !count ||
      confirm({
        title: '放弃未保存的整理信息？',
        message: `有 ${count} 个资产的名称、分类或标签尚未保存。继续操作会放弃这些修改。`,
        confirmText: '放弃修改',
        cancelText: '继续编辑',
        tone: 'danger',
      })
    );
  }

  async function requestClose() {
    if (await allowDiscard()) onClose();
  }

  const [dragging, setDragging] = useState(false);
  const draggedAssetIds = useRef<string[]>([]);
  const [progress, setProgress] = useState('');
  const [view, setView] = useState(readViewPreference);
  const { layout, thumbnailSize } = view;

  useEffect(() => {
    try {
      localStorage.setItem(viewPreferenceKey, JSON.stringify(view));
    } catch {
      // The current session can still change the view when storage is unavailable.
    }
  }, [view]);

  const [referencePreview, setReferencePreview] = useState<string>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  const restorePreviewFocus = useRef(false);
  const previewCard = useRef<HTMLButtonElement | null>(null);
  const closePreview = useCallback(() => {
    restorePreviewFocus.current = true;
    setPreviewOpen(false);
  }, []);

  useEffect(() => {
    if (!previewOpen && restorePreviewFocus.current) {
      restorePreviewFocus.current = false;
      (previewCard.current ?? previewTrigger.current)?.focus();
      previewCard.current = null;
    }
  }, [previewOpen]);

  const [sidebar, setSidebar] = useState(() => window.innerWidth >= 800);
  const [details, setDetails] = useState(() => window.innerWidth >= 960);
  const [quickLook, setQuickLook] = useState<QuickLook>();
  const quickTrigger = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (quickLook || !quickTrigger.current) return;
    quickTrigger.current.focus({ preventScroll: true });
    quickTrigger.current = null;
  }, [quickLook]);

  const [menu, setMenu] = useState<MenuAnchor>();
  const [renameId, setRenameId] = useState<string>();
  const renameFocus = useRef<string | undefined>(undefined);
  const [saveSearch, setSaveSearch] = useState<AssetSearchQuery>();
  const saveSearchTrigger = useRef<HTMLButtonElement>(null);
  const savedSearches = useAssetSavedSearches(sourceApi === projectSource);
  const dismissMenu = useCallback(() => setMenu(undefined), []);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invalidIds, setInvalidIds] = useState(new Set<string>());
  const blocked = busy || loading || Boolean(loadError);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (blocked) dismissMenu();
  }, [blocked, dismissMenu]);

  const inputRef = useRef<HTMLInputElement>(null);
  const batchIds = batchAssets.map((asset) => asset.id);
  const allChecked = data.items.length > 0 && data.items.every((asset) => checkedIds.has(asset.id));
  const limit = onPick ? pickLimit : data.pageSize;
  const {
    batchMode,
    manual,
    toggleBatchMode,
    exitManual,
    single,
    choose,
    navigate,
    selectPage,
    clearPage,
    selectBox,
    reorder,
    remove,
  } = useAssetSelection({
    items: data.items,
    checkedIds,
    setCheckedIds,
    limit,
    keepSelection,
    grid,
    setError,
  });
  const marquee = useAssetMarquee(!blocked && limit > 1, selectBox);
  const explicitMultiSelect = keepSelection ? manual : batchMode;
  const selected = batchMode ? undefined : batchAssets[0];
  const active = onPick ? batchAssets.at(-1) : selected;
  const previewAsset = previewOpen ? active : null;
  const destination = pickAction ?? '添加所选文件';
  const primary = onPick ? destination : '新建 IO';
  const canSubmit =
    !blocked &&
    batchAssets.length > 0 &&
    Boolean(onPick || (batchAssets.every(canBackfill) && (!batchMode || onBatchBackfill)));
  const location =
    [favorite && '收藏', source === 'generated' ? '生成结果' : source === 'uploaded' ? '上传素材' : '', category]
      .filter(Boolean)
      .join(' / ') || '全部资产';

  function closeSaveSearch() {
    setSaveSearch(undefined);
    saveSearchTrigger.current?.focus({ preventScroll: true });
  }

  function openSaveSearch(trigger: HTMLButtonElement) {
    saveSearchTrigger.current = trigger;
    setError('');
    setSaveSearch({ search, type, source, category, favorite, sort, group });
  }

  function saveCurrentSearch(name: string) {
    if (!saveSearch) return;
    const failure = savedSearches.add(name, saveSearch);
    setError(failure);
    if (!failure) {
      closeSaveSearch();
      setSidebar(true);
      setNotice('已保存常用搜索');
    }
  }

  useLayoutEffect(() => {
    if (blocked || renameId || !renameFocus.current) return;
    const card = grid.current?.querySelector<HTMLButtonElement>(
      `[data-library-asset="${CSS.escape(renameFocus.current)}"] .asset-library__select`,
    );
    (card ?? grid.current)?.focus({ preventScroll: true });
    renameFocus.current = undefined;
  }, [blocked, grid, renameId]);

  function beginRename(asset: LibraryAsset) {
    if (blocked || onPick) return;
    single(asset.id);
    setError('');
    setRenameId(asset.id);
  }

  function cancelRename(assetId: string, restoreFocus: boolean) {
    if (restoreFocus) renameFocus.current = assetId;
    setRenameId(undefined);
  }

  async function saveMetadata(
    asset: LibraryAsset,
    patch: Partial<AssetMetadata>,
    afterSave: (saved: LibraryAsset) => void,
  ) {
    if (blocked) return;
    setBusy(true);
    setError('');
    try {
      const result = await sourceApi.update(asset.id, patch);
      if (!result.success || !result.data) throw new Error(result.error || '保存失败');
      updateItem(result.data);
      afterSave(result.data);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  function renameAsset(asset: LibraryAsset, name: string) {
    if (name === asset.name && !drafts[asset.id]) {
      renameFocus.current = asset.id;
      setRenameId(undefined);
      return;
    }
    void saveMetadata(asset, { name }, (saved) => {
      setDrafts((current) => {
        const draft = current[saved.id];
        if (!draft) return current;
        const next = { ...current };
        if (draft.category === saved.category && draft.tags === saved.tags.join('，')) delete next[saved.id];
        else next[saved.id] = { ...draft, name: saved.name };
        return next;
      });
      setNotice('名称已更新');
      renameFocus.current = asset.id;
      setRenameId(undefined);
    });
  }

  async function saveAssetDetails(asset: LibraryAsset, name: string, nextCategory: string, tags: string[]) {
    if (!validTags(tags)) {
      setError('标签最多 20 个，每个最多 40 字符');
      return;
    }
    await saveMetadata(asset, { name, category: nextCategory, tags }, () => {
      clearDrafts([asset.id]);
      setNotice('整理信息已保存');
    });
  }

  function preview(asset: LibraryAsset) {
    const items =
      checkedIds.has(asset.id) && (batchAssets.length > 1 || !data.items.some((item) => item.id === asset.id))
        ? batchAssets.filter((item) => !invalidIds.has(item.id))
        : data.items;
    const index = items.findIndex((item) => item.id === asset.id);
    if (index < 0) return;
    quickTrigger.current =
      menu?.trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setQuickLook({ items, index });
  }

  function openCardPreview(card: HTMLButtonElement) {
    previewCard.current = card;
    setPreviewOpen(true);
  }

  function openMenu(asset: LibraryAsset, trigger: HTMLButtonElement, x?: number, y?: number) {
    if (blocked) return;
    if (!checkedIds.has(asset.id)) {
      if (keepSelection && batchIds.length) choose(asset.id, { ctrlKey: true, shiftKey: false, metaKey: false });
      else single(asset.id);
    }
    const rect = trigger.getBoundingClientRect();
    setMenu({ trigger, asset, x: x ?? rect.left, y: y ?? rect.bottom });
  }

  useLayoutEffect(() => {
    const element = grid.current?.querySelector<HTMLButtonElement>('.asset-library__select[aria-pressed=true]');
    element?.scrollIntoView({ block: 'nearest' });
  }, [sidebar, details, grid]);

  function changeView(next: Partial<typeof view>) {
    keepScrollPosition();
    setView({ ...view, ...next });
  }

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function importFiles(files: File[]) {
    if (!files.length || busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    let imported = 0;
    let lastUrl: string | undefined;
    const failures: string[] = [];
    for (const [index, file] of files.entries()) {
      setProgress(`导入中 ${index + 1}/${files.length}`);
      try {
        if (pickType === 'image' && !imageAccept.split(',').includes(file.type)) throw new Error('画板仅支持图片');
        const result = await sourceApi.upload(file);
        if (!result.success) throw new Error(result.error || '导入失败');
        imported++;
        lastUrl = result.url;
      } catch (err) {
        failures.push(`${file.name}：${err instanceof Error ? err.message : '导入失败'}`);
      }
    }
    setProgress('');
    setBusy(false);
    if (imported) {
      if (!keepSelection) exitManual();
      showImported(lastUrl);
      setNotice(`已导入 ${imported} 个素材`);
    }
    setError(failures.join('；'));
  }

  async function toggleFavorite(asset: LibraryAsset) {
    setBusy(true);
    setError('');
    const result = await sourceApi.update(asset.id, { favorite: !asset.favorite });
    setBusy(false);
    if (!result.success || !result.data) {
      setError(result.error || '收藏失败');
      return;
    }
    if (favorite) refresh();
    else updateItem(result.data);
  }

  async function deleteAsset(asset: LibraryAsset) {
    if (!(await allowDiscard([asset.id]))) return;
    setBusy(true);
    setError('');
    setNotice('');
    const result = await sourceApi.remove(asset.id);
    setBusy(false);
    if (!result.success) {
      setError(result.error || '删除资产失败');
      return;
    }
    single();
    clearDrafts([asset.id]);
    setNotice('已从资产库删除');
    refresh();
  }

  async function applyBatch(change: AssetBatchChange, ids = batchIds, targetCategory?: string) {
    if (
      onPick ||
      !ids.length ||
      blocked ||
      !ids.every((id) => data.items.some((item) => item.id === id)) ||
      !(await allowDiscard(ids))
    )
      return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await sourceApi.batch(ids, change);
      if (!result.success || !result.data) throw new Error(result.error || '批量操作失败');
      clearDrafts(ids);
      setCheckedIds(new Set());
      const { count } = result.data;
      setNotice(
        targetCategory
          ? `已将 ${count} 个资产归入「${targetCategory}」`
          : change.action === 'remove'
            ? `已从资产库删除 ${count} 个资产`
            : `已更新 ${count} 个资产`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量操作失败');
    } finally {
      setBusy(false);
      refresh();
    }
  }

  function startAssetDrag(assetId: string) {
    draggedAssetIds.current = checkedIds.has(assetId) ? batchIds : [assetId];
  }

  function endAssetDrag() {
    draggedAssetIds.current = [];
  }

  function dropOnCategory(name: string) {
    const ids = draggedAssetIds.current;
    draggedAssetIds.current = [];
    void applyBatch({ action: 'edit', patch: { category: name } }, ids, name);
  }

  async function downloadSelection() {
    setBusy(true);
    setError('');
    try {
      let remaining = archiveLimit;
      const entries: Record<string, Uint8Array> = Object.create(null);
      for (const [index, asset] of batchAssets.entries()) {
        const blob = await readArchiveAsset(asset.url, remaining);
        remaining -= blob.size;
        entries[`${index + 1}-${safeArchiveName(asset.originalName)}`] = new Uint8Array(await blob.arrayBuffer());
      }
      downloadArchive(entries, 'SueLr-资产.zip');
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量下载失败');
    } finally {
      setBusy(false);
    }
  }

  async function addAssets(assets: LibraryAsset[], targetId?: string) {
    if (blocked || !assets.length || !(await allowDiscard())) return;
    setBusy(true);
    setError('');
    try {
      if (onPick) {
        if (assets.length > pickLimit) throw new Error(`最多可选择 ${pickLimit} 个文件`);
        const result = await sourceApi.resolve(assets.map((asset) => asset.id));
        if (!result.success || !result.data) throw new Error(result.error || '无法验证所选素材');
        const byId = new Map(
          result.data.filter((asset) => !pickType || asset.type === pickType).map((asset) => [asset.id, asset]),
        );
        const unavailable = assets.filter((asset) => !byId.has(asset.id));
        setInvalidIds(new Set(unavailable.map((asset) => asset.id)));
        if (unavailable.length) {
          if (!keepSelection) refresh();
          throw new Error(`有 ${unavailable.length} 个所选素材已不可用，请移除后重试。`);
        }
        await onPick(assets.map((asset) => byId.get(asset.id) as LibraryAsset));
      } else if (batchMode && onBatchBackfill) await onBatchBackfill(assets);
      else await onBackfill(assets[0], targetId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法添加素材');
    } finally {
      setBusy(false);
    }
  }

  return {
    keepSelection,
    query,
    changeQuery,
    reset,
    canGoBack,
    canGoForward,
    travel,
    data,
    loading,
    loadError,
    refresh,
    grid,
    checkedIds,
    batchAssets,
    filtered,
    scopedSearch,
    drafts,
    setAssetDraft,
    requestClose,
    dragging,
    setDragging,
    progress,
    layout,
    thumbnailSize,
    changeView,
    referencePreview,
    setReferencePreview,
    setPreviewOpen,
    previewTrigger,
    closePreview,
    sidebar,
    setSidebar,
    details,
    setDetails,
    quickLook,
    setQuickLook,
    menu,
    dismissMenu,
    renameId,
    saveSearch,
    savedSearches,
    busy,
    error,
    setError,
    invalidIds,
    blocked,
    notice,
    inputRef,
    batchIds,
    allChecked,
    limit,
    batchMode,
    toggleBatchMode,
    single,
    choose,
    navigate,
    selectPage,
    clearPage,
    reorder,
    remove,
    marquee,
    explicitMultiSelect,
    selected,
    active,
    previewAsset,
    destination,
    primary,
    canSubmit,
    location,
    closeSaveSearch,
    openSaveSearch,
    saveCurrentSearch,
    beginRename,
    cancelRename,
    renameAsset,
    saveAssetDetails,
    preview,
    openCardPreview,
    openMenu,
    importFiles,
    toggleFavorite,
    deleteAsset,
    applyBatch,
    startAssetDrag,
    endAssetDrag,
    dropOnCategory,
    downloadSelection,
    addAssets,
  };
}
