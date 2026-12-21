import { FolderOpen, X } from '@phosphor-icons/react';
import type { RefObject } from 'react';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { IconButton } from '@/ui/CanvasPrimitives';
import { Button } from '@/ui/FormPrimitives';
import { GlassHost } from '@/ui/GlassSurface';
import type { AssetBatchChange, LibraryAsset } from '../../lib/api/assets';
import { AssetBatchDetails, AssetDetails, AssetPreview } from '../AssetLibraryDetails';
import { type AssetDraft, canBackfill } from '../assetLibraryFields';
import type { GenerationActions } from '../ResultGenerationDetails';

type AssetLibraryDetailsPaneProps = {
  active?: LibraryAsset;
  selected?: LibraryAsset;
  batchMode: boolean;
  isPickMode: boolean;
  keepSelection: boolean;
  pickLimit: number;
  limit: number;
  destination: string;
  batchIds: string[];
  batchAssets: LibraryAsset[];
  busy: boolean;
  blocked: boolean;
  categories: string[];
  drafts: Record<string, AssetDraft>;
  previewTrigger: RefObject<HTMLButtonElement | null>;
  generationActions?: GenerationActions;
  selectedIoId?: string;
  hasBatchBackfill: boolean;
  onClearSelection: () => void;
  onApplyBatch: (change: AssetBatchChange) => void;
  onDownloadSelection: () => void;
  onBatchBackfill: () => void;
  onBatchBackfillSelected?: () => void;
  onPickSubmit: (assets: LibraryAsset[]) => void;
  onOpenPreview: () => void;
  onPreviewReference: (src: string) => void;
  onSetDraft: (assetId: string, draft?: AssetDraft) => void;
  onBackfill: (asset: LibraryAsset, targetId?: string) => void;
  onDelete: (asset: LibraryAsset) => void;
  onSaveDetails: (asset: LibraryAsset, name: string, category: string, tags: string[]) => Promise<void>;
};

export function AssetLibraryDetailsPane({
  active,
  selected,
  batchMode,
  isPickMode,
  keepSelection,
  pickLimit,
  limit,
  destination,
  batchIds,
  batchAssets,
  busy,
  blocked,
  categories,
  drafts,
  previewTrigger,
  generationActions,
  selectedIoId,
  hasBatchBackfill,
  onClearSelection,
  onApplyBatch,
  onDownloadSelection,
  onBatchBackfill,
  onBatchBackfillSelected,
  onPickSubmit,
  onOpenPreview,
  onPreviewReference,
  onSetDraft,
  onBackfill,
  onDelete,
  onSaveDetails,
}: AssetLibraryDetailsPaneProps) {
  return (
    <GlassHost as="aside" className="asset-library__details modal-inset-panel">
      <div className="asset-library__details-heading">
        <h3 title={active?.name}>{active?.name || (batchMode && !isPickMode ? '批量操作' : '素材详情')}</h3>
        {(active || batchIds.length > 0) && (
          <IconButton compact disabled={busy} label="清除选择" icon={<X size={16} />} onClick={onClearSelection} />
        )}
      </div>
      {batchMode && !isPickMode && (
        <AssetBatchDetails
          selection={batchIds.join(',')}
          count={batchIds.length}
          disabled={blocked}
          onApply={onApplyBatch}
          onDownload={onDownloadSelection}
          onBackfill={hasBatchBackfill ? onBatchBackfill : undefined}
          onBackfillSelected={onBatchBackfillSelected}
          supported={batchAssets.every(canBackfill)}
        />
      )}
      {isPickMode && active && (
        <>
          <div className="asset-library__details-content" key={active.id}>
            <AssetPreview asset={active} previewTrigger={previewTrigger} onOpenPreview={onOpenPreview} busy={busy} />
          </div>
          {!keepSelection && (
            <div className="asset-library__detail-actions">
              <Button small disabled={blocked} onClick={() => onPickSubmit(batchMode ? batchAssets : [active])}>
                {destination}（{batchIds.length}）
              </Button>
            </div>
          )}
        </>
      )}
      {selected && !isPickMode && (
        <AssetDetails
          key={selected.id}
          asset={selected}
          draft={drafts[selected.id]}
          onDraft={(draft) => onSetDraft(selected.id, draft)}
          generationActions={generationActions}
          onPreviewReference={onPreviewReference}
          previewTrigger={previewTrigger}
          onOpenPreview={onOpenPreview}
          busy={blocked}
          categories={categories}
          onBackfill={() => onBackfill(selected)}
          onBackfillSelected={selectedIoId ? () => onBackfill(selected, selectedIoId) : undefined}
          onDelete={() => onDelete(selected)}
          onSave={(name, nextCategory, tags) => onSaveDetails(selected, name, nextCategory, tags)}
        />
      )}
      {!active && (!batchMode || isPickMode) && (
        <div className="asset-library__details-empty">
          <FolderOpen size={32} />
          <strong>选择素材</strong>
          <p>
            {batchMode
              ? `按添加顺序选择，最多 ${pickLimit} 项。按住 Shift 可连选。`
              : isPickMode
                ? `空格快速查看，双击添加文件。本次最多选择 ${limit} 项。`
                : `空格快速查看，方向键切换。按住 ${formatPrimaryShortcut()} 多选，Shift 连选。`}
          </p>
        </div>
      )}
    </GlassHost>
  );
}
