import { type CSSProperties, Fragment, type KeyboardEvent, type RefObject, useRef } from 'react';
import { Button } from '@/ui/FormPrimitives';
import type { LibraryAsset } from '../../lib/api/assets';
import { AssetCard, AssetInlineRename, assetDragType } from '../AssetLibraryBrowser';
import { type AssetDraft, assetTypeLabels } from '../assetLibraryFields';
import type { useAssetMarquee } from '../useAssetMarquee';
import type { AssetSearchQuery } from '../useAssetPage';

type MarqueeState = ReturnType<typeof useAssetMarquee>;

type AssetLibraryGridProps = {
  grid: RefObject<HTMLDivElement | null>;
  items: LibraryAsset[];
  categoriesCount: number;
  loadError: string;
  loading: boolean;
  filtered: boolean;
  busy: boolean;
  blocked: boolean;
  isPickMode: boolean;
  pickType?: LibraryAsset['type'];
  sidebar: boolean;
  layout: 'grid' | 'list';
  thumbnailSize: number;
  sort: string;
  batchMode: boolean;
  batchIds: string[];
  checkedIds: Set<string>;
  drafts: Record<string, AssetDraft>;
  renameId?: string;
  marquee: MarqueeState;
  onRefresh: () => void;
  onImportClick: () => void;
  onClearPage: () => void;
  onChangeSort: (sort: AssetSearchQuery['sort']) => void;
  onRenameSave: (asset: LibraryAsset, name: string) => void;
  onRenameCancel: (assetId: string, restoreFocus: boolean) => void;
  onBeginRename: (asset: LibraryAsset) => void;
  onStartDrag: (assetId: string) => void;
  onEndDrag: () => void;
  onToggleFavorite: (asset: LibraryAsset) => void;
  onOpenMenu: (asset: LibraryAsset, trigger: HTMLButtonElement, x?: number, y?: number) => void;
  onChoose: (id: string, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void;
  onAddSingle: (asset: LibraryAsset) => void;
  onOpenCardPreview: (card: HTMLButtonElement) => void;
  onPreview: (asset: LibraryAsset) => void;
  onNavigate: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void;
};

export function AssetLibraryGrid({
  grid,
  items,
  categoriesCount,
  loadError,
  loading,
  filtered,
  busy,
  blocked,
  isPickMode,
  pickType,
  sidebar,
  layout,
  thumbnailSize,
  sort,
  batchMode,
  batchIds,
  checkedIds,
  drafts,
  renameId,
  marquee,
  onRefresh,
  onImportClick,
  onClearPage,
  onChangeSort,
  onRenameSave,
  onRenameCancel,
  onBeginRename,
  onStartDrag,
  onEndDrag,
  onToggleFavorite,
  onOpenMenu,
  onChoose,
  onAddSingle,
  onOpenCardPreview,
  onPreview,
  onNavigate,
}: AssetLibraryGridProps) {
  const startedInBatch = useRef(false);

  if (loadError) {
    return (
      <div className="asset-library__empty">
        <Button small variant="secondary" onClick={onRefresh}>
          重新加载
        </Button>
      </div>
    );
  }

  if (!items.length) {
    return (
      <div className="asset-library__empty">
        {loading
          ? '正在读取资产…'
          : filtered
            ? '没有符合条件的资产，试试重置筛选。'
            : pickType
              ? `还没有可用的${assetTypeLabels[pickType]}，请先导入。`
              : '还没有资产。导入素材或运行工作流后，它们会出现在这里。'}
        {!loading && !filtered && (
          <Button small disabled={busy} onClick={onImportClick}>
            选择本地文件
          </Button>
        )}
      </div>
    );
  }

  return (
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
        if (event.target === event.currentTarget && !blocked) onClearPage();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && event.target === event.currentTarget && !blocked) onClearPage();
      }}
    >
      {layout === 'list' && (
        <div className="asset-library__columns">
          <button type="button" onClick={() => onChangeSort('name')}>
            名称{sort === 'name' && ' ↑'}
          </button>
          <span className="asset-library__source">来源 · 分类</span>
          <button
            type="button"
            className="asset-library__date"
            onClick={() => onChangeSort(sort === 'newest' ? 'oldest' : 'newest')}
          >
            修改时间{sort === 'newest' ? ' ↓' : sort === 'oldest' ? ' ↑' : ''}
          </button>
          <button type="button" className="asset-library__size" onClick={() => onChangeSort('size')}>
            大小{sort === 'size' && ' ↓'}
          </button>
        </div>
      )}
      {items.map((asset, index) => (
        <Fragment key={asset.id}>
          {asset.groupLabel && asset.groupLabel !== items[index - 1]?.groupLabel && (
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
                  onSave={(name) => onRenameSave(asset, name)}
                  onCancel={(restoreFocus) => onRenameCancel(asset.id, restoreFocus)}
                />
              )
            }
            draggable={!isPickMode && sidebar && categoriesCount > 0 && checkedIds.has(asset.id) && !blocked}
            onDragStart={(event) => {
              onStartDrag(asset.id);
              event.dataTransfer.setData(assetDragType, 'move');
              event.dataTransfer.effectAllowed = 'move';
            }}
            onDragEnd={onEndDrag}
            onFavorite={() => onToggleFavorite(asset)}
            onContextMenu={(event) => {
              event.preventDefault();
              onOpenMenu(asset, event.currentTarget, event.clientX, event.clientY);
            }}
            onClick={(event) => {
              if (event.detail > 1) return;
              startedInBatch.current = batchMode;
              onChoose(asset.id, event);
            }}
            onDoubleClick={(event) => {
              if (startedInBatch.current || batchMode || event.metaKey || event.ctrlKey || event.shiftKey) return;
              if (isPickMode) onAddSingle(asset);
              else if (asset.type === 'image') onOpenCardPreview(event.currentTarget);
              else onPreview(asset);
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
              if (!isPickMode && (event.key === 'F2' || renameSelected)) {
                event.preventDefault();
                if (!event.repeat) onBeginRename(asset);
              } else if (event.key === ' ') {
                event.preventDefault();
                if (!event.repeat) onPreview(asset);
              } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                event.preventDefault();
                onOpenMenu(asset, event.currentTarget);
              } else if (event.key === 'Enter' && isPickMode) {
                event.preventDefault();
                if (!batchMode && !event.repeat) onAddSingle(asset);
              } else onNavigate(event, index);
            }}
          />
        </Fragment>
      ))}
      {marquee.rect && <div aria-hidden="true" className="asset-library__marquee" style={marquee.rect} />}
    </div>
  );
}
