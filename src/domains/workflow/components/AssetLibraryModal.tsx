import { UploadSimple } from '@phosphor-icons/react';
import { useState } from 'react';
import { StatusNotice } from '@/ui/FeedbackPrimitives';
import { GlassHost } from '@/ui/GlassSurface';
import { ModalSurface } from '@/ui/ModalSurface';
import type { LibraryAsset } from '../lib/api/assets';
import { backfillGenerationReferences, reuseGenerationParameters } from '../lib/generationActions';
import { buildIoFilePatch, findEditableIoNode, readIoNodeFiles } from '../lib/ioNodeFiles';
import { useWorkflowStore } from '../lib/store';
import { AssetSelectionTray, AssetSidebar } from './AssetLibraryBrowser';
import { AssetQuickLook } from './AssetLibraryPreview';
import { AssetSavedSearchList } from './AssetSavedSearches';
import { AssetLibraryContextMenu } from './asset-library/AssetLibraryContextMenu';
import { AssetLibraryDetailsPane } from './asset-library/AssetLibraryDetailsPane';
import { AssetLibraryFooter } from './asset-library/AssetLibraryFooter';
import { AssetLibraryGrid } from './asset-library/AssetLibraryGrid';
import { AssetLibraryHeader } from './asset-library/AssetLibraryHeader';
import { AssetLibraryToolbar } from './asset-library/AssetLibraryToolbar';
import {
  type AssetLibraryViewProps,
  imageAccept,
  mediaAccept,
  projectSource,
  useAssetLibraryController,
} from './asset-library/useAssetLibraryController';
import { canBackfill } from './assetLibraryFields';
import { ImagePreviewModal } from './ImagePreviewModal';
import { useWorkflowConfirm } from './WorkflowConfirmDialog';
import './asset-library.css';

type AssetLibraryProps = {
  onClose: () => void;
  onDockToCanvas?: () => void;
  position: { x: number; y: number };
  onPick?: (assets: LibraryAsset[]) => Promise<void>;
  pickLimit?: number;
  pickAction?: string;
  pickType?: LibraryAsset['type'];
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

async function appendProjectAssetsToIo(assets: LibraryAsset[], targetId: string) {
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
  if (store.activeDocumentId !== documentId) throw new Error('工作流已切换，请重新回填。');
  const targetNode = findEditableIoNode(targetId, store.nodes, store.edges);
  if (!targetNode) throw new Error('选中的 IO 已不可回填。');
  const currentData = (targetNode.data || {}) as Record<string, unknown>;
  const existingText = typeof currentData.text === 'string' ? currentData.text : '';
  const mergedText = [existingText, ...texts].filter(Boolean).join('\n');
  const existingFiles = readIoNodeFiles(currentData);
  const appendedFiles = [
    ...existingFiles,
    ...media.map((item, offset) => ({
      index: existingFiles.length + offset,
      name: item.name,
      content: item.url,
      src: item.url,
      kind: item.type,
    })),
  ];
  store.updateNodeData(targetId, {
    ...(texts.length > 0 ? { text: mergedText } : {}),
    ...(media.length > 0 ? { fileUrl: '', ...buildIoFilePatch(appendedFiles) } : {}),
  });
  store.selectNode(targetId);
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
      onBatchBackfillSelected={(assets, id) => appendProjectAssetsToIo(assets, id)}
    />
  );
}

type AssetLibraryModalViewProps = AssetLibraryViewProps & {
  onDockToCanvas?: () => void;
  onBatchBackfillSelected?: (assets: LibraryAsset[], targetId: string) => Promise<void>;
};

