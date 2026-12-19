import {
  ArrowClockwise,
  ArrowsOutSimple,
  DotsSixVertical,
  File,
  FilmSlate,
  Images,
  MagnifyingGlass,
  Plus,
  SpeakerHigh,
  UploadSimple,
} from '@phosphor-icons/react';
import type { DragEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAssets, type LibraryAsset } from '@/domains/workflow/lib/api/assets';
import { uploadFile } from '@/domains/workflow/lib/api/files';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { DialogCloseButton } from '@/ui/DialogPrimitives';
import { GlassSurface } from '@/ui/GlassSurface';
import { ASSET_DRAG_MIME, type DraggedLibraryAsset } from './assetDrag';
import './AssetDockDrawer.css';

const FILTER_OPTIONS = [
  { id: 'all', label: '全部' },
  { id: 'image', label: '图片' },
  { id: 'video', label: '视频' },
  { id: 'audio', label: '音频' },
] as const;

const DOCK_IMPORT_ACCEPT = 'image/*,video/*,audio/*,.txt,.md,.json';
const ASSETS_UPDATED_EVENT = 'workflow:assets-updated';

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
  const [refreshToken, setRefreshToken] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isExecuting = useWorkflowStore((state) => state.isExecuting);
  const lastExecutionTime = useWorkflowStore((state) => state.lastExecutionTime);
  const wasExecutingRef = useRef(isExecuting);
  const prevExecutionTimeRef = useRef(lastExecutionTime);

  const triggerRefresh = useCallback(() => {
    setRefreshToken((token) => token + 1);
  }, []);

  const loadAssets = useCallback(async (q: string, type: string, signal?: AbortSignal) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: '1',
        sort: 'newest',
        type,
      });
      if (q.trim()) params.set('search', q.trim());
      const response = await fetchAssets(params, signal);
      if (signal?.aborted) return;
      if (response.success && response.data) {
        setAssets(response.data.items);
      }
    } catch {
      // Ignore abort or transient fetch errors inside quick dock
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const delay = search ? 140 : 0;
    const timer = window.setTimeout(() => {
      void loadAssets(search, typeFilter, controller.signal);
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadAssets, search, typeFilter, refreshToken]);

  useEffect(() => {
    const finishedExecuting = wasExecutingRef.current && !isExecuting;
    const executionTimeChanged = lastExecutionTime !== prevExecutionTimeRef.current && lastExecutionTime !== null;
    wasExecutingRef.current = isExecuting;
    prevExecutionTimeRef.current = lastExecutionTime;
    if (finishedExecuting || executionTimeChanged) {
      triggerRefresh();
    }
  }, [isExecuting, lastExecutionTime, triggerRefresh]);

  useEffect(() => {
    const handleAssetsUpdated = () => triggerRefresh();
    window.addEventListener(ASSETS_UPDATED_EVENT, handleAssetsUpdated);
    return () => window.removeEventListener(ASSETS_UPDATED_EVENT, handleAssetsUpdated);
  }, [triggerRefresh]);

  const handleImportFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || uploading) return;
      setUploading(true);
      setUploadError('');
      let importedCount = 0;
      const failedNames: string[] = [];
      try {
        for (let index = 0; index < files.length; index += 1) {
          const file = files[index];
          setUploadStatus(files.length > 1 ? `导入中 (${index + 1}/${files.length})…` : '导入中…');
          const result = await uploadFile(file);
          if (result.success) {
            importedCount += 1;
          } else {
            failedNames.push(file.name || '未命名文件');
          }
        }
        if (failedNames.length > 0) {
          setUploadError(
            `部分文件导入失败：${failedNames.slice(0, 2).join('、')}${failedNames.length > 2 ? ' 等' : ''}`,
          );
        }
        if (importedCount > 0) {
          triggerRefresh();
          window.dispatchEvent(new Event(ASSETS_UPDATED_EVENT));
        }
      } finally {
        setUploading(false);
        setUploadStatus('');
      }
    },
    [triggerRefresh, uploading],
  );

  const isExternalFileDrag = (event: DragEvent) =>
    event.dataTransfer.types.includes('Files') && !event.dataTransfer.types.includes(ASSET_DRAG_MIME);

  const handleDrawerDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = uploading ? 'none' : 'copy';
    setDraggingFiles(!uploading);
  };

  const handleDrawerDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
      setDraggingFiles(false);
    }
  };

  const handleDrawerDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDraggingFiles(false);
    void handleImportFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <GlassSurface
      className={`asset-dock-drawer${draggingFiles ? ' asset-dock-drawer--dragging' : ''}`}
      role="region"
      aria-label="停靠资产抽屉"
      data-testid="asset-dock-drawer"
      onDragOver={handleDrawerDragOver}
      onDragLeave={handleDrawerDragLeave}
      onDrop={handleDrawerDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={DOCK_IMPORT_ACCEPT}
        hidden
        data-testid="asset-dock-import-input"
        onChange={(event) => {
          void handleImportFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />

      {draggingFiles && (
        <div className="asset-dock-drawer__drop-overlay" aria-hidden="true">
          <UploadSimple size={26} weight="duotone" />
          <span>松开以导入到资产库</span>
        </div>
      )}

      <div className="asset-dock-drawer__header">
        <div className="asset-dock-drawer__title">
          <Images size={15} />
          <span>资产抽屉</span>
        </div>
        <div className="asset-dock-drawer__actions">
          <button
            type="button"
            className="asset-dock-drawer__action-btn asset-dock-drawer__action-btn--primary"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            title="导入本地文件到资产库"
            data-testid="asset-dock-import"
          >
            <UploadSimple size={13} />
            {uploading ? '导入中' : '导入'}
          </button>
          <button
            type="button"
            className="asset-dock-drawer__icon-btn"
            onClick={triggerRefresh}
            disabled={loading || uploading}
            aria-label="刷新素材"
            title="刷新素材"
            data-testid="asset-dock-refresh"
          >
            <ArrowClockwise size={14} className={loading ? 'asset-dock-drawer__spin' : undefined} />
          </button>
          <button
            type="button"
            className="asset-dock-drawer__expand"
            onClick={onOpenFullLibrary}
            title="打开完整资产库"
            data-testid="asset-dock-open-full"
          >
            <ArrowsOutSimple size={13} />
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

      {(uploadStatus || uploadError) && (
        <div
          className={`asset-dock-drawer__status${uploadError ? ' asset-dock-drawer__status--error' : ''}`}
          role={uploadError ? 'alert' : 'status'}
        >
          <span>{uploadError || uploadStatus}</span>
          {uploadError && (
            <button
              type="button"
              className="asset-dock-drawer__status-dismiss"
              onClick={() => setUploadError('')}
              aria-label="关闭提示"
            >
              ×
            </button>
          )}
        </div>
      )}

      <div className="asset-dock-drawer__grid">
        {loading && assets.length === 0 ? (
          <div className="asset-dock-drawer__empty">正在加载素材…</div>
        ) : assets.length === 0 ? (
          <div className="asset-dock-drawer__empty">
            暂无匹配素材，点击上方“导入”或直接拖入本地文件，也可运行工作流生成。
          </div>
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
                title={`${asset.name}（拖到空白处新建 IO，拖到 IO 追加，拖到 AI 自动连线）`}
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
                    <FilmSlate size={24} weight="duotone" />
                  ) : asset.type === 'audio' ? (
                    <SpeakerHigh size={24} weight="duotone" />
                  ) : (
                    <File size={24} weight="duotone" />
                  )}
                  <span className="asset-dock-drawer__drag-badge" aria-hidden="true">
                    <DotsSixVertical size={12} weight="bold" />
                  </span>
                  <button
                    type="button"
                    className="asset-dock-drawer__insert"
                    onClick={(event) => {
                      event.stopPropagation();
                      onQuickInsert(asset);
                    }}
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

      <div className="asset-dock-drawer__hint">拖到空白处新建 IO · 拖到 IO 追加 · 拖到 AI 自动连线</div>
    </GlassSurface>
  );
}
