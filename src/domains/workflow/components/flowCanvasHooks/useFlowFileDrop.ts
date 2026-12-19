import type { Node as FlowNodeType } from '@xyflow/react';
import type { DragEvent } from 'react';
import { useCallback } from 'react';
import { fileRawStore } from '@/domains/workflow/components/nodes/io/fileRawStore';
import { uploadFile } from '@/domains/workflow/lib/api/files';
import { imageFileNameFromUrl, resolveWorkflowMediaUrl, saveUploadedIoFile } from '@/domains/workflow/lib/ioImageFiles';
import {
  buildIoFilePatch,
  findEditableIoNode,
  insertIoNodeFile,
  readIoNodeFiles,
} from '@/domains/workflow/lib/ioNodeFiles';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { isNodeLockedWithAncestors } from '@/domains/workflow/lib/store/editorShared';
import { ASSET_DRAG_MIME, type DraggedLibraryAsset } from '../asset-library/assetDrag';
import { getNodeRenderRect } from '../flowCanvasClipboard';
import { FLOW_DISABLED_NEW_NODE_TYPES } from '../flowCanvasConfig';
import {
  buildDefaultData,
  createThumbnailFromBlob,
  getCenteredPosition,
  getDroppedFileNodeType,
} from '../flowCanvasHelpers';
import { endIoImageDrag, getIoImageDrag } from '../nodes/io/ioImageDrag';
import type { FlowHookDeps } from './types';

const TEXT_EXTENSIONS =
  /\.(txt|md|markdown|json|csv|tsv|log|xml|html|css|js|ts|tsx|jsx|py|java|c|cpp|h|hpp|cs|go|rs|php|rb|sh|bat|ps1|yaml|yml)$/i;
const isTextFile = (file: File) =>
  TEXT_EXTENSIONS.test(file.name) || file.type.startsWith('text/') || file.type === 'application/json';

interface UseFlowFileDropDeps extends FlowHookDeps {
  closeContextMenu: () => void;
}

type DroppedMediaFile = {
  file: File;
  id: number;
  kind: string;
  name: string;
};

function readFileAsText(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function getFileKind(file: File) {
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  return 'image';
}

function fallbackFileName(file: File, kind: string, id: number) {
  if (file.name) return file.name;
  const ext = file.type.split('/')[1] || kind;
  return `${kind}_${id}.${ext}`;
}

function isStartIoNode(node: FlowNodeType | undefined, edges: { target: string }[]) {
  return Boolean(node && node.type === 'io' && !edges.some((edge) => edge.target === node.id));
}

function getTopNodeAtPosition(nodes: FlowNodeType[], position: { x: number; y: number }) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  for (const node of [...nodes].reverse()) {
    const rect = getNodeRenderRect(node, nodeMap);
    const isInside =
      position.x >= rect.x &&
      position.x <= rect.x + rect.width &&
      position.y >= rect.y &&
      position.y <= rect.y + rect.height;
    if (isInside) return node;
  }
  return undefined;
}

function getAssetDropTarget(event: DragEvent, nodes: FlowNodeType[], position: { x: number; y: number }) {
  if (event.target instanceof Element) {
    const nodeElement = event.target.closest<HTMLElement>('.react-flow__node');
    const domNodeId = nodeElement?.dataset.id;
    if (domNodeId) {
      const domNode = nodes.find((node) => node.id === domNodeId);
      if (domNode && domNode.type !== 'group') return domNode;
    }
  }
  return getTopNodeAtPosition(nodes, position);
}

function computeAiReferenceIoPosition(nodes: FlowNodeType[], targetNode: FlowNodeType) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const targetRect = getNodeRenderRect(targetNode, nodeMap);
  const candidate = { x: targetRect.x - 340, y: targetRect.y };
  const existingRects = nodes.map((node) => getNodeRenderRect(node, nodeMap));
  while (existingRects.some((rect) => Math.abs(rect.x - candidate.x) < 24 && Math.abs(rect.y - candidate.y) < 24)) {
    candidate.y += 180;
  }
  return candidate;
}