export function AssetLibraryView(props: AssetLibraryModalViewProps) {
  const {
    onDockToCanvas,
    onPick,
    pickLimit = 1,
    pickType,
    selectedIoId,
    onBatchBackfill,
    onBatchBackfillSelected,
    theme,
    generationActions,
  } = props;
  const ctrl = useAssetLibraryController(props);
  const confirmDiscard = useWorkflowConfirm();
  const [batchBackfillBusy, setBatchBackfillBusy] = useState(false);
  const { query } = ctrl;
  const isPickMode = Boolean(onPick);

  async function handleBatchBackfillSelected() {
    if (!selectedIoId || !onBatchBackfillSelected || ctrl.blocked || batchBackfillBusy || !ctrl.batchAssets.length) {
      return;
    }
    const unsavedCount = Object.values(ctrl.drafts).filter(Boolean).length;
    if (unsavedCount > 0) {
      const ok = await confirmDiscard({
        title: '放弃未保存的整理信息？',
        message: `有 ${unsavedCount} 个资产的名称、分类或标签尚未保存。继续操作会放弃这些修改。`,
        confirmText: '放弃修改',
        cancelText: '继续编辑',
        tone: 'danger',
      });
      if (!ok) return;
    }
    setBatchBackfillBusy(true);
    ctrl.setError('');
    try {
      await onBatchBackfillSelected(ctrl.batchAssets, selectedIoId);
      props.onClose();
    } catch (err) {
      ctrl.setError(err instanceof Error ? err.message : '无法回填到当前 IO');
    } finally {
      setBatchBackfillBusy(false);
    }
  }

  async function handleDockToCanvas() {
    if (!onDockToCanvas || ctrl.busy) return;
    const unsavedCount = Object.values(ctrl.drafts).filter(Boolean).length;
    if (unsavedCount > 0) {
      const ok = await confirmDiscard({
        title: '放弃未保存的整理信息？',
        message: `有 ${unsavedCount} 个资产的名称、分类或标签尚未保存。切换为侧边抽屉会放弃这些修改。`,
        confirmText: '放弃并切换',
        cancelText: '继续编辑',
        tone: 'danger',
      });
      if (!ok) return;
    }
    onDockToCanvas();
  }

  const library = (
    <ModalSurface
      ariaLabel={isPickMode ? '从资产库添加文件' : '资产库'}
      inactive={Boolean(ctrl.quickLook || ctrl.previewAsset || ctrl.referencePreview)}
      onClose={ctrl.requestClose}
      size="workspace"
      rootClassName="asset-library-overlay"
      panelClassName="asset-library"
      backdropLabel="关闭资产库"
      rootProps={{
        'data-workflow-modal-overlay': '',
        onKeyDown: (event) => {
          if (event.key === 'Escape' && ctrl.marquee.cancel()) event.preventDefault();
        },
        onDragOver: (event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = ctrl.busy ? 'none' : 'copy';
          ctrl.setDragging(!ctrl.busy);
        },
        onDragLeave: (event) => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
            ctrl.setDragging(false);
        },
        onDrop: (event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.stopPropagation();
          ctrl.setDragging(false);
          void ctrl.importFiles(Array.from(event.dataTransfer.files));
        },
        ...(theme ? { 'data-theme': theme } : {}),
      }}
      isolateKeyboard
    >
      {ctrl.dragging && (
        <div className="asset-library__drop">
          <UploadSimple size={32} />
          松开以导入{pickType === 'image' ? '图片' : '素材'}
        </div>
      )}
      <input
        ref={ctrl.inputRef}
        data-testid="asset-import"
        type="file"
        multiple
        accept={pickType === 'image' ? imageAccept : mediaAccept}
        hidden
        onChange={(event) => {
          void ctrl.importFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
      <AssetLibraryHeader
        sidebar={ctrl.sidebar}
        onToggleSidebar={() => ctrl.setSidebar(!ctrl.sidebar)}
        title={isPickMode ? ctrl.destination : '资产库'}
        scopedSearch={ctrl.scopedSearch}
        search={query.search}
        type={query.type}
        pickType={pickType}
        sort={query.sort}
        group={query.group}
        busy={ctrl.busy}
        loading={ctrl.loading}
        progress={ctrl.progress}
        details={ctrl.details}
        onChangeQuery={ctrl.changeQuery}
        onImportClick={() => ctrl.inputRef.current?.click()}
        onDockToCanvas={!isPickMode && onDockToCanvas ? () => void handleDockToCanvas() : undefined}
        onRefresh={ctrl.refresh}
        onToggleDetails={() => ctrl.setDetails(!ctrl.details)}
        onClose={ctrl.requestClose}
      />
      {(ctrl.error || ctrl.loadError) && (
        <StatusNotice tone="error" role="alert">
          {ctrl.error || ctrl.loadError}
        </StatusNotice>
      )}
      <div className="asset-library__body">
        {ctrl.sidebar && (
          <AssetSidebar
            location={query}
            categories={ctrl.data.categories}
            onChange={ctrl.changeQuery}
            savedSearches={
              !pickType && (
                <AssetSavedSearchList
                  searches={ctrl.savedSearches.searches}
                  query={query}
                  onApply={(saved) => ctrl.changeQuery(saved)}
                  onRemove={(name) => ctrl.setError(ctrl.savedSearches.remove(name))}
                />
              )
            }
            onDropCategory={isPickMode || ctrl.blocked ? undefined : ctrl.dropOnCategory}
          />
        )}
        <GlassHost as="main" className="asset-library__results modal-inset-panel" aria-busy={ctrl.loading}>
          <AssetLibraryToolbar
            canGoBack={ctrl.canGoBack}
            canGoForward={ctrl.canGoForward}
            busy={ctrl.busy}
            blocked={ctrl.blocked}
            location={ctrl.location}
            search={query.search}
            scopedSearch={ctrl.scopedSearch}
            filtered={ctrl.filtered}
            sort={query.sort}
            group={query.group}
            pickType={pickType}
            isPickMode={isPickMode}
            pickLimit={pickLimit}
            layout={ctrl.layout}
            batchMode={ctrl.batchMode}
            explicitMultiSelect={ctrl.explicitMultiSelect}
            itemCount={ctrl.data.items.length}
            limit={ctrl.limit}
            allChecked={ctrl.allChecked}
            firstBatchAsset={ctrl.batchAssets[0]}
            saveSearch={ctrl.saveSearch}
            onTravel={ctrl.travel}
            onSearchAll={() => ctrl.changeQuery({ source: 'all', category: '', favorite: false, type: 'all' })}
            onReset={ctrl.reset}
            onOpenSaveSearch={ctrl.openSaveSearch}
            onSaveCurrentSearch={ctrl.saveCurrentSearch}
            onCancelSaveSearch={ctrl.closeSaveSearch}
            onChangeLayout={(layout) => ctrl.changeView({ layout })}
            onToggleSelectPage={() => (ctrl.allChecked ? ctrl.clearPage() : ctrl.selectPage())}
            onToggleBatchMode={ctrl.toggleBatchMode}
            onPreview={ctrl.preview}
            onOpenMenu={(asset, trigger) => ctrl.openMenu(asset, trigger)}
          />
          <AssetLibraryGrid
            grid={ctrl.grid}
            items={ctrl.data.items}
            categoriesCount={ctrl.data.categories.length}
            loadError={ctrl.loadError}
            loading={ctrl.loading}
            filtered={ctrl.filtered}
            busy={ctrl.busy}
            blocked={ctrl.blocked}
            isPickMode={isPickMode}
            pickType={pickType}
            sidebar={ctrl.sidebar}
            layout={ctrl.layout}
            thumbnailSize={ctrl.thumbnailSize}
            sort={query.sort}
            batchMode={ctrl.batchMode}
            batchIds={ctrl.batchIds}
            checkedIds={ctrl.checkedIds}
            drafts={ctrl.drafts}
            renameId={ctrl.renameId}
            marquee={ctrl.marquee}
            onRefresh={ctrl.refresh}
            onImportClick={() => ctrl.inputRef.current?.click()}
            onClearPage={ctrl.clearPage}
            onChangeSort={(sort) => ctrl.changeQuery({ sort })}
            onRenameSave={ctrl.renameAsset}
            onRenameCancel={ctrl.cancelRename}
            onBeginRename={ctrl.beginRename}
            onStartDrag={ctrl.startAssetDrag}
            onEndDrag={ctrl.endAssetDrag}
            onToggleFavorite={(asset) => void ctrl.toggleFavorite(asset)}
            onOpenMenu={ctrl.openMenu}
            onChoose={ctrl.choose}
            onAddSingle={(asset) => void ctrl.addAssets([asset])}
            onOpenCardPreview={ctrl.openCardPreview}
            onPreview={ctrl.preview}
            onNavigate={ctrl.navigate}
          />
          {ctrl.keepSelection && ctrl.batchAssets.length > 0 && (
            <AssetSelectionTray
              assets={ctrl.batchAssets}
              invalidIds={ctrl.invalidIds}
              limit={ctrl.limit}
              busy={ctrl.busy}
              onPreview={ctrl.preview}
              onReorder={ctrl.reorder}
              onRemove={ctrl.remove}
            />
          )}
          <AssetLibraryFooter
            notice={ctrl.notice}
            keepSelection={ctrl.keepSelection}
            batchCount={ctrl.batchIds.length}
            pageSelectedCount={ctrl.data.items.filter((asset) => ctrl.checkedIds.has(asset.id)).length}
            limit={ctrl.limit}
            total={ctrl.data.total}
            libraryTotal={ctrl.data.libraryTotal}
            filtered={ctrl.filtered}
            layout={ctrl.layout}
            thumbnailSize={ctrl.thumbnailSize}
            page={ctrl.data.page}
            pageSize={ctrl.data.pageSize}
            loading={ctrl.loading}
            details={ctrl.details}
            canSubmit={ctrl.canSubmit}
            primaryLabel={ctrl.primary}
            onThumbnailSizeChange={(thumbnailSize) => ctrl.changeView({ thumbnailSize })}
            onPageChange={(page) => ctrl.changeQuery({ page })}
            onSubmit={() => void ctrl.addAssets(ctrl.batchAssets)}
          />
        </GlassHost>
        {ctrl.details && (
          <AssetLibraryDetailsPane
            active={ctrl.active}
            selected={ctrl.selected}
            batchMode={ctrl.batchMode}
            isPickMode={isPickMode}
            keepSelection={ctrl.keepSelection}
            pickLimit={pickLimit}
            limit={ctrl.limit}
            destination={ctrl.destination}
            batchIds={ctrl.batchIds}
            batchAssets={ctrl.batchAssets}
            busy={ctrl.busy || batchBackfillBusy}
            blocked={ctrl.blocked || batchBackfillBusy}
            categories={ctrl.data.categories}
            drafts={ctrl.drafts}
            previewTrigger={ctrl.previewTrigger}
            generationActions={generationActions}
            selectedIoId={selectedIoId}
            hasBatchBackfill={Boolean(onBatchBackfill)}
            onClearSelection={() => ctrl.single()}
            onApplyBatch={(change) => void ctrl.applyBatch(change)}
            onDownloadSelection={() => void ctrl.downloadSelection()}
            onBatchBackfill={() => void ctrl.addAssets(ctrl.batchAssets)}
            onBatchBackfillSelected={
              selectedIoId && onBatchBackfillSelected ? () => void handleBatchBackfillSelected() : undefined
            }
            onPickSubmit={(assets) => void ctrl.addAssets(assets)}
            onOpenPreview={() => ctrl.setPreviewOpen(true)}
            onPreviewReference={ctrl.setReferencePreview}
            onSetDraft={ctrl.setAssetDraft}
            onBackfill={(asset, targetId) => void ctrl.addAssets([asset], targetId)}
            onDelete={(asset) => void ctrl.deleteAsset(asset)}
            onSaveDetails={ctrl.saveAssetDetails}
          />
        )}
      </div>
      {ctrl.menu && !ctrl.blocked && ctrl.checkedIds.has(ctrl.menu.asset.id) && (
        <AssetLibraryContextMenu
          anchor={ctrl.menu}
          blocked={ctrl.blocked}
          canSubmit={ctrl.canSubmit}
          primaryLabel={ctrl.primary}
          batchCount={ctrl.batchIds.length}
          batchMode={ctrl.batchMode}
          isPickMode={isPickMode}
          dismiss={ctrl.dismissMenu}
          onPreview={ctrl.preview}
          onSubmitBatch={() => void ctrl.addAssets(ctrl.batchAssets)}
          onShowDetails={() => ctrl.setDetails(true)}
          onBeginRename={ctrl.beginRename}
          onToggleFavorite={(asset) => void ctrl.toggleFavorite(asset)}
          onDownloadSelection={() => void ctrl.downloadSelection()}
        />
      )}
    </ModalSurface>
  );

  return (
    <>
      {library}
      {ctrl.quickLook && (
        <AssetQuickLook preview={ctrl.quickLook} theme={theme} onClose={() => ctrl.setQuickLook(undefined)} />
      )}
      {ctrl.referencePreview && (
        <ImagePreviewModal
          theme={theme}
          src={ctrl.referencePreview}
          overlayClassName="asset-library-image-preview"
          onClose={() => ctrl.setReferencePreview(undefined)}
        />
      )}
      {ctrl.previewAsset && (
        <ImagePreviewModal
          theme={theme}
          src={ctrl.previewAsset.url}
          alt={ctrl.previewAsset.name}
          closeLabel="关闭大图"
          overlayClassName="asset-library-image-preview"
          onClose={ctrl.closePreview}
        />
      )}
    </>
  );
}
