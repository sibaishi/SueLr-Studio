import {
  ArrowClockwise,
  BookmarkSimple,
  CaretLeft,
  CaretRight,
  DotsThree,
  DownloadSimple,
  Eye,
  FolderOpen,
  Info,
  List,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Sidebar,
  SquaresFour,
  Star,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import { type CSSProperties, Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toSafeHref } from '@/shared/runtime';
import { IconButton } from '@/ui/CanvasPrimitives';
import { DialogCloseButton } from '@/ui/DialogPrimitives';
import { StatusNotice } from '@/ui/FeedbackPrimitives';
import { Button, RangeInput, Select } from '@/ui/FormPrimitives';
import { GlassHost } from '@/ui/GlassSurface';
import { MenuItem, SearchInput } from '@/ui/MenuPrimitives';
import { ModalSurface } from '@/ui/ModalSurface';
import {
  type AssetBatchChange,
  type AssetMetadata,
  fetchAssets,
  type LibraryAsset,
  mutateAssetBatch,
  removeAsset,
  resolveLibraryAssets,
  updateAsset,
} from '../lib/api/assets';
import { uploadFile } from '../lib/api/files';
import { archiveLimit, downloadArchive, readArchiveAsset, safeArchiveName } from '../lib/fileArchive';
import { backfillGenerationReferences, reuseGenerationParameters } from '../lib/generationActions';
import { buildIoFilePatch, findEditableIoNode } from '../lib/ioNodeFiles';
import { useWorkflowStore } from '../lib/store';
import {
  AssetCard,
  AssetInlineRename,
  AssetMenu,
  AssetSelectionTray,
  AssetSidebar,
  assetDragType,
  type MenuAnchor,
} from './AssetLibraryBrowser';
import { AssetBatchDetails, AssetDetails, AssetPreview } from './AssetLibraryDetails';
import { AssetQuickLook, type QuickLook } from './AssetLibraryPreview';
import { AssetSavedSearchList, AssetSaveSearchForm, useAssetSavedSearches } from './AssetSavedSearches';
import { type AssetDraft, assetTypeLabels, canBackfill, validTags } from './assetLibraryFields';
import { ImagePreviewModal } from './ImagePreviewModal';
import type { GenerationActions } from './ResultGenerationDetails';
import { useAssetMarquee } from './useAssetMarquee';
import { type AssetLibrarySource, type AssetSearchQuery, useAssetPage } from './useAssetPage';
import { useAssetSelection } from './useAssetSelection';
import { useWorkflowConfirm } from './WorkflowConfirmDialog';
import './asset-library.css';

const imageAccept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
const mediaAccept = `${imageAccept},video/mp4,video/webm,video/quicktime,video/x-m4v,video/ogg,audio/*`;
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

type AssetLibraryProps = {
  onClose: () => void;
  position: { x: number; y: number };
  onPick?: (assets: LibraryAsset[]) => Promise<void>;
  pickLimit?: number;
  pickAction?: string;
  pickType?: LibraryAsset['type'];
};

const projectSource: AssetLibrarySource = {
  list: fetchAssets,
  resolve: resolveLibraryAssets,
  upload: uploadFile,
  update: updateAsset,
  remove: removeAsset,
  batch: mutateAssetBatch,
};

async function backfillProjectAssets(
  assets: LibraryAsset[],
  position: AssetLibraryProps['position'],
  targetId?: string,
) {
  const documentId = useWorkflowStore.getState().activeDocumentId;
  const texts: string[] = [];
  const media: LibraryAsset[] = [];
  for (const asset of assets) {
    if (!canBackfill(asset)) throw new Error(`「${asset.name}」无法回填，请下载查看。`);
    if (asset.type === 'text' || asset.type === 'data') {
      const response = await fetch(asset.url);
      if (!response.ok) throw new Error('资产文件无法读取，请刷新后重试');
      texts.push(await response.text());
    } else media.push(asset);
  }
  const store = useWorkflowStore.getState();
  const offset = (store.nodes.length % 8) * 30;
  if (store.activeDocumentId !== documentId) throw new Error('工作流已切换，请重新回填。');
  const patch = {
    text: texts.join('\n'),
    fileUrl: '',
    ...buildIoFilePatch(
      media.map((item, index) => ({
        index,
        name: item.name,
        content: item.url,
        src: item.url,
        kind: item.type,
      })),
    ),
  };
  if (targetId) {
    if (!findEditableIoNode(targetId, store.nodes, store.edges)) throw new Error('选中的 IO 已不可回填。');
    store.updateNodeData(targetId, patch);
  }
  const nodeId = targetId ?? store.addNode('io', { x: position.x - 160 + offset, y: position.y - 100 + offset }, patch);
  if (!targetId) {
    store.onNodesChange([
      ...store.nodes
        .filter((node) => node.selected)
        .map(({ id }) => ({ type: 'select' as const, id, selected: false })),
      { type: 'select', id: nodeId, selected: true },
    ]);
  }
  store.selectNode(nodeId);
}

export default function AssetLibraryModal({ position, ...props }: AssetLibraryProps) {
  const lastExecutionTime = useWorkflowStore((state) => state.lastExecutionTime);
  const selectedIoId = useWorkflowStore((state) => {
    const selectedNodes = state.nodes.filter((node) => node.selected);
    const target = selectedNodes[0];
    return selectedNodes.length === 1 && target.type === 'io'
      ? findEditableIoNode(target.id, state.nodes, state.edges)?.id
      : undefined;
  });
  return (
    <AssetLibraryView
      {...props}
      sourceApi={projectSource}
      lastExecutionTime={lastExecutionTime}
      generationActions={{
        onReuseParameters: reuseGenerationParameters,
        onBackfillReferences: backfillGenerationReferences,
      }}
      selectedIoId={selectedIoId}
      onBackfill={(asset, id) => backfillProjectAssets([asset], position, id)}
      onBatchBackfill={(assets) => backfillProjectAssets(assets, position)}
    />
  );
}

export function AssetLibraryView({
  onClose,
  onPick,
  pickLimit = 1,
  pickAction,
  pickType,
  sourceApi,
  lastExecutionTime,
  selectedIoId,
  onBackfill,
  onBatchBackfill,
  theme,
  generationActions,
}: Omit<AssetLibraryProps, 'position'> & {
  sourceApi: AssetLibrarySource;
  lastExecutionTime?: number | null;
  selectedIoId?: string;
  onBackfill: (asset: LibraryAsset, targetId?: string) => Promise<void>;
  onBatchBackfill?: (assets: LibraryAsset[]) => Promise<void>;
  theme?: 'dark' | 'light';
  generationActions?: GenerationActions;
}) {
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
  const startedInBatch = useRef(false);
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
    } catch (error) {
      setError(error instanceof Error ? error.message : '保存失败');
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
      } catch (error) {
        failures.push(`${file.name}：${error instanceof Error ? error.message : '导入失败'}`);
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
    } catch (error) {
      setError(error instanceof Error ? error.message : '批量操作失败');
    } finally {
      setBusy(false);
      refresh();
    }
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
    } catch (error) {
      setError(error instanceof Error ? error.message : '批量下载失败');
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
    } catch (error) {
      setError(error instanceof Error ? error.message : '无法添加素材');
    } finally {
      setBusy(false);
    }
  }

  const library = (
    <ModalSurface
      ariaLabel={onPick ? '从资产库添加文件' : '资产库'}
      inactive={Boolean(quickLook || previewAsset || referencePreview)}
      onClose={requestClose}
      size="workspace"
      rootClassName="asset-library-overlay"
      panelClassName="asset-library"
      backdropLabel="关闭资产库"
      rootProps={{
        'data-workflow-modal-overlay': '',
        onKeyDown: (event) => {
          if (event.key === 'Escape' && marquee.cancel()) event.preventDefault();
        },
        onDragOver: (event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
          setDragging(!busy);
        },
        onDragLeave: (event) => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
            setDragging(false);
        },
        onDrop: (event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.stopPropagation();
          setDragging(false);
          void importFiles(Array.from(event.dataTransfer.files));
        },
        ...(theme ? { 'data-theme': theme } : {}),
      }}
      isolateKeyboard
    >
      {dragging && (
        <div className="asset-library__drop">
          <UploadSimple size={32} />
          松开以导入{pickType === 'image' ? '图片' : '素材'}
        </div>
      )}
      <input
        ref={inputRef}
        data-testid="asset-import"
        type="file"
        multiple
        accept={pickType === 'image' ? imageAccept : mediaAccept}
        hidden
        onChange={(event) => {
          void importFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
      <GlassHost as="header" className="asset-library__filters modal-inset-panel">
        <IconButton
          compact
          label="切换侧边栏"
          pressed={sidebar}
          icon={<Sidebar size={18} />}
          onClick={() => setSidebar(!sidebar)}
        />
        <h2>{onPick ? destination : '资产库'}</h2>
        <SearchInput
          className="asset-library__search"
          icon={<MagnifyingGlass size={14} />}
          aria-label="搜索资产"
          placeholder={scopedSearch ? '搜索当前位置…' : '搜索全部资产…'}
          value={search}
          maxLength={200}
          onChange={(event) => changeQuery({ search: event.target.value })}
        />
        <Select
          aria-label="资产类型"
          value={pickType ?? type}
          disabled={Boolean(pickType)}
          onChange={(value) => changeQuery({ type: value })}
        >
          <option value="all">全部类型</option>
          {Object.entries(assetTypeLabels).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </Select>
        <Select aria-label="资产排序" value={sort} onChange={(value) => changeQuery({ sort: value })}>
          <option value="newest">最近更新</option>
          <option value="oldest">最早更新</option>
          <option value="name">名称顺序</option>
          <option value="size">文件从大到小</option>
        </Select>
        <Select aria-label="资产分组" value={group} onChange={(value) => changeQuery({ group: value })}>
          <option value="none">不分组</option>
          <option value="type">按类型分组</option>
          <option value="source">按来源分组</option>
          <option value="category">按分类分组</option>
          <option value="date">按日期分组</option>
        </Select>
        <Button small variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
          <UploadSimple size={15} />
          {progress || '导入素材'}
        </Button>
        <IconButton
          compact
          label="刷新"
          disabled={loading || busy}
          onClick={refresh}
          icon={<ArrowClockwise size={17} />}
        />
        <IconButton
          compact
          label="切换资产详情"
          pressed={details}
          onClick={() => setDetails(!details)}
          icon={<Info size={19} />}
        />
        <DialogCloseButton label="关闭资产库" onClick={requestClose} />
      </GlassHost>
      {(error || loadError) && (
        <StatusNotice tone="error" role="alert">
          {error || loadError}
        </StatusNotice>
      )}
      <div className="asset-library__body">
        {sidebar && (
          <AssetSidebar
            location={query}
            categories={data.categories}
            onChange={changeQuery}
            savedSearches={
              !pickType && (
                <AssetSavedSearchList
                  searches={savedSearches.searches}
                  query={query}
                  onApply={(saved) => changeQuery(saved)}
                  onRemove={(name) => setError(savedSearches.remove(name))}
                />
              )
            }
            onDropCategory={
              onPick || blocked
                ? undefined
                : (name) => {
                    const ids = draggedAssetIds.current;
                    draggedAssetIds.current = [];
                    void applyBatch({ action: 'edit', patch: { category: name } }, ids, name);
                  }
            }
          />
        )}
        <GlassHost as="main" className="asset-library__results modal-inset-panel" aria-busy={loading}>
          <div className="asset-library__section-heading">
            <div className="asset-library__batch-controls" role="group" aria-label="资产浏览历史">
              <IconButton
                compact
                label="后退"
                disabled={!canGoBack || busy}
                icon={<CaretLeft size={16} />}
                onClick={() => travel('back')}
              />
              <IconButton
                compact
                label="前进"
                disabled={!canGoForward || busy}
                icon={<CaretRight size={16} />}
                onClick={() => travel('forward')}
              />
            </div>
            <h3 title={location}>{location}</h3>
            {search && scopedSearch && (
              <Button
                variant="secondary"
                small
                onClick={() => changeQuery({ source: 'all', category: '', favorite: false, type: 'all' })}
              >
                搜索全部资产
              </Button>
            )}
            {(filtered || sort !== 'newest' || group !== 'none') && (
              <Button variant="secondary" small onClick={reset}>
                重置筛选
              </Button>
            )}
            {!pickType && (filtered || sort !== 'newest' || group !== 'none') && (
              <IconButton
                compact
                label="保存当前搜索"
                icon={<BookmarkSimple size={17} />}
                disabled={busy}
                onClick={(event) => {
                  saveSearchTrigger.current = event.currentTarget;
                  setError('');
                  setSaveSearch({ search, type, source, category, favorite, sort, group });
                }}
              />
            )}
            <div className="asset-library__batch-controls" role="group" aria-label="资产展现方式">
              <IconButton
                compact
                label="网格"
                pressed={layout === 'grid'}
                icon={<SquaresFour size={17} />}
                onClick={() => changeView({ layout: 'grid' })}
              />
              <IconButton
                compact
                label="列表"
                pressed={layout === 'list'}
                icon={<List size={17} />}
                onClick={() => changeView({ layout: 'list' })}
              />
            </div>
            {(!onPick || pickLimit > 1) && (
              <div className="asset-library__batch-controls">
                {batchMode && data.items.length <= limit && (
                  <Button
                    variant="secondary"
                    small
                    disabled={blocked || !data.items.length}
                    onClick={() => (allChecked ? clearPage() : selectPage())}
                  >
                    {allChecked ? '取消全选' : '全选本页'}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  small
                  disabled={busy}
                  onClick={toggleBatchMode}
                  aria-pressed={explicitMultiSelect}
                >
                  {explicitMultiSelect ? '退出多选' : '多选'}
                </Button>
              </div>
            )}
            <IconButton
              compact
              label="快速查看"
              title="快速查看（空格）"
              icon={<Eye size={18} />}
              disabled={blocked || !batchAssets.length}
              onClick={() => preview(batchAssets[0])}
            />
            <IconButton
              compact
              label="更多操作"
              icon={<DotsThree size={20} weight="bold" />}
              disabled={blocked || !batchAssets.length}
              onClick={(event) => openMenu(batchAssets[0], event.currentTarget)}
            />
          </div>
          {saveSearch && (
            <AssetSaveSearchForm
              initialName={saveSearch.search.trim() || location}
              onSave={(name) => {
                const failure = savedSearches.add(name, saveSearch);
                setError(failure);
                if (!failure) {
                  closeSaveSearch();
                  setSidebar(true);
                  setNotice('已保存常用搜索');
                }
              }}
              onCancel={closeSaveSearch}
            />
          )}
          {loadError ? (
            <div className="asset-library__empty">
              <Button small variant="secondary" onClick={refresh}>
                重新加载
              </Button>
            </div>
          ) : !data.items.length ? (
            <div className="asset-library__empty">
              {loading
                ? '正在读取资产…'
                : filtered
                  ? '没有符合条件的资产，试试重置筛选。'
                  : pickType
                    ? `还没有可用的${assetTypeLabels[pickType]}，请先导入。`
                    : '还没有资产。导入素材或运行工作流后，它们会出现在这里。'}
              {!loading && !filtered && (
                <Button small disabled={busy} onClick={() => inputRef.current?.click()}>
                  选择本地文件
                </Button>
              )}
            </div>
          ) : (
            // biome-ignore lint/a11y/noStaticElementInteractions: Clicking the empty space clears selection, also available via the toolbar.
            <div
              ref={grid}
              tabIndex={-1}
              className={`asset-library__grid ${layout === 'list' ? 'asset-library__grid--list' : ''}`}
              style={{ '--asset-tile': `${thumbnailSize}px` } as CSSProperties}
              {...marquee.handlers}
              onClickCapture={(event) => {
                if (marquee.ignoreClick.current && event.detail > 0) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
              onClick={(event) => {
                if (event.target === event.currentTarget && !blocked) clearPage();
              }}
            >
              {layout === 'list' && (
                <div className="asset-library__columns">
                  <button type="button" onClick={() => changeQuery({ sort: 'name' })}>
                    名称{sort === 'name' && ' ↑'}
                  </button>
                  <span className="asset-library__source">来源 · 分类</span>
                  <button
                    type="button"
                    className="asset-library__date"
                    onClick={() => changeQuery({ sort: sort === 'newest' ? 'oldest' : 'newest' })}
                  >
                    修改时间{sort === 'newest' ? ' ↓' : sort === 'oldest' ? ' ↑' : ''}
                  </button>
                  <button type="button" className="asset-library__size" onClick={() => changeQuery({ sort: 'size' })}>
                    大小{sort === 'size' && ' ↓'}
                  </button>
                </div>
              )}
              {data.items.map((asset, index) => (
                <Fragment key={asset.id}>
                  {asset.groupLabel && asset.groupLabel !== data.items[index - 1]?.groupLabel && (
                    <h4 className="asset-library__group-heading">{asset.groupLabel}</h4>
                  )}
                  <AssetCard
                    asset={asset}
                    batchMode={batchMode}
                    order={batchIds.indexOf(asset.id) + 1}
                    disabled={blocked}
                    unsaved={Boolean(drafts[asset.id])}
                    rename={
                      renameId === asset.id && (
                        <AssetInlineRename
                          name={drafts[asset.id]?.name ?? asset.name}
                          busy={busy}
                          onSave={(name) => renameAsset(asset, name)}
                          onCancel={(restoreFocus) => {
                            if (restoreFocus) renameFocus.current = asset.id;
                            setRenameId(undefined);
                          }}
                        />
                      )
                    }
                    draggable={!onPick && sidebar && data.categories.length > 0 && checkedIds.has(asset.id) && !blocked}
                    onDragStart={(event) => {
                      draggedAssetIds.current = checkedIds.has(asset.id) ? batchIds : [asset.id];
                      event.dataTransfer.setData(assetDragType, 'move');
                      event.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragEnd={() => {
                      draggedAssetIds.current = [];
                    }}
                    onFavorite={() => void toggleFavorite(asset)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      openMenu(asset, event.currentTarget, event.clientX, event.clientY);
                    }}
                    onClick={(event) => {
                      if (event.detail > 1) return;
                      startedInBatch.current = batchMode;
                      choose(asset.id, event);
                    }}
                    onDoubleClick={(event) => {
                      if (startedInBatch.current || batchMode || event.metaKey || event.ctrlKey || event.shiftKey)
                        return;
                      if (onPick) void addAssets([asset]);
                      else if (asset.type === 'image') {
                        previewCard.current = event.currentTarget;
                        setPreviewOpen(true);
                      } else preview(asset);
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      const renameSelected =
                        event.key === 'Enter' &&
                        batchIds.length === 1 &&
                        checkedIds.has(asset.id) &&
                        !event.altKey &&
                        !event.ctrlKey &&
                        !event.metaKey &&
                        !event.shiftKey;
                      if (!onPick && (event.key === 'F2' || renameSelected)) {
                        event.preventDefault();
                        if (!event.repeat) beginRename(asset);
                      } else if (event.key === ' ') {
                        event.preventDefault();
                        if (!event.repeat) preview(asset);
                      } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                        event.preventDefault();
                        openMenu(asset, event.currentTarget);
                      } else if (event.key === 'Enter' && onPick) {
                        event.preventDefault();
                        if (!batchMode && !event.repeat) void addAssets([asset]);
                      } else navigate(event, index);
                    }}
                  />
                </Fragment>
              ))}
              {marquee.rect && <div aria-hidden="true" className="asset-library__marquee" style={marquee.rect} />}
            </div>
          )}
          {keepSelection && batchAssets.length > 0 && (
            <AssetSelectionTray
              assets={batchAssets}
              invalidIds={invalidIds}
              limit={limit}
              busy={busy}
              onPreview={preview}
              onReorder={reorder}
              onRemove={remove}
            />
          )}
          <footer className="asset-library__pagination">
            {notice ? (
              <span role="status" className="asset-library__notice">
                {notice}
              </span>
            ) : (
              <span title={keepSelection ? '筛选或翻页会保留已选素材' : '筛选或翻页会清空本页选择'}>
                {batchIds.length
                  ? keepSelection
                    ? `本页已选 ${data.items.filter((asset) => checkedIds.has(asset.id)).length} 项`
                    : `本页已选 ${batchIds.length} / ${limit} 项`
                  : `${data.total} 项${filtered ? ` · 全库 ${data.libraryTotal}` : ''}`}
              </span>
            )}
            {layout === 'grid' && (
              <RangeInput
                aria-label="缩略图大小"
                min={100}
                max={224}
                step={4}
                value={thumbnailSize}
                onChange={(value) => changeView({ thumbnailSize: value })}
              />
            )}
            {data.total > data.pageSize && (
              <>
                <Button
                  small
                  variant="secondary"
                  title={!keepSelection && batchIds.length ? '翻页将清空本页选择' : undefined}
                  disabled={loading || data.page <= 1}
                  onClick={() => changeQuery({ page: data.page - 1 })}
                >
                  上一页
                </Button>
                <span>
                  {data.page} / {Math.max(1, Math.ceil(data.total / data.pageSize))}
                </span>
                <Button
                  small
                  variant="secondary"
                  title={!keepSelection && batchIds.length ? '翻页将清空本页选择' : undefined}
                  disabled={loading || data.page * data.pageSize >= data.total}
                  onClick={() => changeQuery({ page: data.page + 1 })}
                >
                  下一页
                </Button>
              </>
            )}
            {(!details || keepSelection) && batchIds.length > 0 && (
              <Button small disabled={!canSubmit} onClick={() => void addAssets(batchAssets)}>
                {primary}（{batchIds.length}）
              </Button>
            )}
          </footer>
        </GlassHost>
        {details && (
          <GlassHost as="aside" className="asset-library__details modal-inset-panel">
            <div className="asset-library__details-heading">
              <h3 title={active?.name}>{active?.name || (batchMode && !onPick ? '批量操作' : '资产详情')}</h3>
              {(active || batchIds.length > 0) && (
                <IconButton
                  compact
                  disabled={busy}
                  label="清除资产选择"
                  icon={<X size={16} />}
                  onClick={() => single()}
                />
              )}
            </div>
            {batchMode && !onPick && (
              <AssetBatchDetails
                selection={batchIds.join(',')}
                count={batchIds.length}
                disabled={blocked}
                onApply={(change) => void applyBatch(change)}
                onDownload={() => void downloadSelection()}
                onBackfill={onBatchBackfill ? () => void addAssets(batchAssets) : undefined}
                supported={batchAssets.every(canBackfill)}
              />
            )}
            {onPick && active && (
              <>
                <div className="asset-library__details-content" key={active.id}>
                  <AssetPreview
                    asset={active}
                    previewTrigger={previewTrigger}
                    onOpenPreview={() => setPreviewOpen(true)}
                    busy={busy}
                  />
                </div>
                {!keepSelection && (
                  <div className="asset-library__detail-actions">
                    <Button small disabled={blocked} onClick={() => void addAssets(batchMode ? batchAssets : [active])}>
                      {destination}（{batchIds.length}）
                    </Button>
                  </div>
                )}
              </>
            )}
            {selected && !onPick && (
              <AssetDetails
                key={selected.id}
                asset={selected}
                draft={drafts[selected.id]}
                onDraft={(draft) => {
                  if (draft) setDrafts((current) => ({ ...current, [selected.id]: draft }));
                  else clearDrafts([selected.id]);
                }}
                generationActions={generationActions}
                onPreviewReference={setReferencePreview}
                previewTrigger={previewTrigger}
                onOpenPreview={() => setPreviewOpen(true)}
                busy={blocked}
                categories={data.categories}
                onBackfill={() => void addAssets([selected])}
                onBackfillSelected={selectedIoId ? () => void addAssets([selected], selectedIoId) : undefined}
                onDelete={() => void deleteAsset(selected)}
                onSave={async (name, nextCategory, tags) => {
                  if (!validTags(tags)) {
                    setError('标签最多 20 个，每个最多 40 字符');
                    return;
                  }
                  await saveMetadata(selected, { name, category: nextCategory, tags }, () => {
                    clearDrafts([selected.id]);
                    setNotice('整理信息已保存');
                  });
                }}
              />
            )}
            {!active && (!batchMode || onPick) && (
              <div className="asset-library__details-empty">
                <FolderOpen size={32} />
                <strong>选择一个资产</strong>
                <p>
                  {batchMode
                    ? `按添加顺序选择，最多 ${pickLimit} 项。按住 Shift 可连选。`
                    : onPick
                      ? `空格快速查看，双击添加文件。本次最多选择 ${limit} 项。`
                      : '空格快速查看，方向键切换。按住 ⌘ 或 Ctrl 多选，Shift 连选。'}
                </p>
              </div>
            )}
          </GlassHost>
        )}
      </div>
      {menu && !blocked && checkedIds.has(menu.asset.id) && (
        <AssetMenu anchor={menu} dismiss={dismissMenu}>
          <MenuItem onClick={() => preview(menu.asset)}>
            <Eye />
            快速查看
          </MenuItem>
          <MenuItem disabled={!canSubmit} onClick={() => void addAssets(batchAssets)}>
            <Plus />
            {primary}（{batchIds.length}）
          </MenuItem>
          <MenuItem onClick={() => setDetails(true)}>
            <Info />
            {batchMode && !onPick ? '批量整理' : '显示详情'}
          </MenuItem>
          {!onPick && batchIds.length === 1 && (
            <MenuItem onClick={() => beginRename(menu.asset)}>
              <PencilSimple />
              重命名
            </MenuItem>
          )}
          {!onPick && batchIds.length === 1 && (
            <MenuItem disabled={blocked} onClick={() => void toggleFavorite(menu.asset)}>
              <Star />
              {menu.asset.favorite ? '取消收藏' : '收藏'}
            </MenuItem>
          )}
          {!onPick &&
            (batchMode ? (
              <MenuItem disabled={blocked} onClick={() => void downloadSelection()}>
                <DownloadSimple />
                下载所选资产
              </MenuItem>
            ) : (
              toSafeHref(menu.asset.url) && (
                <a className="ui-menu-item" download={menu.asset.originalName} href={toSafeHref(menu.asset.url)}>
                  <DownloadSimple />
                  下载原文件
                </a>
              )
            ))}
        </AssetMenu>
      )}
    </ModalSurface>
  );

  return (
    <>
      {library}
      {quickLook && <AssetQuickLook preview={quickLook} theme={theme} onClose={() => setQuickLook(undefined)} />}
      {referencePreview && (
        <ImagePreviewModal
          theme={theme}
          src={referencePreview}
          overlayClassName="asset-library-image-preview"
          onClose={() => setReferencePreview(undefined)}
        />
      )}
      {previewAsset && (
        <ImagePreviewModal
          theme={theme}
          src={previewAsset.url}
          alt={previewAsset.name}
          closeLabel="关闭大图"
          overlayClassName="asset-library-image-preview"
          onClose={closePreview}
        />
      )}
    </>
  );
}
