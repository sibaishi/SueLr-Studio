import {
  ArrowsOutSimple,
  CaretDown,
  ClipboardText,
  CornersOut,
  Cube,
  Eraser,
  GridNine,
  type Icon,
  MagicWand,
  Mountains,
  PaintBrush,
  Palette,
  PencilLine,
  PersonSimple,
  Scan,
  Scissors,
  SlidersHorizontal,
  Smiley,
  Sparkle,
  SquaresFour,
  Stack,
  Sun,
} from '@phosphor-icons/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  type ControlMapKind,
  extractImageControlMap,
  splitImageGrid,
  stitchImages,
} from '@/domains/workflow/lib/api/extensions';
import { resolveWorkflowMediaUrl } from '@/domains/workflow/lib/ioImageFiles';
import { findEditableIoNode, readIoNodeFiles } from '@/domains/workflow/lib/ioNodeFiles';
import {
  type DeriveLinkedAiOptions,
  deriveLinkedAiNode,
  deriveLinkedIoNode,
  OPEN_CANVAS_STUDIO_EVENT,
  type OpenCanvasStudioDetail,
} from '@/domains/workflow/lib/nodeExtensionActions';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { GlassSurface } from '@/ui/GlassSurface';
import { ImageEnhancementSettings } from './ImageEnhancementSettings';
import type { PreviewImageItem } from './ImagePreviewModal';
import './NodeQuickActionBar.css';

const ENHANCEMENTS: readonly { icon: Icon; label: string; options: DeriveLinkedAiOptions }[] = [
  {
    icon: ArrowsOutSimple,
    label: '高清放大 2x',
    options: {
      label: 'AI 放大',
      mode: 'image',
      imageTaskMode: 'upscale',
      upscaleScale: '2x',
      upscaleMode: 'faithful',
    },
  },
  {
    icon: MagicWand,
    label: '创意超分 4x',
    options: {
      label: 'AI 放大',
      mode: 'image',
      imageTaskMode: 'upscale',
      upscaleScale: '4x',
      upscaleMode: 'creative',
    },
  },
  {
    icon: SquaresFour,
    label: '拆分图层（RGBA）',
    options: {
      label: '拆分图层',
      mode: 'image',
      imageTaskMode: 'decompose',
      layerCount: 4,
      background: 'transparent',
      output_format: 'png',
    },
  },
  {
    icon: Scissors,
    label: '智能抠图',
    options: {
      label: '智能抠图',
      mode: 'image',
      imageTaskMode: 'remove-bg',
      background: 'transparent',
      output_format: 'png',
    },
  },
  { icon: Sun, label: 'AI 重打光', options: { mode: 'image', imageTaskMode: 'relight' } },
  {
    icon: Cube,
    label: '生成三视图',
    options: { mode: 'image', imageTaskMode: 'multi-view', multiViewPreset: 'three-view' },
  },
  {
    icon: Mountains,
    label: '换背景 / 电商棚拍',
    options: {
      mode: 'image',
      imageTaskMode: 'scene-swap',
      sceneSwapMode: 'ecommerce-studio',
    },
  },
  {
    icon: Smiley,
    label: '表情与视线微调',
    options: {
      mode: 'image',
      imageTaskMode: 'face-edit',
      faceEditMode: 'expression',
      expressionPreset: 'smile',
    },
  },
  { icon: Sparkle, label: '反推提示词', options: { mode: 'chat', textPreset: 'reverse-prompt' } },
  { icon: ClipboardText, label: 'AI 审片评审', options: { mode: 'chat', textPreset: 'critic' } },
];

const CONTROL_MAPS: readonly { kind: ControlMapKind; label: string; icon: Icon }[] = [
  { kind: 'lineart', label: '线稿 (Lineart)', icon: PencilLine },
  { kind: 'canny', label: '边缘图 (Canny)', icon: Scan },
  { kind: 'depth', label: '深度图 (Depth)', icon: Mountains },
  { kind: 'pose-guide', label: '轮廓姿态 (Pose)', icon: PersonSimple },
  { kind: 'palette', label: '主色卡 (Palette)', icon: Palette },
];

