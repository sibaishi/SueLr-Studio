import { BookmarkSimple, CaretLeft, CaretRight, DotsThree, Eye, List, SquaresFour } from '@phosphor-icons/react';
import { IconButton } from '@/ui/CanvasPrimitives';
import { Button } from '@/ui/FormPrimitives';
import type { LibraryAsset } from '../../lib/api/assets';
import { AssetSaveSearchForm } from '../AssetSavedSearches';
import type { AssetSearchQuery } from '../useAssetPage';

type AssetLibraryToolbarProps = {
  canGoBack: boolean;
  canGoForward: boolean;
  busy: boolean;
  blocked: boolean;
  location: string;
  search: string;
  scopedSearch: boolean;
  filtered: boolean;
  sort: string;
  group: string;
  pickType?: LibraryAsset['type'];
  isPickMode: boolean;
  pickLimit: number;
  layout: 'grid' | 'list';
  batchMode: boolean;
  explicitMultiSelect: boolean;
  itemCount: number;
  limit: number;
  allChecked: boolean;
  firstBatchAsset?: LibraryAsset;
  saveSearch?: AssetSearchQuery;
  onTravel: (direction: 'back' | 'forward') => void;
  onSearchAll: () => void;
  onReset: () => void;
  onOpenSaveSearch: (trigger: HTMLButtonElement) => void;
  onSaveCurrentSearch: (name: string) => void;
  onCancelSaveSearch: () => void;
  onChangeLayout: (layout: 'grid' | 'list') => void;
  onToggleSelectPage: () => void;
  onToggleBatchMode: () => void;
  onPreview: (asset: LibraryAsset) => void;
  onOpenMenu: (asset: LibraryAsset, trigger: HTMLButtonElement) => void;
};

export function AssetLibraryToolbar({
  canGoBack,
  canGoForward,
  busy,
  blocked,
  location,
  search,
  scopedSearch,
  filtered,
  sort,
  group,
  pickType,
  isPickMode,
  pickLimit,
  layout,
  batchMode,
  explicitMultiSelect,
  itemCount,
  limit,
  allChecked,
  firstBatchAsset,
  saveSearch,
  onTravel,
  onSearchAll,
  onReset,
  onOpenSaveSearch,
  onSaveCurrentSearch,
  onCancelSaveSearch,
  onChangeLayout,
  onToggleSelectPage,
  onToggleBatchMode,
  onPreview,
  onOpenMenu,
}: AssetLibraryToolbarProps) {
  return (
    <>
      <div className="asset-library__section-heading">
        <div className="asset-library__batch-controls" role="group" aria-label="资产浏览历史">
          <IconButton
            compact
            label="后退"
            disabled={!canGoBack || busy}
            icon={<CaretLeft size={16} />}
            onClick={() => onTravel('back')}
          />
          <IconButton
            compact
            label="前进"
            disabled={!canGoForward || busy}
            icon={<CaretRight size={16} />}
            onClick={() => onTravel('forward')}
          />
        </div>
        <h3 title={location}>{location}</h3>
        {search && scopedSearch && (
          <Button variant="secondary" small onClick={onSearchAll}>
            搜索全部资产
          </Button>
        )}
        {(filtered || sort !== 'newest' || group !== 'none') && (
          <Button variant="secondary" small onClick={onReset}>
            重置筛选
          </Button>
        )}
        {!pickType && (filtered || sort !== 'newest' || group !== 'none') && (
          <IconButton
            compact
            label="保存当前搜索"
            icon={<BookmarkSimple size={17} />}
            disabled={busy}
            onClick={(event) => onOpenSaveSearch(event.currentTarget)}
          />
        )}
        <div className="asset-library__batch-controls" role="group" aria-label="资产展现方式">
          <IconButton
            compact
            label="网格"
            pressed={layout === 'grid'}
            icon={<SquaresFour size={17} />}
            onClick={() => onChangeLayout('grid')}
          />
          <IconButton
            compact
            label="列表"
            pressed={layout === 'list'}
            icon={<List size={17} />}
            onClick={() => onChangeLayout('list')}
          />
        </div>
        {(!isPickMode || pickLimit > 1) && (
          <div className="asset-library__batch-controls">
            {batchMode && itemCount <= limit && (
              <Button variant="secondary" small disabled={blocked || !itemCount} onClick={onToggleSelectPage}>
                {allChecked ? '取消全选' : '全选本页'}
              </Button>
            )}
            <Button
              variant="secondary"
              small
              disabled={busy}
              onClick={onToggleBatchMode}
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
          disabled={blocked || !firstBatchAsset}
          onClick={() => {
            if (firstBatchAsset) onPreview(firstBatchAsset);
          }}
        />
        <IconButton
          compact
          label="更多操作"
          icon={<DotsThree size={20} weight="bold" />}
          disabled={blocked || !firstBatchAsset}
          onClick={(event) => {
            if (firstBatchAsset) onOpenMenu(firstBatchAsset, event.currentTarget);
          }}
        />
      </div>
      {saveSearch && (
        <AssetSaveSearchForm
          initialName={saveSearch.search.trim() || location}
          onSave={onSaveCurrentSearch}
          onCancel={onCancelSaveSearch}
        />
      )}
    </>
  );
}
