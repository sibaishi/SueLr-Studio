import { ArrowClockwise, Images, Info, MagnifyingGlass, Sidebar, UploadSimple } from '@phosphor-icons/react';
import { IconButton } from '@/ui/CanvasPrimitives';
import { DialogCloseButton } from '@/ui/DialogPrimitives';
import { Button, Select } from '@/ui/FormPrimitives';
import { GlassHost } from '@/ui/GlassSurface';
import { SearchInput } from '@/ui/MenuPrimitives';
import type { LibraryAsset } from '../../lib/api/assets';
import { assetTypeLabels } from '../assetLibraryFields';
import type { AssetSearchQuery } from '../useAssetPage';

type AssetLibraryHeaderProps = {
  sidebar: boolean;
  onToggleSidebar: () => void;
  title: string;
  scopedSearch: boolean;
  search: string;
  type: string;
  pickType?: LibraryAsset['type'];
  sort: string;
  group: string;
  busy: boolean;
  loading: boolean;
  progress: string;
  details: boolean;
  onChangeQuery: (patch: Partial<AssetSearchQuery>) => void;
  onImportClick: () => void;
  onDockToCanvas?: () => void;
  onRefresh: () => void;
  onToggleDetails: () => void;
  onClose: () => void;
};

export function AssetLibraryHeader({
  sidebar,
  onToggleSidebar,
  title,
  scopedSearch,
  search,
  type,
  pickType,
  sort,
  group,
  busy,
  loading,
  progress,
  details,
  onChangeQuery,
  onImportClick,
  onDockToCanvas,
  onRefresh,
  onToggleDetails,
  onClose,
}: AssetLibraryHeaderProps) {
  return (
    <GlassHost as="header" className="asset-library__header modal-inset-panel">
      <div className="ui-dialog-header">
        <div className="ui-dialog-heading">
          <div className="ui-dialog-eyebrow">{pickType ? 'Pick Assets' : 'Asset Library'}</div>
          <h2 className="ui-dialog-title">{title}</h2>
          <p className="ui-dialog-description">
            {pickType
              ? '选择本机上传素材或历史生成结果添加到当前节点。'
              : '统一浏览、筛选、收藏并回填本机上传素材与生成结果。'}
          </p>
        </div>
        <div className="ui-dialog-actions">
          <Button small variant="secondary" disabled={busy} onClick={onImportClick}>
            <UploadSimple size={15} />
            {progress || '导入素材'}
          </Button>
          {onDockToCanvas && (
            <Button
              small
              variant="secondary"
              disabled={busy}
              onClick={onDockToCanvas}
              title="切换为侧边抽屉，直接拖拽素材到画布"
              data-testid="asset-library-dock-to-canvas"
            >
              <Images size={15} />
              停靠侧边
            </Button>
          )}
          <IconButton
            compact
            label="切换侧边栏"
            pressed={sidebar}
            icon={<Sidebar size={18} />}
            onClick={onToggleSidebar}
          />
          <IconButton
            compact
            label="刷新"
            disabled={loading || busy}
            onClick={onRefresh}
            icon={<ArrowClockwise size={17} />}
          />
          <IconButton
            compact
            label="切换资产详情"
            pressed={details}
            onClick={onToggleDetails}
            icon={<Info size={19} />}
          />
          <DialogCloseButton label="关闭资产库" onClick={onClose} />
        </div>
      </div>

      <div className="asset-library__filters">
        <SearchInput
          className="asset-library__search"
          icon={<MagnifyingGlass size={14} />}
          aria-label="搜索资产"
          placeholder={scopedSearch ? '搜索当前位置…' : '搜索全部资产…'}
          value={search}
          maxLength={200}
          onChange={(event) => onChangeQuery({ search: event.target.value })}
        />
        <Select
          aria-label="资产类型"
          value={pickType ?? type}
          disabled={Boolean(pickType)}
          onChange={(value) => onChangeQuery({ type: value })}
        >
          <option value="all">全部类型</option>
          {Object.entries(assetTypeLabels).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </Select>
        <Select aria-label="资产排序" value={sort} onChange={(value) => onChangeQuery({ sort: value })}>
          <option value="newest">最近更新</option>
          <option value="oldest">最早更新</option>
          <option value="name">名称顺序</option>
          <option value="size">文件从大到小</option>
        </Select>
        <Select aria-label="资产分组" value={group} onChange={(value) => onChangeQuery({ group: value })}>
          <option value="none">不分组</option>
          <option value="type">按类型分组</option>
          <option value="source">按来源分组</option>
          <option value="category">按分类分组</option>
          <option value="date">按日期分组</option>
        </Select>
      </div>
    </GlassHost>
  );
}
