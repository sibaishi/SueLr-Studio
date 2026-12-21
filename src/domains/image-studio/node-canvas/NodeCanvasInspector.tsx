import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowDown,
  ArrowLineDown,
  ArrowUp,
  DotsThree,
  Eye,
  EyeSlash,
  FlipHorizontal,
  FlipVertical,
  LockSimple,
  LockSimpleOpen,
  Plus,
  Stack,
  Trash,
  UploadSimple,
} from '@phosphor-icons/react';
import { type FocusEvent as ReactFocusEvent, type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react';
import FileSourceButton from '@/domains/workflow/components/FileSourceButton';
import { readLibraryFile } from '@/domains/workflow/lib/addIoFiles';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { IconButton } from '@/ui/CanvasPrimitives';
import { Select } from '@/ui/FormPrimitives';
import { GlassHost } from '@/ui/GlassSurface';
import { MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import type { Marquee } from '../nodeCanvasSelection';
import { type CanvasRect, findInkBounds } from '../nodeCanvasTransform';
import { CommitNumber } from './CommitNumber';
import { createPixels } from './canvasDocument';
import { CanvasSizeControls, PixelSizeControls } from './SizeControls';
import {
  BLEND_MODES,
  type CanvasDimensions,
  type CanvasLayer,
  type CanvasSnapshot,
  MAX_IMAGE_SIDE,
  MAX_SKETCH_SIDE,
  type SizeMode,
} from './types';

function LayerThumbnail({ pixels }: { pixels: HTMLCanvasElement }) {
  const ref = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const image = ref.current;
    if (!image) return;
    const thumbnail = createPixels(56, 56);
    const scale = Math.min(56 / pixels.width, 56 / pixels.height);
    const width = pixels.width * scale;
    const height = pixels.height * scale;
    thumbnail.getContext('2d')?.drawImage(pixels, (56 - width) / 2, (56 - height) / 2, width, height);
    image.src = thumbnail.toDataURL();
  }, [pixels]);
  return <img ref={ref} className="canvas-layer-thumbnail" alt="" draggable={false} />;
}

function LayerName({
  name,
  disabled,
  onActivate,
  onCommit,
}: {
  name: string;
  disabled: boolean;
  onActivate: () => void;
  onCommit: (name: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const editing = draft !== null;
  useLayoutEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);
  if (draft === null)
    return (
      <button
        type="button"
        className="canvas-layer-name"
        disabled={disabled}
        title={`${name} · 双击重命名`}
        onClick={onActivate}
        onDoubleClick={() => setDraft(name)}
        onKeyDown={(event) => {
          if (event.key === 'F2') {
            event.preventDefault();
            onActivate();
            setDraft(name);
          }
        }}
      >
        {name}
      </button>
    );
  return (
    <input
      ref={inputRef}
      className="canvas-layer-name"
      aria-label="图层名称"
      maxLength={100}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const next = draft.trim();
        if (!cancelled.current && next && next !== name) onCommit(next);
        cancelled.current = false;
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        cancelled.current = event.key === 'Escape';
        event.currentTarget.blur();
      }}
    />
  );
}

interface NodeCanvasInspectorProps {
  snapshot: CanvasSnapshot;
  activeLayer: CanvasLayer;
  imageDimensions: CanvasDimensions;
  isSketch: boolean;
  isBusy: boolean;
  selection: Marquee | null;
  hasExportLayer: boolean;
  menuOpen: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  onSetMenuOpen: (open: boolean) => void;
  onResizeCanvas: (dimensions: CanvasDimensions, anchorX: number, anchorY: number) => void;
  onResizeImage: (dimensions: CanvasDimensions) => void;
  onResizeActiveLayer: (dimensions: CanvasDimensions, bounds: CanvasRect) => void;
  onFlipDocument: (axis: 'horizontal' | 'vertical') => void;
  onRotateDocument: (direction: 'cw' | 'ccw') => void;
  onBeginTransform: () => void;
  onDuplicateLayer: () => void;
  onExportActiveLayer: (trim?: boolean) => Promise<void>;
  onClearLayer: () => void;
  onReorderLayer: (direction: number) => void;
  onUpdateLayer: (patch: Partial<CanvasLayer>, id?: string) => void;
  onActivateLayer: (id: string) => void;
  onDropLayer: (draggedId: string, targetId: string, above: boolean) => void;
  onImportLayer: (file?: File, fromLibrary?: boolean) => Promise<void>;
  onAddEmptyLayer: () => void;
  onDeleteLayer: () => void;
  onMergeDown: () => void;
  onFlattenLayers: () => void;
}

