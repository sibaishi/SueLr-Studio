import { ArrowsOutSimple, File, FilmSlate, Images, MagnifyingGlass, Plus, SpeakerHigh } from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { fetchAssets, type LibraryAsset } from '@/domains/workflow/lib/api/assets';
import { DialogCloseButton } from '@/ui/DialogPrimitives';
import { GlassSurface } from '@/ui/GlassSurface';
import './AssetDockDrawer.css';

export const ASSET_DRAG_MIME = 'application/x-suelr-asset';

export interface DraggedLibraryAsset {
  id: string;
  name: string;
  type: LibraryAsset['type'];
  url: string;
  thumbnailUrl: string;
}

const FILTER_OPTIONS = [
  { id: 'all', label: '全部' },
  { id: 'image', label: '图片' },
  { id: 'video', label: '视频' },
  { id: 'audio', label: '音频' },
] as const;

export function AssetDockDrawer({
  onClose,
  onOpenFullLibrary,
  onQuickInsert,
}: {
  onClose: () => void;
  onOpenFullLibrary: () => void;
  onQuickInsert: (asset: LibraryAsset) => void;
}) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<(typeof FILTER_OPTIONS)[number]['id']>('all');
  const [assets, setAssets] = useState<LibraryAsset[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAssets = useCallback(async (q: string, type: string, signal?: AbortSignal) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: '1', pageSize: '48', sort: 'modifiedAt_desc' });
      if (q.trim()) params.set('q', q.trim());
      if (type !== 'all') params.set('type', type);
      const response = await fetchAssets(params, signal);
      if (response.success && response.data) {
        setAssets(response.data.items);
      }
    } catch {
      // Ignore abort or transient fetch errors inside quick dock
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadAssets(search, typeFilter, controller.signal);
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadAssets, search, typeFilter]);

  return (
    <GlassSurface className="asset-dock-drawer" role="region" aria-label="停靠资产抽屉" data-testid="asset-dock-drawer">
      <div className="asset-dock-drawer__header">
        <div className="asset-dock-drawer__title">
          <Images size={15} />
          <span>资产抽屉</span>
        </div>
        <div className="asset-dock-drawer__actions">
          <button
            type="button"
            className="asset-dock-drawer__expand"
            onClick={onOpenFullLibrary}
            title="打开完整资产库"
          >
            <ArrowsOutSimple size={14} />
            完整库
          </button>
          <DialogCloseButton label="收起资产抽屉" onClick={onClose} />
        </div>
      </div>

      <div className="asset-dock-drawer__search">
        <MagnifyingGlass size={14} className="asset-dock-drawer__search-icon" aria-hidden="true" />
        <input
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索素材…"
          aria-label="搜索资产抽屉"
        />
      </div>

      <div className="asset-dock-drawer__filters" role="group" aria-label="资产类型筛选">
        {FILTER_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            className={`asset-dock-drawer__filter${typeFilter === option.id ? ' asset-dock-drawer__filter--active' : ''}`}
            onClick={() => setTypeFilter(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="asset-dock-drawer__grid">
        {loading && assets.length === 0 ? (
          <div className="asset-dock-drawer__empty">正在加载素材…</div>
        ) : assets.length === 0 ? (
          <div className="asset-dock-drawer__empty">暂无匹配素材，可在完整资产库导入或运行工作流生成。</div>
        ) : (
          assets.map((asset) => {
            const dragPayload: DraggedLibraryAsset = {
              id: asset.id,
              name: asset.name,
              type: asset.type,
              url: asset.url,
              thumbnailUrl: asset.thumbnailUrl,
            };
            return (
              <div
                key={asset.id}
                role="group"
                aria-label={asset.name}
                className="asset-dock-drawer__item"
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'copy';
                  event.dataTransfer.setData(ASSET_DRAG_MIME, JSON.stringify(dragPayload));
                }}
                title={`${asset.name}（拖到画布新建或追加到 IO 节点）`}
              >
                <div className="asset-dock-drawer__thumb">
                  {asset.type === 'image' ? (
                    <img
                      src={asset.thumbnailUrl || asset.url}
                      alt={asset.name}
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                    />
                  ) : asset.type === 'video' ? (
                    <FilmSlate size={22} />
                  ) : asset.type === 'audio' ? (
                    <SpeakerHigh size={22} />
                  ) : (
                    <File size={22} />
                  )}
                  <button
                    type="button"
                    className="asset-dock-drawer__insert"
                    onClick={() => onQuickInsert(asset)}
                    aria-label={`将 ${asset.name} 添加到画布`}
                    title="直接添加到画布"
                  >
                    <Plus size={12} weight="bold" />
                  </button>
                </div>
                <div className="asset-dock-drawer__name">{asset.name}</div>
              </div>
            );
          })
        )}
      </div>

      <div className="asset-dock-drawer__hint">拖到画布空白处新建 IO，或拖到已有 IO 节点追加</div>
    </GlassSurface>
  );
}
