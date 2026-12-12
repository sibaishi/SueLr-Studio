import { IconButton } from '@/ui/CanvasPrimitives';
import { DialogCloseButton, DialogHeader } from '@/ui/DialogPrimitives';
import { StatusNotice } from '@/ui/FeedbackPrimitives';
import { Button, Select } from '@/ui/FormPrimitives';
import { GlassHost } from '@/ui/GlassSurface';
import { SearchInput } from '@/ui/MenuPrimitives';
import { ModalSurface } from '@/ui/ModalSurface';
import { Badge } from '@/ui/PanelPrimitives';
import { FileText, FolderOpen, MagnifyingGlass, Square, Star, UploadSimple, X } from '@phosphor-icons/react';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import {
  type AssetBatchChange,
  type LibraryAsset,
  fetchAssets,
  mutateAssetBatch,
  removeAsset,
  updateAsset,
} from '../lib/api/assets';
import { uploadFile } from '../lib/api/files';
import { archiveLimit, downloadArchive, readArchiveAsset, safeArchiveName } from '../lib/fileArchive';
import { backfillGenerationReferences, reuseGenerationParameters } from '../lib/generationActions';
import { buildIoFilePatch, findEditableIoNode } from '../lib/ioNodeFiles';
import { useWorkflowStore } from '../lib/store';
import { AssetBatchDetails, AssetDetails, AssetPreview } from './AssetLibraryDetails';
import { ImagePreviewModal } from './ImagePreviewModal';
import type { GenerationActions } from './ResultGenerationDetails';
import { useWorkflowConfirm } from './WorkflowConfirmDialog';
import { type AssetDraft, assetTypeLabels, canBackfill, fileSize, validTags } from './assetLibraryFields';
import { type AssetLibrarySource, useAssetPage } from './useAssetPage';
import './asset-library.css';

const imageAccept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';
const mediaAccept = `${imageAccept},video/mp4,video/webm,video/quicktime,video/x-m4v,video/ogg,audio/*`;

type AssetLibraryProps = {
  onClose: () => void;
  position: { x: number; y: number };
  onPick?: (assets: LibraryAsset[]) => Promise<void>;
  pickLimit?: number;
  pickType?: LibraryAsset['type'];
};