export function NodeCanvasInspector({
  snapshot,
  activeLayer,
  imageDimensions,
  isSketch,
  isBusy,
  selection,
  hasExportLayer,
  menuOpen,
  menuRef,
  onSetMenuOpen,
  onResizeCanvas,
  onResizeImage,
  onResizeActiveLayer,
  onFlipDocument,
  onRotateDocument,
  onBeginTransform,
  onDuplicateLayer,
  onExportActiveLayer,
  onClearLayer,
  onReorderLayer,
  onUpdateLayer,
  onActivateLayer,
  onDropLayer,
  onImportLayer,
  onAddEmptyLayer,
  onDeleteLayer,
  onMergeDown,
  onFlattenLayers,
}: NodeCanvasInspectorProps) {
  const [sizeMode, setSizeMode] = useState<SizeMode>('canvas');
  const [draggedLayer, setDraggedLayer] = useState<string | null>(null);
  const [layerDrop, setLayerDrop] = useState<{ id: string; above: boolean } | null>(null);
  const importInput = useRef<HTMLInputElement | null>(null);

  const layerPixels = sizeMode === 'layer' ? activeLayer.pixels : undefined;
  const layerBounds = useMemo(() => (layerPixels ? findInkBounds(layerPixels) : null), [layerPixels]);

  return (
    <aside className="canvas-inspector" aria-label="画板面板">
      <GlassHost as="section" className="canvas-panel">
        <div className="canvas-panel__heading">
          <h3>画布属性</h3>
          <span>{isSketch ? '白色背景' : '透明背景'}</span>
        </div>
        <div className="canvas-size-modes" role="group" aria-label="尺寸类型">
          {(
            [
              ['canvas', '画布大小'],
              ['image', '图像大小'],
              ['layer', '图层大小'],
            ] as const
          ).map(([mode, label]) => (
            <button
              type="button"
              key={mode}
              aria-pressed={sizeMode === mode}
              disabled={isBusy}
              onClick={() => setSizeMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        {sizeMode === 'canvas' ? (
          <CanvasSizeControls
            key={`canvas-${imageDimensions.width}x${imageDimensions.height}`}
            dimensions={imageDimensions}
            disabled={isBusy}
            isSketch={isSketch}
            onApply={onResizeCanvas}
          />
        ) : sizeMode === 'image' ? (
          <PixelSizeControls
            key={`image-${imageDimensions.width}x${imageDimensions.height}`}
            dimensions={imageDimensions}
            label="图像"
            maxSide={isSketch ? MAX_SKETCH_SIDE : MAX_IMAGE_SIDE}
            disabled={isBusy}
            onApply={onResizeImage}
          />
        ) : layerBounds ? (
          <PixelSizeControls
            key={`${activeLayer.id}-${layerBounds.width}x${layerBounds.height}`}
            dimensions={layerBounds}
            label="图层"
            maxSide={MAX_IMAGE_SIDE}
            disabled={isBusy || activeLayer.locked}
            message={activeLayer.locked ? '解锁当前图层后可调整大小。' : undefined}
            onApply={(dimensions) => onResizeActiveLayer(dimensions, layerBounds)}
          />
        ) : (
          <p className="canvas-size-hint">当前图层没有可缩放的像素。</p>
        )}
        <div className="canvas-geometry-strip" role="group" aria-label="画布翻转与旋转">
          <button
            type="button"
            className="canvas-geometry-strip__btn"
            title="水平翻转"
            aria-label="水平翻转"
            disabled={isBusy}
            onClick={() => onFlipDocument('horizontal')}
          >
            <FlipHorizontal size={15} />
          </button>
          <button
            type="button"
            className="canvas-geometry-strip__btn"
            title="垂直翻转"
            aria-label="垂直翻转"
            disabled={isBusy}
            onClick={() => onFlipDocument('vertical')}
          >
            <FlipVertical size={15} />
          </button>
          <button
            type="button"
            className="canvas-geometry-strip__btn"
            title="左旋 90°"
            aria-label="左旋 90°"
            disabled={isBusy}
            onClick={() => onRotateDocument('ccw')}
          >
            <ArrowCounterClockwise size={15} />
          </button>
          <button
            type="button"
            className="canvas-geometry-strip__btn"
            title="右旋 90°"
            aria-label="右旋 90°"
            disabled={isBusy}
            onClick={() => onRotateDocument('cw')}
          >
            <ArrowClockwise size={15} />
          </button>
        </div>
      </GlassHost>
      <GlassHost as="section" className="canvas-panel canvas-panel--layers">
        <div className="canvas-panel__heading">
          <h3>
            图层 <small>{snapshot.layers.length}</small>
          </h3>
          <div className="canvas-layer-menu" ref={menuRef}>
            <IconButton
              compact
              label="图层菜单"
              icon={<DotsThree size={19} weight="bold" />}
              aria-expanded={menuOpen}
              disabled={isBusy}
              onClick={() => onSetMenuOpen(!menuOpen)}
            />
            {menuOpen && !isBusy && (
              <GlassHost
                as="div"
                className="canvas-layer-menu__items menu-surface ui-menu-surface"
                onBlur={(event: ReactFocusEvent<HTMLDivElement>) => {
                  if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) onSetMenuOpen(false);
                }}
              >
                <MenuGroup label="图层操作">
                  <MenuItem
                    onClick={() => {
                      onSetMenuOpen(false);
                      onBeginTransform();
                    }}
                    disabled={!activeLayer.visible || activeLayer.locked}
                  >
                    自由变换 <kbd>{formatPrimaryShortcut('T')}</kbd>
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      onSetMenuOpen(false);
                      onDuplicateLayer();
                    }}
                  >
                    {selection ? '选区复制到新图层' : '复制图层'}
                  </MenuItem>
                  {hasExportLayer && (
                    <>
                      <MenuItem onClick={() => void onExportActiveLayer()}>导出图层到当前 IO 节点</MenuItem>
                      <MenuItem onClick={() => void onExportActiveLayer(true)}>导出图层到当前 IO 节点（裁紧）</MenuItem>
                    </>
                  )}
                  <MenuItem
                    tone="danger"
                    onClick={() => {
                      onSetMenuOpen(false);
                      onClearLayer();
                    }}
                    disabled={!activeLayer.visible || activeLayer.locked}
                  >
                    {selection ? '清除选区像素' : '清空图层'}
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      onSetMenuOpen(false);
                      onReorderLayer(1);
                    }}
                    disabled={snapshot.layers.at(-1) === activeLayer}
                  >
                    图层上移
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      onSetMenuOpen(false);
                      onReorderLayer(-1);
                    }}
                    disabled={snapshot.layers[0] === activeLayer}
                  >
                    图层下移
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      onSetMenuOpen(false);
                      onMergeDown();
                    }}
                    disabled={snapshot.layers.length < 2 || snapshot.layers[0] === activeLayer}
                  >
                    向下合并
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      onSetMenuOpen(false);
                      onFlattenLayers();
                    }}
                    disabled={snapshot.layers.length < 2}
                  >
                    合并全部图层
                  </MenuItem>
                </MenuGroup>
              </GlassHost>
            )}
          </div>
        </div>
        <div className="canvas-layer-properties">
          <label>
            混合模式
            <Select
              value={activeLayer.blend}
              disabled={isBusy || activeLayer.locked}
              onChange={(value) => onUpdateLayer({ blend: value as GlobalCompositeOperation })}
            >
              {BLEND_MODES.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            不透明度
            <CommitNumber
              key={activeLayer.id}
              value={Math.round(activeLayer.opacity * 100)}
              min={0}
              max={100}
              disabled={isBusy || activeLayer.locked}
              onCommit={(value) => onUpdateLayer({ opacity: value / 100 })}
            />
          </label>
        </div>
        <ul className="canvas-layer-list" aria-label="图层堆栈">
          {[...snapshot.layers].reverse().map((layer) => (
            <li
              key={layer.id}
              className={layer.id === activeLayer.id ? 'is-current' : ''}
              data-drop={layerDrop?.id === layer.id ? (layerDrop.above ? 'above' : 'below') : undefined}
              onDragOver={(event) => {
                if (!draggedLayer || draggedLayer === layer.id) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                const rect = event.currentTarget.getBoundingClientRect();
                setLayerDrop({ id: layer.id, above: event.clientY < rect.top + rect.height / 2 });
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setLayerDrop((current) => (current?.id === layer.id ? null : current));
              }}
              onDrop={(event) => {
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                if (draggedLayer) onDropLayer(draggedLayer, layer.id, event.clientY < rect.top + rect.height / 2);
                setDraggedLayer(null);
                setLayerDrop(null);
              }}
            >
              <button
                type="button"
                className="canvas-icon"
                aria-label={layer.visible ? '隐藏' : '显示'}
                title={`${layer.visible ? '隐藏' : '显示'}：${layer.name}`}
                disabled={isBusy}
                onClick={() => onUpdateLayer({ visible: !layer.visible }, layer.id)}
              >
                {layer.visible ? <Eye size={16} /> : <EyeSlash size={16} />}
              </button>
              {/* biome-ignore lint/a11y/noStaticElementInteractions: Layer rows use HTML drag-and-drop; reordering controls live on adjacent buttons. */}
              <div
                className="canvas-layer-row"
                draggable={!isBusy}
                onDragStart={(event) => {
                  event.dataTransfer.setData('text/plain', layer.id);
                  event.dataTransfer.effectAllowed = 'move';
                  setDraggedLayer(layer.id);
                }}
                onDragEnd={() => {
                  setDraggedLayer(null);
                  setLayerDrop(null);
                }}
              >
                <button
                  type="button"
                  className="canvas-layer-select"
                  aria-label={`选择图层：${layer.name}`}
                  aria-pressed={layer.id === activeLayer.id}
                  onClick={() => onActivateLayer(layer.id)}
                  disabled={isBusy}
                >
                  <LayerThumbnail pixels={layer.pixels} />
                </button>
                <LayerName
                  name={layer.name}
                  disabled={isBusy}
                  onActivate={() => onActivateLayer(layer.id)}
                  onCommit={(name) => onUpdateLayer({ name }, layer.id)}
                />
              </div>
              <button
                type="button"
                className="canvas-icon"
                aria-label={layer.locked ? '解锁' : '锁定'}
                title={`${layer.locked ? '解锁' : '锁定'}：${layer.name}`}
                disabled={isBusy}
                onClick={() => onUpdateLayer({ locked: !layer.locked }, layer.id)}
              >
                {layer.locked ? <LockSimple size={15} /> : <LockSimpleOpen size={15} />}
              </button>
            </li>
          ))}
        </ul>
        <div className="canvas-layer-actions">
          <button
            type="button"
            className="canvas-icon"
            title="上移图层"
            aria-label="上移图层"
            onClick={() => onReorderLayer(1)}
            disabled={isBusy || snapshot.layers.at(-1) === activeLayer}
          >
            <ArrowUp size={15} />
          </button>
          <button
            type="button"
            className="canvas-icon"
            title="下移图层"
            aria-label="下移图层"
            onClick={() => onReorderLayer(-1)}
            disabled={isBusy || snapshot.layers[0] === activeLayer}
          >
            <ArrowDown size={15} />
          </button>
          <button
            type="button"
            className="canvas-icon"
            title="向下合并"
            aria-label="向下合并"
            onClick={onMergeDown}
            disabled={isBusy || snapshot.layers.length < 2 || snapshot.layers[0] === activeLayer}
          >
            <ArrowLineDown size={15} />
          </button>
          <button
            type="button"
            className="canvas-icon"
            title="合并全部图层"
            aria-label="合并全部图层"
            onClick={onFlattenLayers}
            disabled={isBusy || snapshot.layers.length < 2}
          >
            <Stack size={15} />
          </button>
          <span />
          <FileSourceButton
            className="canvas-icon"
            label="导入图片"
            assetType="image"
            assetAction="添加到画板"
            disabled={isBusy}
            onLocal={() => importInput.current?.click()}
            onAssets={async ([asset]) => onImportLayer(await readLibraryFile(asset), true)}
          >
            <UploadSimple size={16} />
          </FileSourceButton>
          <button
            type="button"
            className="canvas-icon"
            title="新建图层"
            aria-label="新建图层"
            disabled={isBusy}
            onClick={onAddEmptyLayer}
          >
            <Plus size={17} />
          </button>
          <button
            type="button"
            className="canvas-icon"
            title="删除图层"
            aria-label="删除图层"
            onClick={onDeleteLayer}
            disabled={isBusy || activeLayer.locked || snapshot.layers.length < 2}
          >
            <Trash size={16} />
          </button>
          <input
            ref={importInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              void onImportLayer(file);
            }}
          />
        </div>
      </GlassHost>
    </aside>
  );
}
