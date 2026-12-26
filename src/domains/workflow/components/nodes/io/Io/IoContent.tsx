import {
  ArrowsOutSimple,
  CaretLeft,
  CaretRight,
  DotsSixVertical,
  FilmStrip,
  Image,
  PaintBrush,
  PencilSimple,
  SplitVertical,
  Stack,
  TextT,
  Waveform,
  X,
} from '@phosphor-icons/react';
import type { CSSProperties } from 'react';
import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import {
  consumePendingFileProject,
  normalizeCanvasProjectKey,
  saveCanvasProject,
} from '@/domains/image-studio/node-canvas/canvasProjectStorage';
import FileSourceButton from '@/domains/workflow/components/FileSourceButton';
import { addIoFiles } from '@/domains/workflow/lib/addIoFiles';
import { uploadFile } from '@/domains/workflow/lib/api/files';
import { resolveWorkflowConnections } from '@/domains/workflow/lib/executionGraph';
import {
  createIoImageFileEntry,
  imageFileNameFromUrl,
  saveUploadedIoFile,
  uploadIoImageFileEntry,
} from '@/domains/workflow/lib/ioImageFiles';
import {
  buildIoFilePatch,
  classifyIoValue,
  findIoFile,
  type IoFileReference,
  readIoNodeFiles,
} from '@/domains/workflow/lib/ioNodeFiles';
import { splitMixedIoNode } from '@/domains/workflow/lib/nodeExtensionActions';
import { resolveIoKind, selectOutputSubset } from '@/domains/workflow/lib/nodeModality';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { isNodeLockedWithAncestors } from '@/domains/workflow/lib/store/editorShared';
import {
  type AiInputSlot,
  expandAiInputSlots,
  readInputOrder,
  sortSlotsByInputOrder,
} from '@/domains/workflow/lib/store/helpers';
import type { ParamDef } from '@/domains/workflow/lib/types';
import {
  NodeContentFrame,
  NodeContentSurface,
  NodeEmptyState,
  NodeImagePreview,
  NodeMediaPreview,
  NodeTextPreview,
} from '../../WorkflowContentPrimitives';
import { fileRawStore } from '../fileRawStore';
import { endIoImageDrag, getIoImageDrag, startIoImageDrag } from '../ioImageDrag';
import '../../node-v2.css';

const ImagePreviewModal = lazy(() =>
  import('@/domains/workflow/components/ImagePreviewModal').then((module) => ({
    default: module.ImagePreviewModal,
  })),
);
const NodeCanvasEditorModal = lazy(() =>
  import('@/domains/image-studio/NodeCanvasEditorModal').then((module) => ({
    default: module.NodeCanvasEditorModal,
  })),
);

interface IoContentProps {
  params: ParamDef[];
  nodeId?: string;
  data: Record<string, unknown>;
  outerStyle: CSSProperties;
  onChange: (paramId: string, value: unknown) => void;
}

/** Flatten nested arrays from multi-edge combined IO outputs into a flat string list */
function flattenNestedOutput(arr: unknown[]): string[] {
  const out: string[] = [];
  for (const item of arr) {
    if (Array.isArray(item)) {
      out.push(...flattenNestedOutput(item));
    } else {
      out.push(String(item));
    }
  }
  return out;
}

type ResolvedUpstreamItem = {
  value: string;
  type: string;
  slotId: string;
  edgeId: string;
  fileId?: number;
};

type IoUpstreamSnapshot = {
  hasUpstream: boolean;
  items: ResolvedUpstreamItem[] | null;
};

const EMPTY_IO_UPSTREAM: IoUpstreamSnapshot = { hasUpstream: false, items: null };

function areIoUpstreamSnapshotsEqual(a: IoUpstreamSnapshot, b: IoUpstreamSnapshot): boolean {
  if (a === b) return true;
  if (a.hasUpstream !== b.hasUpstream) return false;
  if (a.items === b.items) return true;
  if (!a.items || !b.items || a.items.length !== b.items.length) return false;
  for (let i = 0; i < a.items.length; i += 1) {
    const left = a.items[i];
    const right = b.items[i];
    if (
      left.slotId !== right.slotId ||
      left.value !== right.value ||
      left.type !== right.type ||
      left.edgeId !== right.edgeId ||
      left.fileId !== right.fileId
    ) {
      return false;
    }
  }
  return true;
}