function selectSingleNode(state: ReturnType<typeof useWorkflowStore.getState>, nodeId: string) {
  state.onNodesChange([
    ...state.nodes
      .filter((node) => node.selected && node.id !== nodeId)
      .map(({ id }) => ({ type: 'select' as const, id, selected: false })),
    { type: 'select', id: nodeId, selected: true },
  ]);
  state.selectNode(nodeId);
}

function uploadDroppedMediaFile(mediaFile: DroppedMediaFile) {
  uploadFile(mediaFile.file)
    .then((result) => {
      if (result.success && result.url) {
        saveUploadedIoFile(mediaFile.id, result.url, result.fileName || mediaFile.name);
        window.dispatchEvent(new Event('workflow:assets-updated'));
      }
    })
    .catch(() => {
      // Keep the local raw-store object URL usable for the current session.
    });
}

function getIoImageDropTarget(event: DragEvent, sourceNodeId: string, type: 'own' | 'own-text' | 'upstream') {
  const element = event.target;
  if (!(element instanceof Element)) return null;
  if (element.matches('.react-flow__pane')) return { type: 'canvas' as const };

  const aiCard = element.closest<HTMLElement>('.react-flow__node-ai');
  const aiNodeId = aiCard?.dataset.id;
  if (aiNodeId && aiNodeId !== sourceNodeId) {
    return { type: 'ai' as const, nodeId: aiNodeId };
  }

  const card = element.closest<HTMLElement>('.react-flow__node-io');
  const nodeId = card?.dataset.id;
  if (!nodeId || !card.querySelector('[data-io-image-drop-enabled]')) return null;
  const index = element.closest<HTMLElement>('[data-io-file-index]')?.dataset.ioFileIndex;
  if (nodeId === sourceNodeId && (type !== 'own' || index === undefined)) return null;
  return { type: 'io' as const, nodeId, beforeIndex: index === undefined ? undefined : Number(index) };
}

