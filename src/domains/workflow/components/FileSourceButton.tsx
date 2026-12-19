import { FolderOpen, HardDrive } from '@phosphor-icons/react';
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GlassSurface } from '@/ui/GlassSurface';
import { MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import type { LibraryAsset } from '../lib/api/assets';

const AssetLibraryModal = lazy(() => import('./AssetLibraryModal'));

export default function FileSourceButton({
  children,
  label = '添加文件',
  className,
  disabled,
  onLocal,
  onAssets,
  assetLimit = 1,
  assetType,
  assetAction = '追加到当前 IO',
}: {
  children: ReactNode;
  label?: string;
  className?: string;
  disabled?: boolean;
  onLocal: () => void;
  onAssets: (assets: LibraryAsset[]) => Promise<void>;
  assetLimit?: number;
  assetAction?: string;
  assetType?: LibraryAsset['type'];
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; above: boolean; theme?: string }>();
  const [library, setLibrary] = useState(false);

  useEffect(() => {
    if (!position) return;
    menu.current?.querySelector('button')?.focus();
    const close = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menu.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      ) {
        setPosition(undefined);
      }
    };
    const resize = () => setPosition(undefined);
    document.addEventListener('pointerdown', close);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', close);
      window.removeEventListener('resize', resize);
    };
  }, [position]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={className}
        disabled={disabled}
        aria-label={label}
        title={label}
        aria-expanded={Boolean(position)}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          if (position) return setPosition(undefined);
          const rect = event.currentTarget.getBoundingClientRect();
          const above = rect.bottom + 160 > window.innerHeight;
          setPosition({
            left: Math.max(8, Math.min(rect.left, window.innerWidth - 188)),
            top: above ? rect.top - 8 : rect.bottom + 8,
            above,
            theme: event.currentTarget.closest('[data-theme]')?.getAttribute('data-theme') ?? undefined,
          });
        }}
      >
        {children}
      </button>
      {position &&
        createPortal(
          <GlassSurface
            ref={menu}
            role="group"
            aria-label="文件来源"
            data-theme={position.theme}
            className="workflow-file-source menu-surface"
            style={{
              left: position.left,
              top: position.top,
              transform: position.above ? 'translateY(-100%)' : undefined,
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') {
                setPosition(undefined);
                trigger.current?.focus();
              }
            }}
          >
            <MenuGroup label="添加来源">
              <MenuItem
                onClick={() => {
                  setPosition(undefined);
                  setLibrary(true);
                }}
              >
                <FolderOpen size={16} /> 从资产库添加文件
              </MenuItem>
              <MenuItem
                onClick={() => {
                  setPosition(undefined);
                  trigger.current?.focus();
                  onLocal();
                }}
              >
                <HardDrive size={16} /> 从本地添加文件
              </MenuItem>
            </MenuGroup>
          </GlassSurface>,
          document.body,
        )}
      {library &&
        createPortal(
          // biome-ignore lint/a11y/noStaticElementInteractions: Portal boundary only stops event propagation; interactive content lives inside the modal.
          <div
            className="workflow-file-picker-boundary"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <Suspense fallback={null}>
              <AssetLibraryModal
                position={{ x: 0, y: 0 }}
                pickType={assetType}
                pickAction={assetAction}
                onPick={onAssets}
                pickLimit={assetLimit}
                onClose={() => {
                  setLibrary(false);
                  requestAnimationFrame(() => trigger.current?.focus());
                }}
              />
            </Suspense>
          </div>,
          document.body,
        )}
    </>
  );
}
