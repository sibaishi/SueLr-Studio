import {
  ArrowClockwise,
  ArrowDown,
  ArrowUp,
  Check,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Images,
  Sparkle,
  Square,
  Star,
  X,
} from '@phosphor-icons/react';
import { type ButtonHTMLAttributes, type DragEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { IconButton } from '@/ui/CanvasPrimitives';
import { GlassHost, GlassSurface } from '@/ui/GlassSurface';
import { MenuItem } from '@/ui/MenuPrimitives';
import type { LibraryAsset } from '../lib/api/assets';
import { AssetThumbnail } from './AssetLibraryPreview';
import { fileSize } from './assetLibraryFields';

type Location = { source: string; category: string; favorite: boolean };
export const assetDragType = 'application/x-suelr-asset-selection';

export function AssetSidebar({
  location,
  categories,
  onChange,
  onDropCategory,
  savedSearches,
}: {
  location: Location;
  categories: string[];
  onChange: (patch: Partial<Location>) => void;
  onDropCategory?: (name: string) => void;
  savedSearches?: ReactNode;
}) {
  const { source, category, favorite } = location;
  const all = { source: 'all', category: '', favorite: false };
  const [dropTarget, setDropTarget] = useState('');
  function accepts(event: DragEvent) {
    return onDropCategory && event.dataTransfer.types.includes(assetDragType);
  }
  return (
    <GlassHost as="nav" aria-label="资产位置" className="asset-library__sidebar modal-inset-panel">
      <div className="asset-library__sidebar-scroll">
        <h3>资料库</h3>
        <MenuItem aria-pressed={source === 'all' && !favorite && !category} onClick={() => onChange(all)}>
          <Images />
          全部资产
        </MenuItem>
        <MenuItem aria-pressed={favorite} onClick={() => onChange({ favorite: !favorite })}>
          <Star weight={favorite ? 'fill' : 'regular'} />
          仅收藏
        </MenuItem>
        <MenuItem
          aria-pressed={source === 'uploaded'}
          onClick={() => onChange({ source: source === 'uploaded' ? 'all' : 'uploaded' })}
        >
          <HardDrive />
          上传素材
        </MenuItem>
        <MenuItem
          aria-pressed={source === 'generated'}
          onClick={() => onChange({ source: source === 'generated' ? 'all' : 'generated' })}
        >
          <Sparkle />
          生成结果
        </MenuItem>
        {(categories.length > 0 || category) && (
          <>
            <h3>分类</h3>
            <MenuItem onClick={() => onChange({ category: '' })}>
              <FolderOpen />
              全部分类
            </MenuItem>
            {[...new Set([...categories, category].filter(Boolean))].map((name) => (
              <MenuItem
                key={name}
                title={name}
                aria-pressed={category === name}
                data-drop-target={dropTarget === name || undefined}
                onDragOver={(event) => {
                  if (!accepts(event)) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setDropTarget(name);
                }}
                onDragLeave={(event) => {
                  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                  setDropTarget('');
                }}
                onDrop={(event) => {
                  setDropTarget('');
                  if (!accepts(event)) return;
                  event.preventDefault();
                  event.stopPropagation();
                  onDropCategory?.(name);
                }}
                onClick={() => onChange({ category: category === name ? '' : name })}
              >
                <Folder />
                <span>{name}</span>
              </MenuItem>
            ))}
          </>
        )}
        {savedSearches}
      </div>
    </GlassHost>
  );
}

export function AssetCard({
  asset,
  order,
  batchMode,
  unsaved,
  onFavorite,
  rename,
  ...events
}: {
  asset: LibraryAsset;
  order: number;
  batchMode: boolean;
  unsaved: boolean;
  onFavorite: () => void;
  rename?: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const [retry, setRetry] = useState(0);
  const date = new Date(asset.modifiedAt);
  const dot = asset.name.lastIndexOf('.');
  const suffix = dot > 0 && asset.name.length - dot <= 8 ? asset.name.slice(dot) : '';
  return (
    <article
      className={`asset-library__card ${order ? 'is-selected' : ''}`}
      data-library-asset={asset.id}
      data-renaming={Boolean(rename) || undefined}
    >
      <button
        type="button"
        className="asset-library__select"
        aria-label={batchMode ? `选择 ${asset.name}` : `查看 ${asset.name}`}
        aria-pressed={order > 0}
        {...events}
      >
        {batchMode && (
          <span className="asset-library__batch-check" aria-hidden="true">
            {order || <Square size={16} />}
          </span>
        )}
        <AssetThumbnail key={retry} asset={asset} />
        <strong title={asset.name}>
          {unsaved && <span className="asset-library__unsaved">未保存 </span>}
          {asset.generation && (
            <span className="asset-library__recipe" title="含生成信息">
              <FileText size={13} />
            </span>
          )}
          <span>{asset.name.slice(0, asset.name.length - suffix.length)}</span>
          {suffix}
        </strong>
        <small className="asset-library__source">
          {asset.source === 'uploaded' ? '上传素材' : '生成结果'} · {asset.category || '未分类'}
        </small>
        <small className="asset-library__date" title={date.toLocaleString()}>
          {date.toLocaleDateString()}{' '}
          {date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
        </small>
        <small className="asset-library__size">{fileSize(asset.size)}</small>
      </button>
      {rename}
      {asset.type === 'image' && (
        <IconButton
          compact
          className="asset-library__retry"
          label={`重新加载 ${asset.name}`}
          icon={<ArrowClockwise size={15} />}
          onClick={() => setRetry(retry + 1)}
        />
      )}
      {!batchMode && (
        <IconButton
          compact
          className="asset-library__favorite"
          disabled={events.disabled}
          label={`${asset.favorite ? '取消收藏' : '收藏'} ${asset.name}`}
          pressed={asset.favorite}
          onClick={onFavorite}
          icon={<Star size={16} weight={asset.favorite ? 'fill' : 'regular'} />}
        />
      )}
    </article>
  );
}

export function AssetInlineRename({
  name,
  busy,
  onSave,
  onCancel,
}: {
  name: string;
  busy: boolean;
  onSave: (name: string) => void;
  onCancel: (restoreFocus: boolean) => void;
}) {
  const [value, setValue] = useState(name);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    const dot = field.value.lastIndexOf('.');
    field.setSelectionRange(0, dot > 0 && field.value.length - dot <= 8 ? dot : field.value.length);
  }, []);
  return (
    <form
      className="asset-library__rename"
      onBlur={(event) => {
        if (!busy && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
          onCancel(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && value.trim()) onSave(value.trim());
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        if (!busy) onCancel(true);
      }}
    >
      <input
        ref={input}
        aria-label="重命名资产"
        value={value}
        required
        maxLength={200}
        readOnly={busy}
        onChange={(event) => setValue(event.target.value)}
      />
      <IconButton compact type="submit" label="保存名称" icon={<Check size={14} />} disabled={busy || !value.trim()} />
    </form>
  );
}

export function AssetSelectionTray({
  assets,
  invalidIds,
  limit,
  busy,
  onPreview,
  onReorder,
  onRemove,
}: {
  assets: LibraryAsset[];
  invalidIds: Set<string>;
  limit: number;
  busy: boolean;
  onPreview: (asset: LibraryAsset) => void;
  onReorder: (id: string, direction: number) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <section className="asset-library__selection">
      <h4>
        已选素材 {assets.length} / {limit}
      </h4>
      <ol aria-label="已选素材">
        {assets.map((asset, index) => (
          <li key={asset.id}>
            <span aria-hidden="true">{index + 1}</span>
            <button
              className="asset-library__selection-name"
              type="button"
              title={asset.name}
              onClick={() => onPreview(asset)}
              disabled={busy || invalidIds.has(asset.id)}
            >
              {asset.name}
            </button>
            {invalidIds.has(asset.id) && <span className="asset-library__selection-invalid">不可用</span>}
            <IconButton
              compact
              label={`上移 ${asset.name}`}
              icon={<ArrowUp size={14} />}
              disabled={busy || index === 0}
              onClick={() => onReorder(asset.id, -1)}
            />
            <IconButton
              compact
              label={`下移 ${asset.name}`}
              icon={<ArrowDown size={14} />}
              disabled={busy || index === assets.length - 1}
              onClick={() => onReorder(asset.id, 1)}
            />
            <IconButton
              compact
              label={`移除 ${asset.name}`}
              icon={<X size={14} />}
              disabled={busy}
              onClick={() => onRemove(asset.id)}
            />
          </li>
        ))}
      </ol>
    </section>
  );
}

export type MenuAnchor = { trigger: HTMLButtonElement; x: number; y: number; asset: LibraryAsset };

export function AssetMenu({
  anchor,
  children,
  dismiss,
}: {
  anchor: MenuAnchor;
  children: ReactNode;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    const parent = menu?.offsetParent;
    if (!menu || !parent) return;
    const bounds = parent.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(anchor.x - bounds.left, bounds.width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(anchor.y - bounds.top, bounds.height - menu.offsetHeight - 8)) + parent.scrollTop}px`;
    menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    function close(event: Event) {
      if (event.target instanceof Node && menu?.contains(event.target)) return;
      dismiss();
    }
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('focusin', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('focusin', close, true);
      window.removeEventListener('resize', close);
    };
  }, [anchor, dismiss]);
  return (
    <GlassSurface
      ref={ref}
      role="group"
      aria-label="资产操作"
      className="asset-library__menu menu-surface"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          dismiss();
          anchor.trigger.focus({ preventScroll: true });
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a'));
          buttons[
            (buttons.indexOf(event.target as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) %
              buttons.length
          ]?.focus();
        }
      }}
      onClick={() => {
        dismiss();
        anchor.trigger.focus({ preventScroll: true });
      }}
    >
      {children}
    </GlassSurface>
  );
}
