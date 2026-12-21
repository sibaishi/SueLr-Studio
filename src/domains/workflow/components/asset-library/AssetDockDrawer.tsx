import {
  ArrowClockwise,
  ArrowsOutSimple,
  DotsSixVertical,
  File,
  FileText,
  FilmSlate,
  MagnifyingGlass,
  Plus,
  SpeakerHigh,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import type { DragEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAssets, type LibraryAsset } from '@/domains/workflow/lib/api/assets';
import { uploadFile } from '@/domains/workflow/lib/api/files';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { IconButton } from '@/ui/CanvasPrimitives';
import { PanelHeader, PanelSurface, PanelTabs } from '@/ui/PanelPrimitives';
import { VideoThumbnail } from '@/ui/VideoThumbnail';
import { RightDrawerHeader, type WorkspaceDrawerMode } from '../RightDrawerHeader';
import { ASSET_DRAG_MIME, type DraggedLibraryAsset } from './assetDrag';
import './AssetDockDrawer.css';

const FILTER_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '音频' },
  { value: 'text', label: '文本' },
] as const;

type DockFilterType = (typeof FILTER_OPTIONS)[number]['value'];

const DOCK_IMPORT_ACCEPT = 'image/*,video/*,audio/*,text/*,.txt,.md,.markdown,.json,.csv';
const ASSETS_UPDATED_EVENT = 'workflow:assets-updated';

export function AssetDockDrawer({
  motionState = 'entering',
  onClose,
  onOpenFullLibrary,
  onQuickInsert,
  onSwitchDrawerMode,
}: {
  motionState?: 'entering' | 'leaving';
  onClose: () => void;
  onOpenFullLibrary: () => void;
  onQuickInsert: (asset: LibraryAsset) => void;
  onSwitchDrawerMode?: (mode: WorkspaceDrawerMode) => void;
}) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<DockFilterType>('all');
  const [assets, setAssets] = useState<LibraryAsset[]>([]);
  const [textSnippets, setTextSnippets] = useState<Record<string, string>>({});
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
    const textAssets = assets.filter(
      (asset) => (asset.type === 'text' || asset.type === 'data') && textSnippets[asset.id] === undefined,
    );
    if (textAssets.length === 0) return;
    let cancelled = false;
    void Promise.all(
      textAssets.slice(0, 16).map(async (asset) => {
        try {
          const response = await fetch(asset.url);
          if (!response.ok) return [asset.id, ''] as const;
          const raw = await response.text();
          return [asset.id, raw.replace(/\s+/g, ' ').trim().slice(0, 120)] as const;
        } catch {
          return [asset.id, ''] as const;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      setTextSnippets((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    });
    return () => {
      cancelled = true;
    };
  }, [assets, textSnippets]);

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

  const handleDrawerDragOver = (event: DragEvent<HTMLElement>) => {
    if (!isExternalFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = uploading ? 'none' : 'copy';
    setDraggingFiles(!uploading);
  };

  const handleDrawerDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
      setDraggingFiles(false);
    }
  };

  const handleDrawerDrop = (event: DragEvent<HTMLElement>) => {
    if (!isExternalFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDraggingFiles(false);
    void handleImportFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <PanelSurface
      glass
      className={`workflow-panel workflow-results asset-dock-drawer workflow-results--${motionState}${draggingFiles ? ' asset-dock-drawer--dragging' : ''}`}
      aria-label="将资产抽屉固定在侧边"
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

      {onSwitchDrawerMode ? (
        <RightDrawerHeader
          mode="assets"
          onSwitchMode={onSwitchDrawerMode}
          onOpenFullLibrary={onOpenFullLibrary}
          onClose={onClose}
          extraActions={
            <>
              <IconButton
                compact
                label={uploading ? '导入中' : '导入文件'}
                icon={<UploadSimple size={16} />}
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                testId="asset-dock-import"
              />
              <IconButton
                compact
                label="刷新素材"
                icon={<ArrowClockwise size={16} className={loading ? 'asset-dock-drawer__spin' : undefined} />}
                disabled={loading || uploading}
                onClick={triggerRefresh}
                testId="asset-dock-refresh"
              />
            </>
          }
        />
      ) : (
        <PanelHeader
          eyebrow="素材仓库"
          title="资产抽屉"
          description="拖到空白处新建 IO，拖到 IO 追加，拖到 AI 自动连线"
          actions={
            <>
              <IconButton
                compact
                label={uploading ? '导入中' : '导入文件'}
                icon={<UploadSimple size={18} />}
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                testId="asset-dock-import"
              />
              <IconButton
                compact
                label="刷新素材"
                icon={<ArrowClockwise size={18} className={loading ? 'asset-dock-drawer__spin' : undefined} />}
                disabled={loading || uploading}
                onClick={triggerRefresh}
                testId="asset-dock-refresh"
              />
              <IconButton
                compact
                label="打开资产库"
                icon={<ArrowsOutSimple size={18} />}
                onClick={onOpenFullLibrary}
                testId="asset-dock-open-full"
              />
              <IconButton compact label="收起资产抽屉" icon={<X size={18} />} onClick={onClose} />
            </>
          }
        />
      )}

      <div className="asset-dock-drawer__controls">
        <div className="asset-dock-drawer__search">
          <MagnifyingGlass size={14} className="asset-dock-drawer__search-icon" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索素材…"
            aria-label="搜索抽屉中的素材"
          />
        </div>
      </div>

      <PanelTabs
        label="筛选素材类型"
        value={typeFilter}
        onChange={setTypeFilter}
        options={FILTER_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
      />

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

      <div className="workflow-panel__body asset-dock-drawer__body">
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
              const isTextAsset = asset.type === 'text' || asset.type === 'data';
              const snippet = textSnippets[asset.id];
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
                    ) : isTextAsset ? (
                      <div className="asset-dock-drawer__text-preview">
                        <div className="asset-dock-drawer__text-badge">
                          <FileText size={13} aria-hidden="true" />
                          <span>{asset.type === 'data' ? '数据' : '文本'}</span>
                        </div>
                        <p className="asset-dock-drawer__text-excerpt">{snippet || asset.name}</p>
                      </div>
                    ) : asset.type === 'video' ? (
                      <VideoThumbnail
                        src={asset.url}
                        fallback={
                          <div className="asset-dock-drawer__placeholder">
                            <FilmSlate size={20} />
                            <span>视频</span>
                          </div>
                        }
                      />
                    ) : asset.type === 'audio' ? (
                      <div className="asset-dock-drawer__placeholder">
                        <SpeakerHigh size={20} />
                        <span>音频</span>
                      </div>
                    ) : (
                      <div className="asset-dock-drawer__placeholder">
                        <File size={20} />
                        <span>文件</span>
                      </div>
                    )}
                    <span className="asset-dock-drawer__drag-hint" aria-hidden="true">
                      <DotsSixVertical size={12} weight="bold" />
                    </span>
                    <button
                      type="button"
                      className="asset-dock-drawer__quick-add"
                      aria-label={`添加 ${asset.name} 到画布`}
                      title="直接添加到画布"
                      onClick={(event) => {
                        event.stopPropagation();
                        onQuickInsert(asset);
                      }}
                    >
                      <Plus size={12} weight="bold" />
                    </button>
                  </div>
                  <div className="asset-dock-drawer__name" title={asset.name}>
                    {asset.name}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="workflow-panel__footer asset-dock-drawer__footer">
        拖到空白处新建 IO · 拖到 IO 追加 · 拖到 AI 自动连线
      </div>
    </PanelSurface>
  );
}
