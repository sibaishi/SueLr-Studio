import { DownloadSimple, Eye, Info, PencilSimple, Plus, Star } from '@phosphor-icons/react';
import { toSafeHref } from '@/shared/runtime';
import { MenuItem } from '@/ui/MenuPrimitives';
import type { LibraryAsset } from '../../lib/api/assets';
import { AssetMenu, type MenuAnchor } from '../AssetLibraryBrowser';

type AssetLibraryContextMenuProps = {
  anchor: MenuAnchor;
  blocked: boolean;
  canSubmit: boolean;
  primaryLabel: string;
  batchCount: number;
  batchMode: boolean;
  isPickMode: boolean;
  dismiss: () => void;
  onPreview: (asset: LibraryAsset) => void;
  onSubmitBatch: () => void;
  onShowDetails: () => void;
  onBeginRename: (asset: LibraryAsset) => void;
  onToggleFavorite: (asset: LibraryAsset) => void;
  onDownloadSelection: () => void;
};

export function AssetLibraryContextMenu({
  anchor,
  blocked,
  canSubmit,
  primaryLabel,
  batchCount,
  batchMode,
  isPickMode,
  dismiss,
  onPreview,
  onSubmitBatch,
  onShowDetails,
  onBeginRename,
  onToggleFavorite,
  onDownloadSelection,
}: AssetLibraryContextMenuProps) {
  return (
    <AssetMenu anchor={anchor} dismiss={dismiss}>
      <MenuItem onClick={() => onPreview(anchor.asset)}>
        <Eye />
        快速查看
      </MenuItem>
      <MenuItem disabled={!canSubmit} onClick={onSubmitBatch}>
        <Plus />
        {primaryLabel}（{batchCount}）
      </MenuItem>
      <MenuItem onClick={onShowDetails}>
        <Info />
        {batchMode && !isPickMode ? '批量整理' : '显示详情'}
      </MenuItem>
      {!isPickMode && batchCount === 1 && (
        <MenuItem onClick={() => onBeginRename(anchor.asset)}>
          <PencilSimple />
          重命名
        </MenuItem>
      )}
      {!isPickMode && batchCount === 1 && (
        <MenuItem disabled={blocked} onClick={() => onToggleFavorite(anchor.asset)}>
          <Star />
          {anchor.asset.favorite ? '取消收藏' : '收藏'}
        </MenuItem>
      )}
      {!isPickMode &&
        (batchMode ? (
          <MenuItem disabled={blocked} onClick={onDownloadSelection}>
            <DownloadSimple />
            下载所选资产
          </MenuItem>
        ) : (
          toSafeHref(anchor.asset.url) && (
            <a className="ui-menu-item" download={anchor.asset.originalName} href={toSafeHref(anchor.asset.url)}>
              <DownloadSimple />
              下载原文件
            </a>
          )
        ))}
    </AssetMenu>
  );
}
