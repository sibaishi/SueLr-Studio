import { ArrowsOutSimple, DotsSixVertical, PaintBrush, PencilSimple, Stack, X } from '@phosphor-icons/react';
import type { CSSProperties } from 'react';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import FileSourceButton from '@/domains/workflow/components/FileSourceButton';
import {
  consumePendingFileProject,
  normalizeCanvasProjectKey,
  saveCanvasProject,
} from '@/domains/workflow/components/node-canvas/canvasProjectStorage';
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
  import('@/domains/workflow/components/NodeCanvasEditorModal').then((module) => ({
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

export function IoContent({ params: _params, nodeId, data, outerStyle, onChange: _onChange }: IoContentProps) {
  const nodeOutputs = useWorkflowStore((s) => s.nodeOutputs);
  const canvasEdges = useWorkflowStore((s) => s.edges);
  const nodes = useWorkflowStore((s) => s.nodes);
  const edges = useMemo(() => resolveWorkflowConnections(nodes, canvasEdges), [nodes, canvasEdges]);
  const filePicker = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState('');
  const [isSketchOpen, setIsSketchOpen] = useState(false);
  const [directEditSession, setDirectEditSession] = useState<{ initialSrc: string; label: string } | null>(null);
  const directEditFileRef = useRef<IoFileReference | undefined>(undefined);
  const [previewIdx, setPreviewIdx] = useState<number>(-1);
  const [previewVideo, setPreviewVideo] = useState<string | null>(null);
  const [draggedImageKey, setDraggedImageKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<number | 'append' | null>(null);
  const [textModalIdx, setTextModalIdx] = useState<number | null>(null);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);

  // Compute upstream content from edges via slot expansion (same as Ai panel)
  const upstreamSlots = useMemo((): AiInputSlot[] | null => {
    if (!nodeId) return null;
    const upstreamEdges = edges.filter((e) => e.target === nodeId && e.targetHandle === 'input');
    if (upstreamEdges.length === 0) return null;
    const expanded = expandAiInputSlots(nodeId, edges, nodes);
    // Apply per-type inputOrder sorting so card matches dialog
    const currentNode = nodes.find((n) => n.id === nodeId);
    const inputOrder = readInputOrder(currentNode ?? null);
    const hasPerType = Object.entries(inputOrder).some(([k, v]) => k !== '_legacy' && Array.isArray(v) && v.length > 0);
    return hasPerType ? sortSlotsByInputOrder(expanded, inputOrder) : expanded;
  }, [nodeId, edges, nodes]);

  // Resolve slot values (same logic as AiStylePanel input thumbnails)
  // Also handle data.content fallback: when upstream IO has file URLs but no _fileIds
  // (e.g., passthrough from execution output), classify those by URL pattern.
  const upstreamItems = useMemo(() => {
    if (!upstreamSlots) return null;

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
          const outputValues = handleValues.length > 0 ? handleValues : Object.values(srcOutputs).flatMap(collect);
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

    // Fallback: if upstream IO has data.content file URLs not covered by _fileIds slots,
    // add them with URL-pattern-based type classification.
    const seenSources = new Set<string>();
    const expanded: typeof resolved = [...resolved];
    for (const slot of upstreamSlots) {
      if (slot.sourceNodeType !== 'io') continue;
      if (seenSources.has(slot.sourceNodeId)) continue;
      seenSources.add(slot.sourceNodeId);

      const src = nodes.find((n) => n.id === slot.sourceNodeId);
      const srcData = (src?.data || {}) as Record<string, unknown>;
      const fileIds: number[] = Array.isArray(srcData._fileIds) ? (srcData._fileIds as number[]) : [];
      const content: string[] = Array.isArray(srcData.content) ? (srcData.content as string[]) : [];

      // Only add fallback if _fileIds is empty (passthrough files, not drag-drop)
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

    return expanded.filter((item) => item.value);
  }, [upstreamSlots, nodes, nodeOutputs, edges]);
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
  const previewImage = images[previewIdx];
  const editable = Boolean(nodeId && !isNodeLockedWithAncestors(nodeId, nodes));
  const canEditSourceImages = editable && !upstreamSlots;
  const canDrawSketch = canEditSourceImages && !hasContent && !data.fileUrl;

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
    store.updateNodeData(
      nodeId,
      buildIoFilePatch([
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
    );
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
    store.updateNodeData(nodeId, buildIoFilePatch(nextFiles));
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

  return (
    <NodeContentSurface
      style={{ ...outerStyle, overflow: 'hidden' }}
      data-io-image-drop-enabled={canEditSourceImages || undefined}
      data-io-image-drop-append={dropTarget === 'append' || undefined}
      onDragOver={(event) => {
        const drag = getIoImageDrag(event.dataTransfer);
        if (!canEditSourceImages || !drag || drag.documentId !== useWorkflowStore.getState().activeDocumentId) return;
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
      {!hasContent ? (
        <NodeContentFrame layout="empty">
          <NodeEmptyState icon={<Stack size={32} weight="light" />}>待输入</NodeEmptyState>
          {canDrawSketch && nodeId && (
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
              <input
                type="file"
                ref={filePicker}
                multiple
                hidden
                accept="image/*,video/*,audio/*,text/*,.json,.md,.csv,.yaml,.yml"
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = '';
                  if (files.length) {
                    setFileError('');
                    void addIoFiles(nodeId, files).catch((error) => setFileError(error.message));
                  }
                }}
              />
            </div>
          )}
          {fileError && <span role="alert">{fileError}</span>}
        </NodeContentFrame>
      ) : (
        <NodeContentFrame layout="list">
          {/* Image thumbnails */}
          {images.length > 0 && (
            <div className="workflow-thumbnail-list">
              {images.map((image, idx) => {
                const canMove = Boolean(canEditSourceImages && image.file);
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
                      <>
                        <button
                          type="button"
                          className="workflow-io-thumbnail-board nodrag nopan"
                          aria-label={`画板编辑图片 ${idx + 1}`}
                          title="在画板中编辑"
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
          )}

          {/* Text snippets */}
          {textEntries.map((entry, idx) => {
            const isOwnText = canEditSourceImages && entry.key === 'text';
            const canDragText = isOwnText || Boolean(editable && upstreamItems?.length);
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: Text snippet wrapper supports drag-to-canvas/IO while removal remains a button.
              <div
                key={entry.key}
                className="workflow-io-item workflow-io-item--text nodrag nopan"
                draggable={canDragText}
                data-dragging={draggedImageKey === entry.key || undefined}
                onDragStart={(event) => {
                  if (!nodeId || !canDragText) return;
                  event.stopPropagation();
                  const origin = { documentId: useWorkflowStore.getState().activeDocumentId, nodeId };
                  startIoImageDrag(
                    event.dataTransfer,
                    isOwnText
                      ? { ...origin, type: 'own-text', text: entry.value }
                      : { ...origin, type: 'upstream', src: entry.value, kind: 'text' },
                  );
                  setDraggedImageKey(entry.key);
                }}
                onDragEnd={resetImageDrag}
              >
                <NodeTextPreview
                  variant="snippet"
                  title="双击或按 Enter 查看文本，也可拖动移出"
                  onPreview={() => setTextModalIdx(idx)}
                >
                  {String(entry.value)}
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
                    aria-label="移除文本"
                    title="移除文本"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (nodeId) updateNodeData(nodeId, { text: '' });
                    }}
                  >
                    <X size={12} weight="bold" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}

          {audioItems.map((item, idx) => {
            const canMove = Boolean(canEditSourceImages && item.file);
            const canDrag = canMove || Boolean(editable && upstreamItems?.length);
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: Audio card wrapper supports drag-and-reorder while removal remains a button.
              <div
                key={item.key}
                className="workflow-io-item workflow-io-item--media nodrag nopan"
                draggable={canDrag}
                data-dragging={draggedImageKey === item.key || undefined}
                data-io-file-index={canMove ? item.file?.index : undefined}
                data-drop-target={(canMove && dropTarget === item.file?.index) || undefined}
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
                    aria-label={`移除音频 ${idx + 1}`}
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
            );
          })}

          {videoItems.map((item, idx) => {
            const canMove = Boolean(canEditSourceImages && item.file);
            const canDrag = canMove || Boolean(editable && upstreamItems?.length);
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: Video card wrapper supports drag-and-reorder while removal remains a button.
              <div
                key={item.key}
                className="workflow-io-item workflow-io-item--media nodrag nopan"
                draggable={canDrag}
                data-dragging={draggedImageKey === item.key || undefined}
                data-io-file-index={canMove ? item.file?.index : undefined}
                data-drop-target={(canMove && dropTarget === item.file?.index) || undefined}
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
                <NodeMediaPreview kind="video" src={item.value} />
                {canDrag && (
                  <span className="workflow-io-item-drag-handle" aria-hidden="true" title="拖动到画布或其他 IO 节点">
                    <DotsSixVertical size={11} weight="bold" />
                  </span>
                )}
                <button
                  type="button"
                  className="workflow-io-item-expand nodrag nopan"
                  aria-label={`全屏播放视频 ${idx + 1}`}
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
                    aria-label={`移除视频 ${idx + 1}`}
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
            );
          })}

          {canEditSourceImages && nodeId && (
            <div className="workflow-io-populated-actions">
              <button
                type="button"
                className="node-v2-secondary-button workflow-io-sketch-button nodrag nopan"
                onClick={(event) => {
                  event.stopPropagation();
                  setIsSketchOpen(true);
                }}
              >
                <PencilSimple size={12} aria-hidden="true" />
                绘制草图
              </button>
            </div>
          )}

          {/* Modal viewer */}
          {previewImage && (
            <Suspense fallback={null}>
              <ImagePreviewModal
                src={previewImage.value}
                workflowNodeId={nodeId}
                images={images.map((image) => ({ src: image.value }))}
                initialIndex={previewIdx}
                onClose={() => setPreviewIdx(-1)}
                showEditActions={canEditSourceImages}
                onExportLayer={nodeId && canEditSourceImages ? appendBoardImage : undefined}
                onSaveBoardImage={async (url, blob, _activeItem, activeIndex) => {
                  const item = images[activeIndex ?? previewIdx];
                  if (!item) return;
                  await saveEditedIoImage(item, blob, url);
                }}
              />
            </Suspense>
          )}

          {/* Video lightbox modal */}
          {previewVideo && (
            <Suspense fallback={null}>
              <ImagePreviewModal
                src=""
                videoSrc={previewVideo}
                title="视频预览"
                onClose={() => setPreviewVideo(null)}
              />
            </Suspense>
          )}

          {/* Text editor/viewer modal */}
          {textModalIdx !== null && textItems[textModalIdx] !== undefined && (
            <Suspense fallback={null}>
              <ImagePreviewModal
                src=""
                textContent={String(textItems[textModalIdx] || '')}
                onTextChange={
                  !upstreamSlots
                    ? (text) => {
                        if (nodeId) updateNodeData(nodeId, { text });
                      }
                    : undefined
                }
                onClose={() => setTextModalIdx(null)}
              />
            </Suspense>
          )}
        </NodeContentFrame>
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