const projectSource: AssetLibrarySource = {
  list: fetchAssets,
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
  const {
    query,
    changeQuery,
    reset,
    showImported,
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
  } = useAssetPage(sourceApi, pickType, lastExecutionTime);
  const { search, type, source, category, favorite, sort, group } = query;
  const filtered = Boolean(search || type !== 'all' || source !== 'all' || category || favorite);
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
  const [progress, setProgress] = useState('');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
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

  const [batchMode, setBatchMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const blocked = busy || loading || Boolean(loadError);
  const [notice, setNotice] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const batchIds = batchAssets.map((asset) => asset.id);
  const allChecked = batchIds.length > 0 && batchIds.length === data.items.length;
  const active = onPick && batchMode ? (selected ?? batchAssets.at(-1)) : selected;
  const previewAsset = previewOpen ? active : null;
  const limit = onPick ? pickLimit : data.pageSize;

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
      setBatchMode(false);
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
    select(undefined);
    clearDrafts([asset.id]);
    setNotice('已从资产库删除');
    refresh();
  }

  function toggleBatchMode() {
    setBatchMode(!batchMode);
    setCheckedIds(new Set());
    select(undefined);
    setError('');
  }

  function choose(asset: LibraryAsset, range: boolean) {
    setError('');
    if (!batchMode) {
      select(asset.id);
      return;
    }
    const next = new Set(checkedIds);
    const anchor = data.items.findIndex((item) => item.id === batchIds.at(-1));
    if (range && anchor >= 0) {
      const index = data.items.indexOf(asset);
      const items = data.items.slice(Math.min(anchor, index), Math.max(anchor, index) + 1);
      for (const item of index < anchor ? items.reverse() : items) next.add(item.id);
    } else if (next.has(asset.id)) next.delete(asset.id);
    else next.add(asset.id);
    if (next.size > limit) {
      setError(`最多可选择 ${limit} 个文件`);
      return;
    }
    setCheckedIds(next);
    if (onPick) select(next.has(asset.id) ? asset.id : [...next].at(-1));
  }

  async function applyBatch(change: AssetBatchChange) {
    if (!batchIds.length || blocked || !(await allowDiscard(batchIds))) return;
    setBusy(true);
    setNotice('');
    setError('');
    const result = await sourceApi.batch(batchIds, change);
    setBusy(false);
    refresh();
    if (!result.success || !result.data) {
      setError(result.error || '批量操作失败');
      return;
    }
    clearDrafts(batchIds);
    setCheckedIds(new Set());
    setNotice(
      change.action === 'remove' ? `已从资产库删除 ${result.data.count} 个资产` : `已更新 ${result.data.count} 个资产`,
    );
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
      if (onPick) await onPick(assets);
      else if (batchMode && onBatchBackfill) await onBatchBackfill(assets);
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
      inactive={Boolean(previewAsset || referencePreview)}
      onClose={requestClose}
      size="workspace"
      rootClassName="asset-library-overlay"
      panelClassName="asset-library"
      backdropLabel="关闭资产库"
      rootProps={{
        'data-workflow-modal-overlay': '',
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
      <DialogHeader
        className="asset-library__header modal-inset-panel"
        eyebrow="Asset Library"
        title={onPick ? '从资产库添加文件' : '资产库'}
        badge={<Badge>{data.libraryTotal} 个资产</Badge>}
        description={
          batchMode
            ? onPick
              ? `按顺序勾选，最多 ${pickLimit} 项。按住 Shift 连选，筛选或翻页会清空选择。`
              : '按住 Shift 连选，筛选或翻页会清空选择。'
            : onPick
              ? pickType === 'image'
                ? '选择一张图片添加到画板'
                : '单击预览，双击直接添加文件'
              : '拖入文件即可导入，双击图片可查看大图'
        }
        actions={
          <>
            {notice && (
              <span className="asset-library__notice" role="status">
                {notice}
              </span>
            )}
            <Button small variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
              <UploadSimple size={15} />
              {progress || '导入素材'}
            </Button>
            <Button small variant="secondary" disabled={loading || busy} onClick={refresh}>
              刷新
            </Button>
            <DialogCloseButton label="关闭资产库" onClick={requestClose} />
          </>
        }
      />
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
      <GlassHost as="div" className="asset-library__filters modal-inset-panel">
        <SearchInput
          className="asset-library__search"
          icon={<MagnifyingGlass size={14} />}
          aria-label="搜索资产"
          placeholder="搜索名称、分类、标签…"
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
        <Select aria-label="资产来源" value={source} onChange={(value) => changeQuery({ source: value })}>
          <option value="all">全部来源</option>
          <option value="uploaded">上传素材</option>
          <option value="generated">生成结果</option>
        </Select>
        <Select aria-label="资产分类" value={category} onChange={(value) => changeQuery({ category: value })}>
          <option value="">全部分类</option>
          {[...new Set([...data.categories, category].filter(Boolean))].map((c) => (
            <option key={c}>{c}</option>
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
        <Button variant="secondary" small aria-pressed={favorite} onClick={() => changeQuery({ favorite: !favorite })}>
          <Star weight={favorite ? 'fill' : 'regular'} />
          仅收藏
        </Button>
      </GlassHost>
      {(error || loadError) && (
        <StatusNotice tone="error" role="alert">
          {error || loadError}
        </StatusNotice>
      )}
      <div className="asset-library__body">
        <GlassHost as="main" className="asset-library__results modal-inset-panel" aria-busy={loading}>
          <div className="asset-library__section-heading">
            <h3>
              {favorite ? '收藏资产' : filtered ? '筛选结果' : '全部资产'} <Badge>{data.total}</Badge>
            </h3>
            {(filtered || sort !== 'newest' || group !== 'none') && (
              <Button variant="secondary" small onClick={reset}>
                重置筛选
              </Button>
            )}
            <div className="asset-library__batch-controls" role="group" aria-label="资产展现方式">
              <Button small variant="secondary" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}>
                网格
              </Button>
              <Button small variant="secondary" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}>
                列表
              </Button>
            </div>
            {(!onPick || pickLimit > 1) && (
              <div className="asset-library__batch-controls">
                {batchMode && data.items.length <= limit && (
                  <Button
                    variant="secondary"
                    small
                    disabled={blocked || !data.items.length}
                    onClick={() => {
                      setCheckedIds(allChecked ? new Set() : new Set(data.items.map((asset) => asset.id)));
                      if (onPick) select(allChecked ? undefined : data.items[0]?.id);
                    }}
                  >
                    {allChecked ? '取消全选' : '全选本页'}
                  </Button>
                )}
                <Button variant="secondary" small disabled={busy} onClick={toggleBatchMode} aria-pressed={batchMode}>
                  {batchMode ? '退出多选' : '多选'}
                </Button>
              </div>
            )}
          </div>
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
            <div ref={grid} className={`asset-library__grid ${layout === 'list' ? 'asset-library__grid--list' : ''}`}>
              {data.items.map((asset, index) => (
                <Fragment key={asset.id}>
                  {asset.groupLabel && asset.groupLabel !== data.items[index - 1]?.groupLabel && (
                    <h4 className="asset-library__group-heading">{asset.groupLabel}</h4>
                  )}
                  <article
                    className={`asset-library__card ${(batchMode ? checkedIds.has(asset.id) : selected?.id === asset.id) ? 'is-selected' : ''}`}
                  >
                    <button
                      type="button"
                      className="asset-library__select"
                      aria-label={batchMode ? `选择 ${asset.name}` : `查看 ${asset.name}`}
                      title={asset.generation ? '含生成信息' : undefined}
                      aria-pressed={batchMode ? checkedIds.has(asset.id) : selected?.id === asset.id}
                      disabled={blocked}
                      onClick={(event) => choose(asset, event.shiftKey)}
                      onDoubleClick={(event) => {
                        if (batchMode) return;
                        if (onPick) void addAssets([asset]);
                        else if (asset.type === 'image') {
                          previewCard.current = event.currentTarget;
                          setPreviewOpen(true);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && onPick && !batchMode) {
                          event.preventDefault();
                          void addAssets([asset]);
                          return;
                        }
                        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                        if (!step) return;
                        event.preventDefault();
                        const next = data.items[index + step];
                        if (!next) return;
                        grid.current
                          ?.querySelectorAll<HTMLButtonElement>('.asset-library__select')
                          [index + step]?.focus();
                        if (!batchMode) select(next.id);
                      }}
                    >
                      {batchMode && (
                        <span className="asset-library__batch-check" aria-hidden="true">
                          {checkedIds.has(asset.id) ? batchIds.indexOf(asset.id) + 1 : <Square size={18} />}
                        </span>
                      )}
                      <div className="asset-library__thumbnail">
                        {asset.type === 'image' ? (
                          <img
                            src={asset.thumbnailUrl || asset.url}
                            alt={asset.name}
                            loading="lazy"
                            onError={(e) => {
                              if (e.currentTarget.getAttribute('src') !== asset.url) e.currentTarget.src = asset.url;
                            }}
                          />
                        ) : (
                          <span>{assetTypeLabels[asset.type]}</span>
                        )}
                      </div>
                      <strong title={asset.name}>
                        {drafts[asset.id] && <span className="asset-library__unsaved">未保存 </span>}
                        {asset.name}
                      </strong>
                      <small>
                        {asset.generation && (
                          <span className="asset-library__recipe" title="含生成信息">
                            <FileText size={13} />
                          </span>
                        )}
                        {asset.source === 'uploaded' ? '上传素材' : '生成结果'} · {asset.category || '未分类'}
                        <span className="asset-library__card-meta">
                          {new Date(asset.modifiedAt).toLocaleDateString()} · {fileSize(asset.size)}
                        </span>
                      </small>
                    </button>
                    {!batchMode && (
                      <IconButton
                        compact
                        className="asset-library__favorite"
                        disabled={blocked}
                        label={`${asset.favorite ? '取消收藏' : '收藏'} ${asset.name}`}
                        pressed={asset.favorite}
                        onClick={() => void toggleFavorite(asset)}
                        icon={<Star size={18} weight={asset.favorite ? 'fill' : 'regular'} />}
                      />
                    )}
                  </article>
                </Fragment>
              ))}
            </div>
          )}
          {data.total > data.pageSize && (
            <footer className="asset-library__pagination">
              <span>共 {data.total} 个匹配资产</span>
              <Button
                small
                variant="secondary"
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
                disabled={loading || data.page * data.pageSize >= data.total}
                onClick={() => changeQuery({ page: data.page + 1 })}
              >
                下一页
              </Button>
            </footer>
          )}
        </GlassHost>
        <GlassHost as="aside" className="asset-library__details modal-inset-panel">
          <div className="asset-library__details-heading">
            <h3 title={active?.name}>{active?.name || (batchMode && !onPick ? '批量操作' : '资产详情')}</h3>
            {(active || batchIds.length > 0) && (
              <IconButton
                compact
                disabled={busy}
                label="清除资产选择"
                icon={<X size={16} />}
                onClick={() => {
                  select(undefined);
                  setCheckedIds(new Set());
                  setError('');
                }}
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
              <div className="asset-library__detail-actions">
                <Button small disabled={blocked} onClick={() => void addAssets(batchMode ? batchAssets : [active])}>
                  {batchMode ? `添加所选文件（${batchIds.length}）` : '添加所选文件'}
                </Button>
              </div>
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
                setError('');
                setBusy(true);
                const result = await sourceApi.update(selected.id, { name, category: nextCategory, tags });
                setBusy(false);
                if (!result.success || !result.data) {
                  setError(result.error || '保存失败');
                  return;
                }
                updateItem(result.data);
                clearDrafts([selected.id]);
                setNotice('整理信息已保存');
                refresh();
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
                    ? '单击查看内容，双击添加文件。'
                    : '单击预览，使用左右方向键切换素材。'}
              </p>
            </div>
          )}
        </GlassHost>
      </div>
    </ModalSurface>
  );

  return (
    <>
      {library}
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
