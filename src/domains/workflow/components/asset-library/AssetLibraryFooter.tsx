import { Button, RangeInput } from '@/ui/FormPrimitives';

type AssetLibraryFooterProps = {
  notice: string;
  keepSelection: boolean;
  batchCount: number;
  pageSelectedCount: number;
  limit: number;
  total: number;
  libraryTotal: number;
  filtered: boolean;
  layout: 'grid' | 'list';
  thumbnailSize: number;
  page: number;
  pageSize: number;
  loading: boolean;
  details: boolean;
  canSubmit: boolean;
  primaryLabel: string;
  onThumbnailSizeChange: (size: number) => void;
  onPageChange: (page: number) => void;
  onSubmit: () => void;
};

export function AssetLibraryFooter({
  notice,
  keepSelection,
  batchCount,
  pageSelectedCount,
  limit,
  total,
  libraryTotal,
  filtered,
  layout,
  thumbnailSize,
  page,
  pageSize,
  loading,
  details,
  canSubmit,
  primaryLabel,
  onThumbnailSizeChange,
  onPageChange,
  onSubmit,
}: AssetLibraryFooterProps) {
  return (
    <footer className="asset-library__pagination">
      {notice ? (
        <span role="status" className="asset-library__notice">
          {notice}
        </span>
      ) : (
        <span title={keepSelection ? '筛选或翻页会保留已选素材' : '筛选或翻页会清空本页选择'}>
          {batchCount
            ? keepSelection
              ? `本页已选 ${pageSelectedCount} 项`
              : `本页已选 ${batchCount} / ${limit} 项`
            : `${total} 项${filtered ? ` · 全库 ${libraryTotal}` : ''}`}
        </span>
      )}
      {layout === 'grid' && (
        <RangeInput
          aria-label="缩略图大小"
          min={100}
          max={224}
          step={4}
          value={thumbnailSize}
          onChange={onThumbnailSizeChange}
        />
      )}
      {total > pageSize && (
        <>
          <Button
            small
            variant="secondary"
            title={!keepSelection && batchCount ? '翻页将清空本页选择' : undefined}
            disabled={loading || page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            上一页
          </Button>
          <span>
            {page} / {Math.max(1, Math.ceil(total / pageSize))}
          </span>
          <Button
            small
            variant="secondary"
            title={!keepSelection && batchCount ? '翻页将清空本页选择' : undefined}
            disabled={loading || page * pageSize >= total}
            onClick={() => onPageChange(page + 1)}
          >
            下一页
          </Button>
        </>
      )}
      {(!details || keepSelection) && batchCount > 0 && (
        <Button small disabled={!canSubmit} onClick={onSubmit}>
          {primaryLabel}（{batchCount}）
        </Button>
      )}
    </footer>
  );
}
