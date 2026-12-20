import type { Node as FlowNodeType } from '@xyflow/react';
import { type DragEvent, useCallback, useEffect, useState } from 'react';
import { addIoFiles } from '@/domains/workflow/lib/addIoFiles';
import { imageFileNameFromUrl, resolveWorkflowMediaUrl } from '@/domains/workflow/lib/ioImageFiles';
import { buildIoFilePatch, findEditableIoNode } from '@/domains/workflow/lib/ioNodeFiles';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { ASSET_DRAG_MIME, type DraggedLibraryAsset } from '../asset-library/assetDrag';
import { getNodeRenderRect } from '../flowCanvasClipboard';
import { buildDefaultData } from '../flowCanvasHelpers';
import { fileRawStore } from '../nodes/io/fileRawStore';
import { endIoImageDrag, getIoImageDrag } from '../nodes/io/ioImageDrag';

export function useAiPanelDrop(nodeId: string | undefined) {
  const [panelDropActive, setPanelDropActive] = useState(false);

  useEffect(() => {
    setPanelDropActive(false);
  }, [nodeId]);

  const isSupportedPanelDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    const types = event.dataTransfer.types;
    return Boolean(getIoImageDrag(event.dataTransfer) || types.includes(ASSET_DRAG_MIME) || types.includes('Files'));
  }, []);

  const handlePanelDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!nodeId || !isSupportedPanelDrop(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const draggedItem = getIoImageDrag(event.dataTransfer);
      event.dataTransfer.dropEffect =
        draggedItem && (draggedItem.type === 'own' || draggedItem.type === 'own-text') ? 'move' : 'copy';
      setPanelDropActive(true);
    },
    [isSupportedPanelDrop, nodeId],
  );

  const handlePanelDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
      setPanelDropActive(false);
    }
  }, []);

  const handlePanelDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!nodeId || !isSupportedPanelDrop(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setPanelDropActive(false);

      const computeReferencePosition = (currentNodes: FlowNodeType[], targetNode: FlowNodeType) => {
        const nodeMap = new Map(currentNodes.map((node) => [node.id, node]));
        const targetRect = getNodeRenderRect(targetNode, nodeMap);
        const candidate = { x: targetRect.x - 340, y: targetRect.y };
        const existingRects = currentNodes.map((node) => getNodeRenderRect(node, nodeMap));
        while (
          existingRects.some((rect) => Math.abs(rect.x - candidate.x) < 24 && Math.abs(rect.y - candidate.y) < 24)
        ) {
          candidate.y += 180;
        }
        return candidate;
      };

      const keepAiSelected = () => {
        const latest = useWorkflowStore.getState();
        latest.onNodesChange(latest.nodes.map(({ id }) => ({ type: 'select' as const, id, selected: id === nodeId })));
        latest.selectNode(nodeId);
      };

      const state = useWorkflowStore.getState();
      const targetAi = state.nodes.find((node) => node.id === nodeId && node.type === 'ai') as FlowNodeType | undefined;
      if (!targetAi) return;

      const draggedItem = getIoImageDrag(event.dataTransfer);
      if (draggedItem) {
        endIoImageDrag();
        if (draggedItem.documentId !== state.activeDocumentId) return;
        const ioPosition = computeReferencePosition(state.nodes as FlowNodeType[], targetAi);
        if (draggedItem.type === 'own') {
          state.editIoImage(draggedItem.nodeId, draggedItem.file, { type: 'move', position: ioPosition });
          const latest = useWorkflowStore.getState();
          const created = latest.nodes.find((node) => node.selected && node.type === 'io');
          if (created) latest.addEdge(created.id, 'result', nodeId, 'input');
          keepAiSelected();
          return;
        }
        if (draggedItem.type === 'own-text') {
          const sourceEditable = findEditableIoNode(draggedItem.nodeId, state.nodes, state.edges);
          if (!sourceEditable) return;
          state.updateNodeData(draggedItem.nodeId, { text: '' });
          const latest = useWorkflowStore.getState();
          const createdId = latest.addNode('io', ioPosition, {
            ...buildDefaultData('io'),
            text: draggedItem.text,
          });
          if (createdId) latest.addEdge(createdId, 'result', nodeId, 'input');
          keepAiSelected();
          return;
        }
        const draggedKind = draggedItem.kind || 'image';
        if (draggedKind === 'text') {
          const createdId = state.addNode('io', ioPosition, {
            ...buildDefaultData('io'),
            text: draggedItem.src,
          });
          if (createdId) state.addEdge(createdId, 'result', nodeId, 'input');
          keepAiSelected();
          return;
        }
        const documentId = state.activeDocumentId;
        const resolvePromise =
          draggedKind === 'image' ? resolveWorkflowMediaUrl(draggedItem.src) : Promise.resolve(draggedItem.src);
        void resolvePromise
          .then((url) => {
            const latest = useWorkflowStore.getState();
            if (latest.activeDocumentId !== documentId) return;
            const latestAi = latest.nodes.find((node) => node.id === nodeId && node.type === 'ai') as
              | FlowNodeType
              | undefined;
            if (!latestAi) return;
            const nextPos = computeReferencePosition(latest.nodes as FlowNodeType[], latestAi);
            const file = {
              index: 0,
              id: fileRawStore.reserveId(),
              kind: draggedKind,
              name: imageFileNameFromUrl(url),
              content: url,
              src: url,
            };
            const createdId = latest.addNode('io', nextPos, buildIoFilePatch([file]));
            if (createdId) latest.addEdge(createdId, 'result', nodeId, 'input');
            keepAiSelected();
          })
          .catch(console.warn);
        return;
      }

      const assetRaw = event.dataTransfer.getData(ASSET_DRAG_MIME);
      if (assetRaw) {
        try {
          const asset = JSON.parse(assetRaw) as DraggedLibraryAsset;
          if (!asset?.url) return;
          const ioPosition = computeReferencePosition(state.nodes as FlowNodeType[], targetAi);
          if (asset.type === 'text' || asset.type === 'data') {
            const documentId = state.activeDocumentId;
            void fetch(asset.url)
              .then((response) => (response.ok ? response.text() : ''))
              .then((textContent) => {
                const latest = useWorkflowStore.getState();
                if (latest.activeDocumentId !== documentId) return;
                const createdId = latest.addNode('io', ioPosition, {
                  ...buildDefaultData('io'),
                  text: textContent,
                });
                if (createdId) latest.addEdge(createdId, 'result', nodeId, 'input');
                keepAiSelected();
              })
              .catch(() => {});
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
          const createdId = state.addNode('io', ioPosition, buildIoFilePatch([newFile]));
          if (createdId) state.addEdge(createdId, 'result', nodeId, 'input');
          keepAiSelected();
        } catch {
          // Ignore malformed asset drag payloads
        }
        return;
      }

      const files = Array.from(event.dataTransfer.files || []);
      if (files.length === 0) return;
      const ioPosition = computeReferencePosition(state.nodes as FlowNodeType[], targetAi);
      const createdId = state.addNode('io', ioPosition, buildDefaultData('io'));
      if (createdId) {
        state.addEdge(createdId, 'result', nodeId, 'input');
        keepAiSelected();
        void addIoFiles(createdId, files).catch(console.warn);
      }
    },
    [isSupportedPanelDrop, nodeId],
  );

  return {
    panelDropActive,
    handlePanelDragOver,
    handlePanelDragLeave,
    handlePanelDrop,
  };
}