function resolveIoUpstreamSnapshot(
  nodeId: string | undefined,
  nodes: ReturnType<typeof useWorkflowStore.getState>['nodes'],
  canvasEdges: ReturnType<typeof useWorkflowStore.getState>['edges'],
  nodeOutputs: ReturnType<typeof useWorkflowStore.getState>['nodeOutputs'],
): IoUpstreamSnapshot {
  if (!nodeId || canvasEdges.length === 0) return EMPTY_IO_UPSTREAM;

  const edges = resolveWorkflowConnections(nodes, canvasEdges);
  const upstreamEdges = edges.filter((e) => e.target === nodeId && e.targetHandle === 'input');
  if (upstreamEdges.length === 0) return EMPTY_IO_UPSTREAM;

  const expandedSlots = expandAiInputSlots(nodeId, edges, nodes);
  const currentNode = nodes.find((n) => n.id === nodeId);
  const inputOrder = readInputOrder(currentNode ?? null);
  const hasPerType = Object.entries(inputOrder).some(([k, v]) => k !== '_legacy' && Array.isArray(v) && v.length > 0);
  const upstreamSlots: AiInputSlot[] = hasPerType ? sortSlotsByInputOrder(expandedSlots, inputOrder) : expandedSlots;

  const resolved = upstreamSlots.flatMap((slot) => {
    const src = nodes.find((n) => n.id === slot.sourceNodeId);
    const srcData = (src?.data || {}) as Record<string, unknown>;
    const srcOutputs = nodeOutputs[slot.sourceNodeId];

    const values: string[] = [];
    const type: string = slot.type;
    if (slot.sourceNodeType === 'io') {
      if (slot.type === 'text') {
        values.push(String(srcData.text || ''));
      } else if (slot.fileId !== undefined) {
        const content: string[] = Array.isArray(srcData.content) ? (srcData.content as string[]) : [];
        const fileIds: number[] = Array.isArray(srcData._fileIds) ? (srcData._fileIds as number[]) : [];
        const cIdx = fileIds.indexOf(slot.fileId);
        values.push((cIdx >= 0 ? content[cIdx] : '') || fileRawStore.getObjectUrl(slot.fileId) || '');
      }
    } else {
      const edge = edges.find((e) => e.id === slot.edgeId);
      const handle = edge?.sourceHandle || 'output';
      const directValue = String(srcData[handle] || '');
      if (directValue) {
        values.push(directValue);
      }
      if (values.length === 0) {
        for (const k of ['text', 'image', 'video', 'audio', 'value', 'fileUrl']) {
          const v = srcData[k];
          if (typeof v === 'string' && v) {
            values.push(v);
            break;
          }
        }
      }
      if (values.length === 0 && srcOutputs) {
        const collect = (value: unknown): string[] => {
          if (typeof value === 'string') return [value];
          if (Array.isArray(value)) return value.flatMap(collect);
          if (value && typeof value === 'object' && typeof (value as { url?: unknown }).url === 'string') {
            return [String((value as { url: string }).url)];
          }
          return [];
        };
        const handleValues = collect(srcOutputs[handle]);
        const rawValues = handleValues.length > 0 ? handleValues : Object.values(srcOutputs).flatMap(collect);
        const outputValues =
          slot.sourceNodeType === 'ai' ? selectOutputSubset(rawValues, srcData.selectedOutputIndices) : rawValues;
        values.push(...outputValues);
      }
    }

    return values.filter(Boolean).map((value, valueIndex) => {
      let itemType = type;
      if (value) {
        const inferred = classifyIoValue(value);
        if (inferred !== 'text' || itemType === 'text') itemType = inferred;
      }
      return {
        value,
        type: itemType,
        slotId: valueIndex === 0 ? slot.id : `${slot.id}/${valueIndex}`,
        edgeId: slot.edgeId,
        fileId: slot.fileId,
      };
    });
  });

  const seenSources = new Set<string>();
  const expanded: ResolvedUpstreamItem[] = [...resolved];
  for (const slot of upstreamSlots) {
    if (slot.sourceNodeType !== 'io') continue;
    if (seenSources.has(slot.sourceNodeId)) continue;
    seenSources.add(slot.sourceNodeId);

    const src = nodes.find((n) => n.id === slot.sourceNodeId);
    const srcData = (src?.data || {}) as Record<string, unknown>;
    const fileIds: number[] = Array.isArray(srcData._fileIds) ? (srcData._fileIds as number[]) : [];
    const content: string[] = Array.isArray(srcData.content) ? (srcData.content as string[]) : [];

    if (fileIds.length > 0 || content.length === 0) continue;

    for (const url of content) {
      if (!url || typeof url !== 'string') continue;
      const type = classifyIoValue(url);
      expanded.push({
        value: url,
        type,
        slotId: `${slot.edgeId}/f_fallback_${expanded.length}`,
        edgeId: slot.edgeId,
        fileId: undefined,
      });
    }
  }

  return {
    hasUpstream: true,
    items: expanded.filter((item) => item.value),
  };
}