export function useFlowFileDrop({ store, reactFlow, closeContextMenu }: UseFlowFileDropDeps) {
  const addFilesToCanvas = useCallback(
    (files: File[], position: { x: number; y: number }) => {
      const acceptedFiles = files.filter((file) => {
        const droppedNodeType = getDroppedFileNodeType(file);
        return droppedNodeType === 'io' && !FLOW_DISABLED_NEW_NODE_TYPES.has(droppedNodeType);
      });
      if (acceptedFiles.length === 0) return;

      const dropTarget = getTopNodeAtPosition(store.nodes as FlowNodeType[], position);
      const targetNodeId =
        isStartIoNode(dropTarget, store.edges) && dropTarget
          ? dropTarget.id
          : store.addNode('io', getCenteredPosition('io', position), buildDefaultData('io'));

      void (async () => {
        const textParts: string[] = [];
        const mediaFiles: DroppedMediaFile[] = [];
        const thumbnails: Record<number, string> = {};
        for (const file of acceptedFiles) {
          if (isTextFile(file)) {
            const text = await readFileAsText(file);
            textParts.push(`[${file.name || '未命名文本'}]\n${text}`);
            continue;
          }

          const kind = getFileKind(file);
          const base64 = await readFileAsDataUrl(file);
          const id = fileRawStore.add(file, file.name, base64);
          const displayName = fallbackFileName(file, kind, id);

          // Generate thumbnail for images (aligned with IoStylePanel)
          if (kind === 'image') {
            const thumb = await createThumbnailFromBlob(file).catch(() => '');
            if (thumb) thumbnails[id] = thumb;
          }

          mediaFiles.push({ file, id, kind, name: displayName });
        }

        const latestState = useWorkflowStore.getState();
        const node = latestState.nodes.find((item) => item.id === targetNodeId);
        const currentData = (node?.data || {}) as Record<string, unknown>;
        const currentText = String(currentData.text || '');
        if (!node) return;
        const currentFiles = readIoNodeFiles(currentData);
        const addedFiles = mediaFiles.map((file, index) => ({
          index: currentFiles.length + index,
          id: file.id,
          kind: file.kind,
          name: file.name,
          content: '',
          src: fileRawStore.getObjectUrl(file.id) || '',
          thumbnail: thumbnails[file.id],
        }));

        latestState.updateNodeData(targetNodeId, {
          text: [...(currentText ? [currentText] : []), ...textParts].join('\n'),
          ...(addedFiles.length ? buildIoFilePatch([...currentFiles, ...addedFiles]) : {}),
        });
        latestState.selectNode(targetNodeId);

        for (const mediaFile of mediaFiles) {
          uploadDroppedMediaFile(mediaFile);
        }
      })();
    },
    [store],
  );

  const onDragOver = useCallback((event: DragEvent) => {
    const image = getIoImageDrag(event.dataTransfer);
    if (image) {
      event.preventDefault();
      const target = getIoImageDropTarget(event, image.nodeId, image.type);
      const sameDocument = useWorkflowStore.getState().activeDocumentId === image.documentId;
      const isMove = image.type === 'own' || image.type === 'own-text';
      event.dataTransfer.dropEffect = target && sameDocument ? (isMove ? 'move' : 'copy') : 'none';
      return;
    }
    if (event.dataTransfer.types.includes(ASSET_DRAG_MIME)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = event.dataTransfer.types.includes('Files') ? 'copy' : 'move';
  }, []);

  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      const nodeType = event.dataTransfer.getData('application/reactflow');
      const position = reactFlow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      const image = getIoImageDrag(event.dataTransfer);
      if (image) {
        endIoImageDrag();
        const state = useWorkflowStore.getState();
        const destination = getIoImageDropTarget(event, image.nodeId, image.type);
        if (!destination || state.activeDocumentId !== image.documentId) return;

        const targetPosition = getCenteredPosition('io', position);
        const targetNode =
          destination.type === 'io' ? findEditableIoNode(destination.nodeId, state.nodes, state.edges) : undefined;
        if (destination.type === 'io' && !targetNode) return;
        const targetAiNode =
          destination.type === 'ai'
            ? (state.nodes.find((node) => node.id === destination.nodeId && node.type === 'ai') as
                | FlowNodeType
                | undefined)
            : undefined;
        if (destination.type === 'ai' && !targetAiNode) return;

        const draggedKind =
          image.type === 'own' ? image.kind || 'image' : image.type === 'own-text' ? 'text' : image.kind || 'image';
        const before =
          targetNode && destination.type === 'io' && destination.beforeIndex !== undefined
            ? readIoNodeFiles(targetNode.data).find(
                (file) => file.index === destination.beforeIndex && file.kind === draggedKind,
              )
            : undefined;

        if (image.type === 'own') {
          if (destination.type === 'canvas') {
            state.editIoImage(image.nodeId, image.file, { type: 'move', position: targetPosition });
          } else if (destination.type === 'ai' && targetAiNode) {
            const ioPosition = computeAiReferenceIoPosition(state.nodes as FlowNodeType[], targetAiNode);
            state.editIoImage(image.nodeId, image.file, { type: 'move', position: ioPosition });
            const latest = useWorkflowStore.getState();
            const createdNode = latest.nodes.find((node) => node.selected && node.type === 'io');
            if (createdNode) latest.addEdge(createdNode.id, 'result', targetAiNode.id, 'input');
          } else if (destination.type === 'io' && destination.nodeId !== image.nodeId) {
            state.editIoImage(image.nodeId, image.file, { type: 'transfer', targetNodeId: destination.nodeId, before });
          } else if (before) {
            state.editIoImage(image.nodeId, image.file, { type: 'reorder', target: before });
          }
          return;
        }

        if (image.type === 'own-text') {
          const sourceEditable = findEditableIoNode(image.nodeId, state.nodes, state.edges);
          if (!sourceEditable) return;
          if (destination.type === 'canvas') {
            state.updateNodeData(image.nodeId, { text: '' });
            const createdId = useWorkflowStore.getState().addNode('io', targetPosition, {
              ...buildDefaultData('io'),
              text: image.text,
            });
            if (createdId) selectSingleNode(useWorkflowStore.getState(), createdId);
          } else if (destination.type === 'ai' && targetAiNode) {
            const ioPosition = computeAiReferenceIoPosition(state.nodes as FlowNodeType[], targetAiNode);
            state.updateNodeData(image.nodeId, { text: '' });
            const latest = useWorkflowStore.getState();
            const createdId = latest.addNode('io', ioPosition, {
              ...buildDefaultData('io'),
              text: image.text,
            });
            if (createdId) {
              latest.addEdge(createdId, 'result', targetAiNode.id, 'input');
              selectSingleNode(useWorkflowStore.getState(), createdId);
            }
          } else if (destination.type === 'io' && targetNode && destination.nodeId !== image.nodeId) {
            const currentText = typeof targetNode.data?.text === 'string' ? targetNode.data.text : '';
            state.updateNodeData(image.nodeId, { text: '' });
            useWorkflowStore.getState().updateNodeData(targetNode.id, {
              text: [currentText, image.text].filter(Boolean).join('\n'),
            });
            selectSingleNode(useWorkflowStore.getState(), targetNode.id);
          }
          return;
        }

        if (draggedKind === 'text') {
          if (destination.type === 'canvas') {
            const createdId = state.addNode('io', targetPosition, {
              ...buildDefaultData('io'),
              text: image.src,
            });
            if (createdId) selectSingleNode(useWorkflowStore.getState(), createdId);
          } else if (destination.type === 'ai' && targetAiNode) {
            const ioPosition = computeAiReferenceIoPosition(state.nodes as FlowNodeType[], targetAiNode);
            const createdId = state.addNode('io', ioPosition, {
              ...buildDefaultData('io'),
              text: image.src,
            });
            if (createdId) {
              state.addEdge(createdId, 'result', targetAiNode.id, 'input');
              selectSingleNode(useWorkflowStore.getState(), createdId);
            }
          } else if (destination.type === 'io' && targetNode) {
            const currentText = typeof targetNode.data?.text === 'string' ? targetNode.data.text : '';
            state.updateNodeData(targetNode.id, {
              text: [currentText, image.src].filter(Boolean).join('\n'),
            });
            selectSingleNode(useWorkflowStore.getState(), targetNode.id);
          }
          return;
        }

        const placeMedia = (id: number, src: string, name: string) => {
          const current = useWorkflowStore.getState();
          if (
            current.activeDocumentId !== image.documentId ||
            !current.nodes.some((node) => node.id === image.nodeId) ||
            isNodeLockedWithAncestors(image.nodeId, current.nodes)
          )
            return false;
          const file = { index: 0, id, kind: draggedKind, name, content: src, src };
          if (destination.type === 'canvas') {
            const createdId = current.addNode('io', targetPosition, buildIoFilePatch([file]));
            if (createdId) selectSingleNode(useWorkflowStore.getState(), createdId);
          } else if (destination.type === 'ai' && targetAiNode) {
            const latestAi = current.nodes.find((node) => node.id === targetAiNode.id && node.type === 'ai') as
              | FlowNodeType
              | undefined;
            if (!latestAi) return false;
            const ioPosition = computeAiReferenceIoPosition(current.nodes as FlowNodeType[], latestAi);
            const createdId = current.addNode('io', ioPosition, buildIoFilePatch([file]));
            if (createdId) {
              current.addEdge(createdId, 'result', latestAi.id, 'input');
              selectSingleNode(useWorkflowStore.getState(), createdId);
            }
          } else if (destination.type === 'io') {
            const target = findEditableIoNode(destination.nodeId, current.nodes, current.edges);
            if (!target) return false;
            current.updateNodeData(target.id, insertIoNodeFile(target.data, file, before));
          }
          return true;
        };

        const resolvedPromise =
          draggedKind === 'image' ? resolveWorkflowMediaUrl(image.src) : Promise.resolve(image.src);
        void resolvedPromise
          .then((url) => placeMedia(fileRawStore.reserveId(), url, imageFileNameFromUrl(url)))
          .catch(console.warn);
        return;
      }

      const assetRaw = event.dataTransfer.getData(ASSET_DRAG_MIME);
      if (assetRaw) {
        try {
          const asset = JSON.parse(assetRaw) as DraggedLibraryAsset;
          if (asset?.url) {
            const state = useWorkflowStore.getState();
            const dropTarget = getAssetDropTarget(event, state.nodes as FlowNodeType[], position);
            const editableIo =
              dropTarget?.type === 'io' ? findEditableIoNode(dropTarget.id, state.nodes, state.edges) : undefined;

            if (asset.type === 'text' || asset.type === 'data') {
              const documentId = state.activeDocumentId;
              void fetch(asset.url)
                .then((response) => (response.ok ? response.text() : ''))
                .then((textContent) => {
                  const latest = useWorkflowStore.getState();
                  if (latest.activeDocumentId !== documentId) return;
                  const latestTarget = dropTarget
                    ? (latest.nodes.find((node) => node.id === dropTarget.id) as FlowNodeType | undefined)
                    : undefined;
                  const latestEditableIo =
                    latestTarget?.type === 'io'
                      ? findEditableIoNode(latestTarget.id, latest.nodes, latest.edges)
                      : undefined;
                  if (latestTarget?.type === 'ai') {
                    const ioPosition = computeAiReferenceIoPosition(latest.nodes as FlowNodeType[], latestTarget);
                    const createdId = latest.addNode('io', ioPosition, {
                      ...buildDefaultData('io'),
                      text: textContent,
                    });
                    if (createdId) {
                      latest.addEdge(createdId, 'result', latestTarget.id, 'input');
                      selectSingleNode(useWorkflowStore.getState(), createdId);
                    }
                  } else if (latestEditableIo) {
                    const currentText =
                      typeof latestEditableIo.data?.text === 'string' ? latestEditableIo.data.text : '';
                    latest.updateNodeData(latestEditableIo.id, {
                      text: [currentText, textContent].filter(Boolean).join('\n'),
                    });
                    selectSingleNode(useWorkflowStore.getState(), latestEditableIo.id);
                  } else {
                    const createdId = latest.addNode('io', getCenteredPosition('io', position), {
                      ...buildDefaultData('io'),
                      text: textContent,
                    });
                    if (createdId) selectSingleNode(useWorkflowStore.getState(), createdId);
                  }
                })
                .catch(() => {
                  // Ignore transient text asset read errors
                });
              return;
            }

            const kind = asset.type === 'video' || asset.type === 'audio' ? asset.type : 'image';
            const newFile = {
              index: 0,
              id: fileRawStore.reserveId(),
              kind,
              name: asset.name || imageFileNameFromUrl(asset.url),
              content: asset.url,
              src: asset.url,
              thumbnail: asset.thumbnailUrl || undefined,
            };
            if (dropTarget?.type === 'ai') {
              const ioPosition = computeAiReferenceIoPosition(state.nodes as FlowNodeType[], dropTarget);
              const createdId = state.addNode('io', ioPosition, buildIoFilePatch([newFile]));
              if (createdId) {
                state.addEdge(createdId, 'result', dropTarget.id, 'input');
                selectSingleNode(useWorkflowStore.getState(), createdId);
              }
            } else if (editableIo) {
              state.updateNodeData(editableIo.id, insertIoNodeFile(editableIo.data, newFile));
              selectSingleNode(useWorkflowStore.getState(), editableIo.id);
            } else {
              const createdId = state.addNode('io', getCenteredPosition('io', position), buildIoFilePatch([newFile]));
              if (createdId) selectSingleNode(useWorkflowStore.getState(), createdId);
            }
          }
        } catch {
          // Ignore malformed asset drag payloads
        }
        return;
      }

      if (nodeType && !FLOW_DISABLED_NEW_NODE_TYPES.has(nodeType)) {
        store.addNode(nodeType, position, buildDefaultData(nodeType));
        return;
      }

      if (nodeType && FLOW_DISABLED_NEW_NODE_TYPES.has(nodeType)) {
        closeContextMenu();
        return;
      }

      const files = Array.from(event.dataTransfer.files || []);
      if (files.length === 0) return;

      addFilesToCanvas(files, position);
    },
    [addFilesToCanvas, closeContextMenu, reactFlow, store],
  );

  return {
    addFilesToCanvas,
    onDragOver,
    onDrop,
  };
}