function ToolMenu({
  icon: IconComponent,
  label,
  expanded,
  disabled,
  onToggle,
  children,
}: {
  icon: Icon;
  label: string;
  expanded: boolean;
  disabled: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="node-quick-action-bar__more-root">
      <button
        type="button"
        className="node-quick-action-bar__btn"
        aria-expanded={expanded}
        data-open={expanded || undefined}
        disabled={disabled}
        onClick={onToggle}
      >
        <IconComponent size={13} weight="bold" aria-hidden="true" />
        {label}
        <CaretDown size={10} aria-hidden="true" />
      </button>
      {expanded && <GlassSurface className="node-quick-action-bar__popover">{children}</GlassSurface>}
    </div>
  );
}

function ToolItem({ icon: IconComponent, label, onClick }: { icon: Icon; label: string; onClick: () => void }) {
  return (
    <button type="button" className="node-quick-action-bar__menu-item" onClick={onClick}>
      <IconComponent size={14} weight="bold" aria-hidden="true" />
      {label}
    </button>
  );
}

type Menu = 'edit' | 'enhance' | 'grid';

export function ImagePreviewTools({
  nodeId,
  theme,
  src,
  images,
  activeIndex,
  onSavePaint,
  onClosePreview,
}: {
  nodeId: string;
  theme?: 'dark' | 'light';
  src: string;
  images: readonly PreviewImageItem[];
  activeIndex: number;
  onSavePaint?: (file: File) => Promise<void>;
  onClosePreview: () => void;
}) {
  const nodeLabel = useWorkflowStore((state) =>
    String(state.nodes.find((node) => node.id === nodeId)?.data.label || '画板工作室'),
  );
  const documentId = useWorkflowStore((state) => state.activeDocumentId);
  const isExecuting = useWorkflowStore((state) => state.isExecuting);
  const [openMenu, setOpenMenu] = useState<Menu | null>(null);
  const [enhancement, setEnhancement] = useState<{ preset: DeriveLinkedAiOptions; src: string } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const toolbarRef = useRef<HTMLDivElement>(null);
  const gallery = images.map((image, index) => (index === activeIndex ? src : image.src));

  useEffect(() => {
    if (!openMenu) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !toolbarRef.current?.contains(event.target)) setOpenMenu(null);
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [openMenu]);

  const toggleMenu = (menu: Menu) => setOpenMenu((previous) => (previous === menu ? null : menu));

  const openStudio = (initialStudioTab: OpenCanvasStudioDetail['initialStudioTab'], layered = false, erase = false) => {
    setOpenMenu(null);
    const detail: OpenCanvasStudioDetail = {
      nodeId,
      nodeLabel,
      initialStudioTab,
      initialInpaintTaskMode: erase ? 'erase' : 'inpaint',
      ...(layered && gallery.length > 1
        ? {
            initialLayers: images.map((image, index) => ({
              src: gallery[index],
              name: image.name || `图层 ${index + 1}`,
            })),
          }
        : { src, onSavePaint }),
    };
    window.dispatchEvent(new CustomEvent(OPEN_CANVAS_STUDIO_EVENT, { detail }));
  };

  const requireSource = () => {
    const store = useWorkflowStore.getState();
    if (store.activeDocumentId !== documentId || !store.nodes.some((node) => node.id === nodeId)) {
      throw new Error('来源节点已发生变化，请重新打开大图。');
    }
    return store;
  };

  const runEnhancement = async (options: DeriveLinkedAiOptions, imageSrc: string) => {
    const store = requireSource();
    const source = findEditableIoNode(nodeId, store.nodes, store.edges);
    const files = source ? readIoNodeFiles(source.data) : [];
    let referenceId = nodeId;
    if (!source || source.data.text || files.length !== 1 || files[0].src !== imageSrc) {
      const reference = await resolveWorkflowMediaUrl(imageSrc);
      if (requireSource().isExecuting) throw new Error('请等待当前工作流执行结束。');
      const id = deriveLinkedIoNode(nodeId, { label: 'AI 增强参考图', imageUrls: [reference], select: false });
      if (!id) throw new Error('无法创建参考图节点。');
      referenceId = id;
    }
    if (!deriveLinkedAiNode(referenceId, { ...options, autoRun: true })) throw new Error('无法创建 AI 节点。');
    onClosePreview();
  };

  const runLocal = async (label: string, operation: () => Promise<{ imageUrls: string[]; message?: string }>) => {
    setOpenMenu(null);
    setIsBusy(true);
    setNotice(`正在处理${label}…`);
    try {
      const { imageUrls, message } = await operation();
      requireSource();
      if (!imageUrls.length) throw new Error('处理未返回有效图片。');
      deriveLinkedIoNode(nodeId, { label, imageUrls });
      setNotice(message || `已生成${label}到新 IO 节点`);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : `${label}处理失败`);
    } finally {
      setIsBusy(false);
    }
  };

  const split = (size: number, label: string) =>
    runLocal(label, async () => {
      const image = await resolveWorkflowMediaUrl(src);
      const result = await splitImageGrid({ image, rows: size, cols: size, format: 'png' });
      return { imageUrls: result.images ?? [] };
    });

  const stitch = () =>
    runLocal('多图拼图', async () => {
      const urls = await Promise.all(gallery.slice(0, 16).map((image) => resolveWorkflowMediaUrl(image)));
      const result = await stitchImages({ images: urls, layout: 'grid', format: 'png' });
      return { imageUrls: result.image ? [result.image] : [] };
    });

  const extract = (kind: ControlMapKind, label: string) =>
    runLocal(label, async () => {
      const image = await resolveWorkflowMediaUrl(src);
      const result = await extractImageControlMap({ image, kind, format: 'png' });
      const colors = result.colors
        ?.slice(0, 6)
        .map((item) => item.hex)
        .join(' ');
      return { imageUrls: result.image ? [result.image] : [], message: colors ? `已提取主色卡 ${colors}` : undefined };
    });

  return (
    <>
      {/* The toolbar handles Escape before it reaches the preview dialog. */}
      <GlassSurface
        ref={toolbarRef}
        className="node-quick-action-bar image-preview-tools"
        role="toolbar"
        aria-label="图片工具"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !openMenu) return;
          event.preventDefault();
          event.stopPropagation();
          const trigger = toolbarRef.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]');
          setOpenMenu(null);
          trigger?.focus();
        }}
      >
        <button
          type="button"
          className="node-quick-action-bar__btn"
          disabled={isBusy}
          onClick={() => openStudio('color')}
        >
          <SlidersHorizontal size={13} weight="bold" aria-hidden="true" />
          调色
        </button>
        <ToolMenu
          icon={PaintBrush}
          label="修图"
          expanded={openMenu === 'edit'}
          disabled={isBusy}
          onToggle={() => toggleMenu('edit')}
        >
          <ToolItem icon={Stack} label="图层融合与再合并" onClick={() => openStudio('draw', true)} />
          <ToolItem icon={PaintBrush} label="局部重绘" onClick={() => openStudio('inpaint')} />
          <ToolItem icon={Eraser} label="智能消除" onClick={() => openStudio('inpaint', false, true)} />
          <ToolItem icon={CornersOut} label="自由扩图" onClick={() => openStudio('outpaint')} />
        </ToolMenu>
        <ToolMenu
          icon={Sparkle}
          label="AI 增强"
          expanded={openMenu === 'enhance'}
          disabled={isBusy || isExecuting}
          onToggle={() => toggleMenu('enhance')}
        >
          {ENHANCEMENTS.map(({ icon, label, options }) => (
            <ToolItem
              key={label}
              icon={icon}
              label={label}
              onClick={() => {
                toolbarRef.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
                setOpenMenu(null);
                setEnhancement({ preset: { label, ...options }, src });
              }}
            />
          ))}
        </ToolMenu>
        <ToolMenu
          icon={GridNine}
          label="切拼·提取"
          expanded={openMenu === 'grid'}
          disabled={isBusy}
          onToggle={() => toggleMenu('grid')}
        >
          <ToolItem icon={SquaresFour} label="切四宫格 (2×2)" onClick={() => void split(2, '四宫格切图')} />
          <ToolItem icon={GridNine} label="切九宫格 (3×3)" onClick={() => void split(3, '九宫格切图')} />
          {gallery.length > 1 && <ToolItem icon={Stack} label="多图拼图" onClick={() => void stitch()} />}
          <div className="node-quick-action-bar__menu-heading">结构控制图</div>
          {CONTROL_MAPS.map(({ icon, kind, label }) => (
            <ToolItem key={kind} icon={icon} label={`提取${label}`} onClick={() => void extract(kind, label)} />
          ))}
        </ToolMenu>
      </GlassSurface>
      {notice && <output className="node-quick-action-bar__toast image-preview-tools__status">{notice}</output>}
      {enhancement && (
        <ImageEnhancementSettings
          preset={enhancement.preset}
          theme={theme}
          onRun={(options) => runEnhancement(options, enhancement.src)}
          onClose={() => setEnhancement(null)}
        />
      )}
    </>
  );
}