export function IoContent({ params: _params, nodeId, data, outerStyle, onChange: _onChange }: IoContentProps) {
  const upstreamCacheRef = useRef<IoUpstreamSnapshot>(EMPTY_IO_UPSTREAM);
  const selectUpstream = useCallback(
    (s: ReturnType<typeof useWorkflowStore.getState>) => {
      const next = resolveIoUpstreamSnapshot(nodeId, s.nodes, s.edges, s.nodeOutputs);
      if (areIoUpstreamSnapshotsEqual(upstreamCacheRef.current, next)) {
        return upstreamCacheRef.current;
      }
      upstreamCacheRef.current = next;
      return next;
    },
    [nodeId],
  );
  const { hasUpstream, items: upstreamItems } = useWorkflowStore(selectUpstream);
  const editable = useWorkflowStore(
    useCallback(
      (s: ReturnType<typeof useWorkflowStore.getState>) =>
        Boolean(nodeId && !isNodeLockedWithAncestors(nodeId, s.nodes)),
      [nodeId],
    ),
  );
  const filePicker = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState('');
  const [isSketchOpen, setIsSketchOpen] = useState(false);
  const [directEditSession, setDirectEditSession] = useState<{ initialSrc: string; label: string } | null>(null);
  const directEditFileRef = useRef<IoFileReference | undefined>(undefined);
  const [previewIdx, setPreviewIdx] = useState<number>(-1);
  const [previewVideo, setPreviewVideo] = useState<string | null>(null);
  const [activeVideoIdx, setActiveVideoIdx] = useState(0);
  const [activeAudioIdx, setActiveAudioIdx] = useState(0);
  const [draggedImageKey, setDraggedImageKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<number | 'append' | null>(null);
  const [textModalIdx, setTextModalIdx] = useState<number | null>(null);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);

  const sourceFiles = readIoNodeFiles(data);
  const ownItems = sourceFiles.flatMap((file) => {
    if (Array.isArray(file.content)) {
      return flattenNestedOutput(file.content).map((value, index) => ({
        key: `legacy-${file.index}-${index}`,
        value,
        type: classifyIoValue(value),
      }));
    }
    if (!file.src.trim()) return [];
    return [
      {
        key: file.id === undefined ? `file-${file.index}` : `file-${file.id}-${file.index}`,
        type: file.kind,
        value: file.src,
        file,
      },
    ];
  });
  const ownText = data.text ? String(data.text) : '';
  const items: { key: string; value: string; type: string; file?: IoFileReference }[] = upstreamItems?.length
    ? upstreamItems.map((item) => ({ ...item, key: item.slotId }))
    : [...(ownText.trim() ? [{ key: 'text', value: ownText, type: classifyIoValue(ownText) }] : []), ...ownItems];

  const hasContent = items.length > 0;
  const images = items.filter((item) => item.type === 'image');
  const textEntries = items.filter((item) => item.type === 'text');
  const textItems = textEntries.map((item) => item.value);
  const videoItems = items.filter((item) => item.type === 'video');
  const audioItems = items.filter((item) => item.type === 'audio');
  const ioKind = resolveIoKind(
    data,
    upstreamItems?.map((item) => item.type),
  );
  const previewImage = images[previewIdx];
  const canEditSource = editable && !hasUpstream;

  const resetImageDrag = () => {
    endIoImageDrag();
    setDraggedImageKey(null);
    setDropTarget(null);
  };

  const appendBoardImage = async (file: File): Promise<void> => {
    const { activeDocumentId } = useWorkflowStore.getState();
    const pendingProject = consumePendingFileProject(file);
    const uploaded = await uploadFile(file);
    if (!uploaded.success || !uploaded.url) throw new Error(uploaded.error || '图片上传失败。');

    const entry = await createIoImageFileEntry(file);
    const store = useWorkflowStore.getState();
    const node = store.nodes.find((item) => item.id === nodeId && item.type === 'io');
    const hasUpstream = resolveWorkflowConnections(store.nodes, store.edges).some(
      (edge) => edge.target === nodeId && edge.targetHandle === 'input',
    );
    if (!nodeId || !node || store.activeDocumentId !== activeDocumentId || hasUpstream) {
      fileRawStore.remove(entry.fileId);
      throw new Error('当前 IO 节点已发生变化，请重新打开画板。');
    }

    const files = readIoNodeFiles(node.data);
    store.updateNodeData(nodeId, {
      ioKind: 'image',
      ...buildIoFilePatch([
        ...files,
        {
          index: files.length,
          id: entry.fileId,
          kind: 'image',
          name: uploaded.fileName || entry.fileName,
          content: uploaded.url,
          src: uploaded.url,
        },
      ]),
    });
    if (pendingProject) {
      const normalized = normalizeCanvasProjectKey(uploaded.url);
      if (normalized) {
        void saveCanvasProject({ ...pendingProject, key: normalized });
      }
    }
  };

  const saveEditedIoImage = async (
    item: { value: string; file?: IoFileReference },
    blob: File,
    previewUrl?: string,
  ): Promise<IoFileReference | undefined> => {
    if (!nodeId) return undefined;
    const pendingProject = consumePendingFileProject(blob);
    const { activeDocumentId } = useWorkflowStore.getState();
    const entry = await createIoImageFileEntry(blob, imageFileNameFromUrl(item.value, blob.type));
    const store = useWorkflowStore.getState();
    const node = store.nodes.find((n) => n.id === nodeId && n.type === 'io');
    const files = readIoNodeFiles(node?.data ?? {});
    const previous = item.file ? findIoFile(files, item.file) : undefined;
    if (
      !node ||
      activeDocumentId !== store.activeDocumentId ||
      (item.file && !previous) ||
      isNodeLockedWithAncestors(nodeId, store.nodes) ||
      resolveWorkflowConnections(store.nodes, store.edges).some((edge) => edge.target === nodeId)
    ) {
      fileRawStore.remove(entry.fileId);
      throw new Error('当前 IO 节点已发生变化，请重新打开画板。');
    }
    const src = entry.objectUrl || previewUrl || '';
    const savedImage = {
      index: previous?.index ?? files.length,
      id: entry.fileId,
      kind: 'image' as const,
      name: entry.fileName,
      content: src,
      src,
    };
    const nextFiles = previous ? files.map((file) => (file === previous ? savedImage : file)) : [...files, savedImage];
    store.updateNodeData(nodeId, { ioKind: 'image', ...buildIoFilePatch(nextFiles) });
    if (pendingProject) {
      for (const candidateKey of [src, previewUrl]) {
        const normalized = candidateKey ? normalizeCanvasProjectKey(candidateKey) : '';
        if (normalized) {
          void saveCanvasProject({ ...pendingProject, key: normalized });
        }
      }
    }
    uploadIoImageFileEntry(entry, (uploadedUrl, resultFileName) => {
      saveUploadedIoFile(entry.fileId, uploadedUrl, resultFileName || entry.fileName);
      if (pendingProject) {
        const normalized = normalizeCanvasProjectKey(uploadedUrl);
        if (normalized) {
          void saveCanvasProject({ ...pendingProject, key: normalized });
        }
      }
    });
    return savedImage;
  };

  const fileAccept =
    ioKind === 'image'
      ? 'image/*'
      : ioKind === 'video'
        ? 'video/*'
        : ioKind === 'audio'
          ? 'audio/*'
          : 'image/*,video/*,audio/*,text/*,.json,.md,.csv,.yaml,.yml';

  const renderHiddenFileInput = () => (
    <input
      type="file"
      ref={filePicker}
      multiple
      hidden
      accept={fileAccept}
      onChange={(event) => {
        const picked = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        if (picked.length && nodeId) {
          setFileError('');
          void addIoFiles(nodeId, picked).catch((error) => setFileError(error.message));
        }
      }}
    />
  );

  // Empty state (either untyped or typed-but-cleared)
  const renderEmptyState = () => {
    if (ioKind === 'text') {
      return (
        <NodeContentFrame layout="empty">
          <NodeEmptyState icon={<TextT size={28} weight="light" />}>输入文本或导入文档</NodeEmptyState>
        </NodeContentFrame>
      );
    }
    if (ioKind === 'image') {
      return (
        <NodeContentFrame layout="empty">
          <NodeEmptyState icon={<Image size={28} weight="light" />}>拖入图片或绘制草图</NodeEmptyState>
          {canEditSource && nodeId && (
            <div className="node-v2-empty-io-actions">
              <button
                type="button"
                className="node-v2-secondary-button nodrag nopan"
                onClick={(event) => {
                  event.stopPropagation();
                  setIsSketchOpen(true);
                }}
              >
                绘制草图
              </button>
              <FileSourceButton
                className="node-v2-secondary-button nodrag nopan"
                onLocal={() => filePicker.current?.click()}
                assetLimit={48}
                onAssets={(assets) => addIoFiles(nodeId, assets)}
              >
                添加图片
              </FileSourceButton>
            </div>
          )}
          {fileError && <span role="alert">{fileError}</span>}
        </NodeContentFrame>
      );
    }
    if (ioKind === 'video') {
      return (
        <NodeContentFrame layout="empty">
          <NodeEmptyState icon={<FilmStrip size={28} weight="light" />}>拖入或选择视频</NodeEmptyState>
          {canEditSource && nodeId && (
            <div className="node-v2-empty-io-actions">
              <FileSourceButton
                className="node-v2-secondary-button nodrag nopan"
                onLocal={() => filePicker.current?.click()}
                assetLimit={12}
                onAssets={(assets) => addIoFiles(nodeId, assets)}
              >
                添加视频
              </FileSourceButton>
            </div>
          )}
          {fileError && <span role="alert">{fileError}</span>}
        </NodeContentFrame>
      );
    }
    if (ioKind === 'audio') {
      return (
        <NodeContentFrame layout="empty">
          <NodeEmptyState icon={<Waveform size={28} weight="light" />}>拖入或选择音频</NodeEmptyState>
          {canEditSource && nodeId && (
            <div className="node-v2-empty-io-actions">
              <FileSourceButton
                className="node-v2-secondary-button nodrag nopan"
                onLocal={() => filePicker.current?.click()}
                assetLimit={12}
                onAssets={(assets) => addIoFiles(nodeId, assets)}
              >
                添加音频
              </FileSourceButton>
            </div>
          )}
          {fileError && <span role="alert">{fileError}</span>}
        </NodeContentFrame>
      );
    }

    // Untyped blank IO
    return (
      <NodeContentFrame layout="empty">
        <NodeEmptyState icon={<Stack size={28} weight="light" />}>输入文字或拖入素材</NodeEmptyState>
        {canEditSource && nodeId && (
          <div className="node-v2-empty-io-actions">
            <button
              type="button"
              className="node-v2-secondary-button nodrag nopan"
              onClick={(event) => {
                event.stopPropagation();
                setIsSketchOpen(true);
              }}
            >
              绘制草图
            </button>
            <FileSourceButton
              className="node-v2-secondary-button nodrag nopan"
              onLocal={() => filePicker.current?.click()}
              assetLimit={48}
              onAssets={(assets) => addIoFiles(nodeId, assets)}
            >
              添加文件
            </FileSourceButton>
          </div>
        )}
        {fileError && <span role="alert">{fileError}</span>}
      </NodeContentFrame>
    );
  };

  // Pure single-type card layouts for populated IO
  const isPureImage =
    hasContent && images.length > 0 && textEntries.length === 0 && videoItems.length === 0 && audioItems.length === 0;
  const isPureText =
    hasContent && textEntries.length > 0 && images.length === 0 && videoItems.length === 0 && audioItems.length === 0;
  const isPureVideo =
    hasContent && videoItems.length > 0 && images.length === 0 && textEntries.length === 0 && audioItems.length === 0;
  const isPureAudio =
    hasContent && audioItems.length > 0 && images.length === 0 && textEntries.length === 0 && videoItems.length === 0;
  const isLegacyMixed = hasContent && !isPureImage && !isPureText && !isPureVideo && !isPureAudio;

  const renderImageCard = () => {
    if (images.length === 1) {
      const image = images[0];
      const canMove = Boolean(canEditSource && image.file);
      const canDrag = canMove || Boolean(editable && upstreamItems?.length);
      return (
        <NodeContentFrame>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: Draggable wrapper enables moving or reordering single IO image. */}
          <div
            className="workflow-io-single-image nodrag nopan"
            draggable={canDrag}
            data-dragging={draggedImageKey === image.key || undefined}
            data-io-file-index={canMove ? image.file?.index : undefined}
            data-drop-target={(canMove && dropTarget === image.file?.index) || undefined}
            onDragStart={(event) => {
              if (!nodeId || !canDrag) return;
              event.stopPropagation();
              const origin = { documentId: useWorkflowStore.getState().activeDocumentId, nodeId };
              startIoImageDrag(
                event.dataTransfer,
                canMove && image.file
                  ? { ...origin, type: 'own', file: image.file, kind: 'image' }
                  : { ...origin, type: 'upstream', src: image.value, kind: 'image' },
              );
              setDraggedImageKey(image.key);
            }}
            onDragEnd={resetImageDrag}
          >
            <NodeImagePreview draggable={false} src={image.value} alt="输入图片" onPreview={() => setPreviewIdx(0)} />
            {canMove && (
              <>
                <button
                  type="button"
                  className="workflow-io-thumbnail-board nodrag nopan"
                  aria-label="在图像工作室编辑"
                  title="在图像工作室编辑"
                  onClick={(event) => {
                    event.stopPropagation();
                    directEditFileRef.current = image.file;
                    setDirectEditSession({
                      initialSrc: image.value,
                      label: imageFileNameFromUrl(image.value),
                    });
                  }}
                >
                  <PaintBrush size={10} weight="bold" aria-hidden="true" />
                  <span>画板</span>
                </button>
                <button
                  type="button"
                  className="workflow-attachment-remove workflow-io-thumbnail-remove nodrag nopan"
                  aria-label="移除图片"
                  title="移除图片"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (nodeId && image.file) {
                      useWorkflowStore.getState().editIoImage(nodeId, image.file, { type: 'remove' });
                    }
                  }}
                >
                  <X size={12} weight="bold" aria-hidden="true" />
                </button>
              </>
            )}
            {canDrag && (
              <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或其他节点">
                <DotsSixVertical size={11} weight="bold" />
              </span>
            )}
          </div>
        </NodeContentFrame>
      );
    }

    // Multiple images: clean 2-column gallery grid with subtle hover sketch action
    return (
      <NodeContentFrame layout="list">
        <div className="workflow-thumbnail-list workflow-thumbnail-list--pure">
          {images.map((image, idx) => {
            const canMove = Boolean(canEditSource && image.file);
            const canDrag = canMove || Boolean(editable && upstreamItems?.length);
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: Thumbnails are a pointer drag-and-reorder surface; editing controls remain buttons.
              <div
                key={image.key}
                className="workflow-io-thumbnail nodrag nopan"
                draggable={canDrag}
                data-dragging={draggedImageKey === image.key || undefined}
                data-io-file-index={canMove ? image.file?.index : undefined}
                data-drop-target={(canMove && dropTarget === image.file?.index) || undefined}
                onDragStart={(event) => {
                  if (!nodeId || !canDrag) return;
                  event.stopPropagation();
                  const origin = { documentId: useWorkflowStore.getState().activeDocumentId, nodeId };
                  startIoImageDrag(
                    event.dataTransfer,
                    canMove && image.file
                      ? { ...origin, type: 'own', file: image.file, kind: 'image' }
                      : { ...origin, type: 'upstream', src: image.value, kind: 'image' },
                  );
                  setDraggedImageKey(image.key);
                }}
                onDragEnd={resetImageDrag}
              >
                <NodeImagePreview
                  thumbnail
                  draggable={false}
                  src={image.value}
                  alt={`输入图片 ${idx + 1}`}
                  onPreview={() => setPreviewIdx(idx)}
                />
                <span className="ai-image-grid__index">{idx + 1}</span>
                {canMove && (
                  <>
                    <button
                      type="button"
                      className="workflow-io-thumbnail-board nodrag nopan"
                      aria-label={`在图像工作室编辑图片 ${idx + 1}`}
                      title="在图像工作室编辑"
                      onClick={(event) => {
                        event.stopPropagation();
                        directEditFileRef.current = image.file;
                        setDirectEditSession({
                          initialSrc: image.value,
                          label: imageFileNameFromUrl(image.value),
                        });
                      }}
                    >
                      <PaintBrush size={10} weight="bold" aria-hidden="true" />
                      <span>画板</span>
                    </button>
                    <button
                      type="button"
                      className="workflow-attachment-remove workflow-io-thumbnail-remove nodrag nopan"
                      aria-label={`移除图片 ${idx + 1}`}
                      title="移除图片"
                      onClick={(event) => {
                        event.stopPropagation();
                        if (nodeId && image.file) {
                          useWorkflowStore.getState().editIoImage(nodeId, image.file, { type: 'remove' });
                        }
                      }}
                    >
                      <X size={12} weight="bold" aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
        {canEditSource && nodeId && (
          <button
            type="button"
            className="workflow-io-floating-sketch nodrag nopan"
            title="绘制草图追加到图片节点"
            onClick={(event) => {
              event.stopPropagation();
              setIsSketchOpen(true);
            }}
          >
            <PencilSimple size={11} weight="bold" aria-hidden="true" />
            <span>草图</span>
          </button>
        )}
      </NodeContentFrame>
    );
  };

  const renderTextCard = () => {
    const primary = textEntries[0];
    const combinedText = textEntries.map((entry) => String(entry.value)).join('\n\n');
    const isOwnText = canEditSource && primary?.key === 'text';
    const canDragText = isOwnText || Boolean(editable && upstreamItems?.length);
    return (
      <NodeContentFrame layout="text">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Text card wrapper supports drag-to-canvas/IO while removal remains a button. */}
        <div
          className="workflow-ai-output-item workflow-ai-output-item--fill nodrag nopan"
          draggable={canDragText}
          data-dragging={draggedImageKey === primary?.key || undefined}
          onDragStart={(event) => {
            if (!nodeId || !canDragText || !primary) return;
            event.stopPropagation();
            const origin = { documentId: useWorkflowStore.getState().activeDocumentId, nodeId };
            startIoImageDrag(
              event.dataTransfer,
              isOwnText
                ? { ...origin, type: 'own-text', text: primary.value }
                : { ...origin, type: 'upstream', src: combinedText, kind: 'text' },
            );
            setDraggedImageKey(primary.key);
          }}
          onDragEnd={resetImageDrag}
        >
          <NodeTextPreview
            className="workflow-text-preview--editorial"
            title="双击或按 Enter 查看/编辑全文，也可拖动移出"
            onPreview={() => setTextModalIdx(0)}
          >
            {combinedText}
          </NodeTextPreview>
          {canDragText && (
            <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或其他 IO 节点">
              <DotsSixVertical size={11} weight="bold" />
            </span>
          )}
          {isOwnText && (
            <button
              type="button"
              className="workflow-attachment-remove workflow-io-thumbnail-remove nodrag nopan"
              aria-label="清空文本"
              title="清空文本"
              onClick={(event) => {
                event.stopPropagation();
                if (nodeId) updateNodeData(nodeId, { text: '', ioKind: undefined });
              }}
            >
              <X size={12} weight="bold" aria-hidden="true" />
            </button>
          )}
        </div>
      </NodeContentFrame>
    );
  };

  const renderVideoCard = () => {
    const safeIdx = Math.min(activeVideoIdx, videoItems.length - 1);
    const item = videoItems[safeIdx];
    const canMove = Boolean(canEditSource && item.file);
    const canDrag = canMove || Boolean(editable && upstreamItems?.length);
    return (
      <NodeContentFrame>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Video card wrapper supports drag-and-reorder while removal remains a button. */}
        <div
          className="workflow-ai-output-item workflow-ai-output-item--fill nodrag nopan"
          draggable={canDrag}
          data-dragging={draggedImageKey === item.key || undefined}
          data-io-file-index={canMove ? item.file?.index : undefined}
          onDragStart={(event) => {
            if (!nodeId || !canDrag) return;
            event.stopPropagation();
            const origin = { documentId: useWorkflowStore.getState().activeDocumentId, nodeId };
            startIoImageDrag(
              event.dataTransfer,
              canMove && item.file
                ? { ...origin, type: 'own', file: item.file, kind: 'video' }
                : { ...origin, type: 'upstream', src: item.value, kind: 'video' },
            );
            setDraggedImageKey(item.key);
          }}
          onDragEnd={resetImageDrag}
        >
          <NodeMediaPreview kind="video" src={item.value} fill />
          {canDrag && (
            <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或其他 IO 节点">
              <DotsSixVertical size={11} weight="bold" />
            </span>
          )}
          <button
            type="button"
            className="workflow-io-item-expand nodrag nopan"
            aria-label="全屏播放视频"
            title="全屏播放视频"
            onClick={(event) => {
              event.stopPropagation();
              setPreviewVideo(item.value);
            }}
          >
            <ArrowsOutSimple size={12} weight="bold" aria-hidden="true" />
          </button>
          {canMove && (
            <button
              type="button"
              className="workflow-attachment-remove workflow-io-thumbnail-remove nodrag nopan"
              aria-label="移除视频"
              title="移除视频"
              onClick={(event) => {
                event.stopPropagation();
                if (nodeId && item.file) {
                  useWorkflowStore.getState().editIoImage(nodeId, item.file, { type: 'remove' });
                }
              }}
            >
              <X size={12} weight="bold" aria-hidden="true" />
            </button>
          )}
        </div>
        {videoItems.length > 1 && (
          <div className="ai-gallery-pill nodrag nopan" role="group" aria-label="切换视频">
            <button
              type="button"
              className="ai-gallery-pill__btn"
              title="上一个视频"
              onClick={(event) => {
                event.stopPropagation();
                setActiveVideoIdx((safeIdx - 1 + videoItems.length) % videoItems.length);
              }}
            >
              <CaretLeft size={12} weight="bold" />
            </button>
            <span className="ai-gallery-pill__count">
              {safeIdx + 1}/{videoItems.length}
            </span>
            <button
              type="button"
              className="ai-gallery-pill__btn"
              title="下一个视频"
              onClick={(event) => {
                event.stopPropagation();
                setActiveVideoIdx((safeIdx + 1) % videoItems.length);
              }}
            >
              <CaretRight size={12} weight="bold" />
            </button>
          </div>
        )}
      </NodeContentFrame>
    );
  };

  const renderAudioCard = () => {
    const safeIdx = Math.min(activeAudioIdx, audioItems.length - 1);
    const item = audioItems[safeIdx];
    const canMove = Boolean(canEditSource && item.file);
    const canDrag = canMove || Boolean(editable && upstreamItems?.length);
    const storedNames = Array.isArray(data._fileNames) ? (data._fileNames as string[]) : [];
    const storedName = item.file !== undefined ? storedNames[item.file.index] : '';
    const displayName = storedName || imageFileNameFromUrl(item.value) || '音频素材';
    return (
      <NodeContentFrame layout="empty">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Audio card wrapper supports drag-and-reorder while removal remains a button. */}
        <div
          className="workflow-ai-output-item workflow-audio-card nodrag nopan"
          draggable={canDrag}
          data-dragging={draggedImageKey === item.key || undefined}
          data-io-file-index={canMove ? item.file?.index : undefined}
          onDragStart={(event) => {
            if (!nodeId || !canDrag) return;
            event.stopPropagation();
            const origin = { documentId: useWorkflowStore.getState().activeDocumentId, nodeId };
            startIoImageDrag(
              event.dataTransfer,
              canMove && item.file
                ? { ...origin, type: 'own', file: item.file, kind: 'audio' }
                : { ...origin, type: 'upstream', src: item.value, kind: 'audio' },
            );
            setDraggedImageKey(item.key);
          }}
          onDragEnd={resetImageDrag}
        >
          <div className="workflow-audio-card__hero">
            <span className="workflow-audio-card__icon" aria-hidden="true">
              <Waveform size={22} weight="duotone" />
            </span>
            <span className="workflow-audio-card__meta">
              <strong title={displayName}>{displayName}</strong>
              <span>{audioItems.length > 1 ? `第 ${safeIdx + 1} / ${audioItems.length} 条` : '音频轨'}</span>
            </span>
          </div>
          <NodeMediaPreview kind="audio" src={item.value} />
          {canDrag && (
            <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或其他 IO 节点">
              <DotsSixVertical size={11} weight="bold" />
            </span>
          )}
          {canMove && (
            <button
              type="button"
              className="workflow-attachment-remove workflow-io-thumbnail-remove nodrag nopan"
              aria-label="移除音频"
              title="移除音频"
              onClick={(event) => {
                event.stopPropagation();
                if (nodeId && item.file) {
                  useWorkflowStore.getState().editIoImage(nodeId, item.file, { type: 'remove' });
                }
              }}
            >
              <X size={12} weight="bold" aria-hidden="true" />
            </button>
          )}
        </div>
        {audioItems.length > 1 && (
          <div className="ai-gallery-pill nodrag nopan" role="group" aria-label="切换音频">
            <button
              type="button"
              className="ai-gallery-pill__btn"
              title="上一条音频"
              onClick={(event) => {
                event.stopPropagation();
                setActiveAudioIdx((safeIdx - 1 + audioItems.length) % audioItems.length);
              }}
            >
              <CaretLeft size={12} weight="bold" />
            </button>
            <span className="ai-gallery-pill__count">
              {safeIdx + 1}/{audioItems.length}
            </span>
            <button
              type="button"
              className="ai-gallery-pill__btn"
              title="下一条音频"
              onClick={(event) => {
                event.stopPropagation();
                setActiveAudioIdx((safeIdx + 1) % audioItems.length);
              }}
            >
              <CaretRight size={12} weight="bold" />
            </button>
          </div>
        )}
      </NodeContentFrame>
    );
  };

  const renderLegacyMixedCard = () => (
    <NodeContentFrame layout="list">
      {canEditSource && nodeId && (
        <div className="workflow-io-mixed-banner nodrag nopan">
          <span>包含多种类型</span>
          <button
            type="button"
            className="workflow-io-mixed-banner__btn"
            onClick={(event) => {
              event.stopPropagation();
              splitMixedIoNode(nodeId);
            }}
          >
            <SplitVertical size={11} weight="bold" aria-hidden="true" />
            <span>按类型拆分</span>
          </button>
        </div>
      )}
      {images.length > 0 && (
        <div className="workflow-thumbnail-list">
          {images.map((image, idx) => {
            const canMove = Boolean(canEditSource && image.file);
            const canDrag = canMove || Boolean(editable && upstreamItems?.length);
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: Thumbnails are a pointer drag-and-reorder surface; editing controls remain buttons.
              <div
                key={image.key}
                className="workflow-io-thumbnail nodrag nopan"
                draggable={canDrag}
                data-dragging={draggedImageKey === image.key || undefined}
                data-io-file-index={canMove ? image.file?.index : undefined}
                data-drop-target={(canMove && dropTarget === image.file?.index) || undefined}
                onDragStart={(event) => {
                  if (!nodeId || !canDrag) return;
                  event.stopPropagation();
                  const origin = { documentId: useWorkflowStore.getState().activeDocumentId, nodeId };
                  startIoImageDrag(
                    event.dataTransfer,
                    canMove && image.file
                      ? { ...origin, type: 'own', file: image.file, kind: 'image' }
                      : { ...origin, type: 'upstream', src: image.value, kind: 'image' },
                  );
                  setDraggedImageKey(image.key);
                }}
                onDragEnd={resetImageDrag}
              >
                <NodeImagePreview
                  thumbnail
                  draggable={false}
                  src={image.value}
                  alt={`输入图片 ${idx + 1}`}
                  onPreview={() => setPreviewIdx(idx)}
                />
                {canMove && (
                  <button
                    type="button"
                    className="workflow-attachment-remove workflow-io-thumbnail-remove nodrag nopan"
                    aria-label={`移除图片 ${idx + 1}`}
                    title="移除图片"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (nodeId && image.file) {
                        useWorkflowStore.getState().editIoImage(nodeId, image.file, { type: 'remove' });
                      }
                    }}
                  >
                    <X size={12} weight="bold" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {textEntries.map((entry, idx) => (
        <div key={entry.key} className="workflow-io-item workflow-io-item--text nodrag nopan">
          <NodeTextPreview variant="snippet" onPreview={() => setTextModalIdx(idx)}>
            {String(entry.value)}
          </NodeTextPreview>
        </div>
      ))}
      {audioItems.map((item) => (
        <div key={item.key} className="workflow-io-item workflow-io-item--media nodrag nopan">
          <NodeMediaPreview kind="audio" src={item.value} />
        </div>
      ))}
      {videoItems.map((item) => (
        <div key={item.key} className="workflow-io-item workflow-io-item--media nodrag nopan">
          <NodeMediaPreview kind="video" src={item.value} />
        </div>
      ))}
    </NodeContentFrame>
  );

  return (
    <NodeContentSurface
      className="io-content-surface"
      style={{ ...outerStyle, overflow: 'hidden' }}
      data-io-image-drop-enabled={canEditSource || undefined}
      data-io-image-drop-append={dropTarget === 'append' || undefined}
      onDragOver={(event) => {
        const drag = getIoImageDrag(event.dataTransfer);
        if (!canEditSource || !drag || drag.documentId !== useWorkflowStore.getState().activeDocumentId) return;
        const index =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>('[data-io-file-index]')?.dataset.ioFileIndex
            : undefined;
        setDropTarget(index !== undefined ? Number(index) : drag.nodeId !== nodeId ? 'append' : null);
      }}
      onDragLeave={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDropTarget(null);
      }}
      onDrop={() => setDropTarget(null)}
    >
      {renderHiddenFileInput()}
      {!hasContent
        ? renderEmptyState()
        : isPureImage
          ? renderImageCard()
          : isPureText
            ? renderTextCard()
            : isPureVideo
              ? renderVideoCard()
              : isPureAudio
                ? renderAudioCard()
                : isLegacyMixed
                  ? renderLegacyMixedCard()
                  : renderEmptyState()}

      {previewImage && (
        <Suspense fallback={null}>
          <ImagePreviewModal
            src={previewImage.value}
            workflowNodeId={nodeId}
            images={images.map((image) => ({ src: image.value }))}
            initialIndex={previewIdx}
            onClose={() => setPreviewIdx(-1)}
            showEditActions={canEditSource}
            onExportLayer={nodeId && canEditSource ? appendBoardImage : undefined}
            onSaveBoardImage={async (url, blob, _activeItem, activeIndex) => {
              const item = images[activeIndex ?? previewIdx];
              if (!item) return;
              await saveEditedIoImage(item, blob, url);
            }}
          />
        </Suspense>
      )}

      {previewVideo && (
        <Suspense fallback={null}>
          <ImagePreviewModal src="" videoSrc={previewVideo} title="视频预览" onClose={() => setPreviewVideo(null)} />
        </Suspense>
      )}

      {textModalIdx !== null && textItems[textModalIdx] !== undefined && (
        <Suspense fallback={null}>
          <ImagePreviewModal
            src=""
            textContent={String(textItems[textModalIdx] || '')}
            onTextChange={
              !hasUpstream
                ? (text) => {
                    if (nodeId) updateNodeData(nodeId, { text, ...(text.trim() ? { ioKind: 'text' } : {}) });
                  }
                : undefined
            }
            onClose={() => setTextModalIdx(null)}
          />
        </Suspense>
      )}

      {isSketchOpen && (
        <Suspense fallback={null}>
          <NodeCanvasEditorModal
            nodeLabel="绘制草图"
            onClose={() => setIsSketchOpen(false)}
            onSavePaint={appendBoardImage}
            onExportLayer={appendBoardImage}
          />
        </Suspense>
      )}

      {directEditSession && (
        <Suspense fallback={null}>
          <NodeCanvasEditorModal
            src={directEditSession.initialSrc}
            nodeLabel={directEditSession.label}
            onClose={() => {
              directEditFileRef.current = undefined;
              setDirectEditSession(null);
            }}
            onSavePaint={async (file) => {
              const saved = await saveEditedIoImage(
                { value: directEditSession.initialSrc, file: directEditFileRef.current },
                file,
              );
              if (saved) directEditFileRef.current = saved;
            }}
            onExportLayer={appendBoardImage}
          />
        </Suspense>
      )}
    </NodeContentSurface>
  );
}
