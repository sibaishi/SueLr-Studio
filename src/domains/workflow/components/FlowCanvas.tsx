import {
  ConnectionLineType,
  ConnectionMode,
  type EdgeChange,
  type EdgeMouseHandler,
  type Node as FlowNodeType,
  type NodeChange,
  type OnNodeDrag,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { loadCanvasArrangePreferences, type NodeAlignAction } from '@/domains/workflow/lib/canvasLayout';
import {
  GRID_SIZE,
  getExpandedNodeOutputs,
  getNodeDef,
  NODE_REGISTRY,
  PORT_COMPATIBILITY,
} from '@/domains/workflow/lib/constants';
import {
  constrainChildNodeToGroupContent,
  enforceGroupLayout,
  findDropTargetGroup,
  GROUP_COLOR_PRESETS,
  type GroupColorId,
  pushRootNodeOutsideGroupAreas,
  resolveGroupColor,
  resolveGroupColorId,
} from '@/domains/workflow/lib/groupLayout';
import { splitMixedIoNode } from '@/domains/workflow/lib/nodeExtensionActions';
import {
  AI_PRIMARY_MODE_OPTIONS,
  type AiPrimaryMode,
  getNodeVisualMeta,
  resolveAiPrimaryMode,
  resolveIoKind,
} from '@/domains/workflow/lib/nodeModality';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { isNodeLockedWithAncestors } from '@/domains/workflow/lib/store/editorShared';
import { useWorkflowCanvasStore } from '@/domains/workflow/lib/store/selectors';
import { AnimatedSvgEdge } from '@/shared/ui/AnimatedSvgEdge';
import { AnimatedSvgSmoothStepEdge } from '@/shared/ui/AnimatedSvgSmoothStepEdge';
import { NODE_ALIGN_ACTIONS } from './ArrangeLayoutPopover';
import CanvasNavigation from './CanvasNavigation';
import { BATCH_OUTPUT_ID, batchOutputNode, planBatchConnection } from './flowBatchConnection';
import { CanvasContextMenu, CanvasNodeCatalog, ContextMenuButton } from './flowCanvasCatalog';
import { snapNodeBox } from './flowCanvasClipboard';
import { FLOW_DISABLED_NEW_NODE_TYPES, FLOW_NODE_COLORS, FLOW_NODE_TYPES } from './flowCanvasConfig';
import { buildDefaultData, getCenteredPosition } from './flowCanvasHelpers';
import { useFlowClipboard } from './flowCanvasHooks/useFlowClipboard';
import { useFlowConnection } from './flowCanvasHooks/useFlowConnection';
import { useFlowContextMenu } from './flowCanvasHooks/useFlowContextMenu';
import { useFlowEdgeCutting } from './flowCanvasHooks/useFlowEdgeCutting';
import { useFlowFileDrop } from './flowCanvasHooks/useFlowFileDrop';
import { buildFlowCanvasRenderModel } from './flowCanvasRenderModel';
import { isEditableElement } from './flowCanvasText';
import type { EdgeInsertionCandidate } from './flowCanvasTypes';
import {
  buildEdgeInsertionPreviewEdges,
  DEFAULT_WORKFLOW_EDGE_STYLE,
  findEdgeInsertionCandidate,
  getEdgeDataTypeColor,
} from './flowCanvasUiHelpers';
import { GridDots } from './GridDots';
import { GridGlow } from './GridGlow';
import NodeQuickActionBar from './NodeQuickActionBar';
import { WorkflowSelectionToolbar } from './nodes/WorkflowNodeToolbar';
import { isWorkflowModalOpen } from './workflowModalIsolation';
import './nodes/nodeAnimations.css';

interface GridPointerPayload {
  flow: { x: number; y: number };
  screen: { x: number; y: number };
}

interface GridBackdropController {
  onPointerMove: (payload: GridPointerPayload) => void;
}

const FLOW_EDGE_TYPES = {
  animatedSvg: AnimatedSvgEdge,
  animatedSvgSmoothstep: AnimatedSvgSmoothStepEdge,
};
const FLOW_CONNECTION_LINE_STYLE = {
  stroke: 'var(--color-accent)',
  strokeWidth: 2,
};
const FLOW_FIT_VIEW_OPTIONS = {
  padding: 0.26,
  minZoom: 0.35,
  maxZoom: 1,
};
const FLOW_DEFAULT_VIEWPORT = { x: 0, y: 0, zoom: 0.96 };
const FLOW_SNAP_GRID: [number, number] = [GRID_SIZE, GRID_SIZE];
const FLOW_MULTI_SELECTION_KEYS = ['Meta', 'Control', 'Shift'];
const FLOW_PRO_OPTIONS = { hideAttribution: true };

function CanvasGridBackdrop({
  containerWidth,
  containerHeight,
  controllerRef,
}: {
  containerWidth: number;
  containerHeight: number;
  controllerRef: { current: GridBackdropController | null };
}) {
  const [mouseFlowPos, setMouseFlowPos] = useState<{ x: number; y: number } | null>(null);
  const [mouseScreenPos, setMouseScreenPos] = useState<{ x: number; y: number } | null>(null);
  const [fadeOut, setFadeOut] = useState(1);

  useEffect(() => {
    let idleTimer: number | null = null;
    let fadeRaf: number | null = null;
    let moveRaf: number | null = null;
    let pendingPointer: GridPointerPayload | null = null;

    const cancelTimers = () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (fadeRaf !== null) {
        window.cancelAnimationFrame(fadeRaf);
        fadeRaf = null;
      }
      if (moveRaf !== null) {
        window.cancelAnimationFrame(moveRaf);
        moveRaf = null;
      }
    };

    const startFadeOut = () => {
      const fadeStartedAt = performance.now();
      const step = (now: number) => {
        const next = Math.min(1, (now - fadeStartedAt) / 1500);
        setFadeOut(next);
        if (next < 1) {
          fadeRaf = window.requestAnimationFrame(step);
        } else {
          fadeRaf = null;
        }
      };
      fadeRaf = window.requestAnimationFrame(step);
    };

    controllerRef.current = {
      onPointerMove(payload) {
        pendingPointer = payload;
        if (moveRaf === null) {
          moveRaf = window.requestAnimationFrame(() => {
            moveRaf = null;
            if (!pendingPointer) return;
            setMouseFlowPos(pendingPointer.flow);
            setMouseScreenPos(pendingPointer.screen);
            setFadeOut(0);
          });
        }
        if (idleTimer !== null) window.clearTimeout(idleTimer);
        if (fadeRaf !== null) {
          window.cancelAnimationFrame(fadeRaf);
          fadeRaf = null;
        }
        idleTimer = window.setTimeout(() => {
          idleTimer = null;
          startFadeOut();
        }, 5000);
      },
    };

    return () => {
      controllerRef.current = null;
      cancelTimers();
    };
  }, [controllerRef]);

  return (
    <>
      <GridDots
        gap={GRID_SIZE}
        size={1.5}
        hoverSize={2}
        color="var(--color-grid-dot)"
        glowColor="var(--canvas-grid-glow)"
        glowRadius={GRID_SIZE * 4}
        containerWidth={containerWidth}
        containerHeight={containerHeight}
        mouseFlowPos={mouseFlowPos}
        fadeOut={fadeOut}
      />
      <GridGlow
        radius={GRID_SIZE * 4}
        containerWidth={containerWidth}
        containerHeight={containerHeight}
        mouseScreenPos={mouseScreenPos}
        fadeOut={fadeOut}
      />
    </>
  );
}

function isCanvasPointerEvent(event: { currentTarget: HTMLElement; target: EventTarget }) {
  return !isWorkflowModalOpen() && event.target instanceof Node && event.currentTarget.contains(event.target);
}

interface FlowCanvasProps {
  onViewportCenterChange?: (position: { x: number; y: number }) => void;
}

function FlowCanvasInner({ onViewportCenterChange }: FlowCanvasProps) {
  const store = useWorkflowCanvasStore();
  const activeDocumentId = useWorkflowStore((state) => state.activeDocumentId);
  const animatedEdgeType =
    store.edgeStyle === 'smoothstep' ? ('animatedSvgSmoothstep' as const) : ('animatedSvg' as const);
  const reactFlow = useReactFlow();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fittedDocumentIdRef = useRef<string | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [trackpadMode, setTrackpadMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('suelr_canvas_pan_mode') === 'trackpad';
    } catch {
      return false;
    }
  });
  const [edgeInsertionCandidate, setEdgeInsertionCandidate] = useState<EdgeInsertionCandidate | null>(null);
  const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const lastPointerFlowPositionRef = useRef<{ x: number; y: number } | null>(null);
  const gridBackdropRef = useRef<GridBackdropController | null>(null);
  const ctxMenu = useFlowContextMenu({ store, reactFlow, containerRef });

  const reportViewportCenter = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;

    onViewportCenterChange?.(
      reactFlow.screenToFlowPosition({
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      }),
    );
  }, [onViewportCenterChange, reactFlow]);

  useEffect(() => {
    reportViewportCenter();
    window.addEventListener('resize', reportViewportCenter);
    return () => window.removeEventListener('resize', reportViewportCenter);
  }, [reportViewportCenter]);

  useEffect(() => {
    if (!activeDocumentId || store.nodes.length === 0) return;
    if (fittedDocumentIdRef.current === activeDocumentId) return;
    fittedDocumentIdRef.current = activeDocumentId;
    const frameId = window.requestAnimationFrame(() => {
      void reactFlow.fitView(FLOW_FIT_VIEW_OPTIONS);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeDocumentId, reactFlow, store.nodes.length]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return undefined;

    let frameId: number | null = null;
    const observer = new ResizeObserver(() => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }

      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        const rect = container.getBoundingClientRect();
        setContainerSize({ width: rect.width, height: rect.height });
        window.dispatchEvent(new Event('resize'));
        reportViewportCenter();
      });
    });

    observer.observe(container);

    return () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
      observer.disconnect();
    };
  }, [reportViewportCenter]);

  useEffect(() => {
    const handleFocusNode = (event: Event) => {
      const nodeId = (event as CustomEvent<{ nodeId?: string }>).detail?.nodeId;
      if (!nodeId) return;

      const targetNode = reactFlow.getNode(nodeId);
      if (!targetNode) return;

      useWorkflowStore.setState((state) => ({
        nodes: state.nodes.map((node) => ({ ...node, selected: node.id === nodeId })),
        selectedNodeId: nodeId,
      }));

      requestAnimationFrame(() => {
        const bounds = reactFlow.getNodesBounds([nodeId]);
        if (!bounds.width || !bounds.height) return;

        const containerRect = containerRef.current?.getBoundingClientRect();
        const availableWidth = containerRect?.width ? Math.max(containerRect.width - 96, 240) : 960;
        const availableHeight = containerRect?.height ? Math.max(containerRect.height - 160, 220) : 560;
        const fitZoom = Math.min(availableWidth / bounds.width, availableHeight / bounds.height);
        const currentZoom = reactFlow.getZoom();
        const targetZoom = Math.min(Math.max(Math.min(currentZoom, fitZoom), 0.42), 1.08);
        void reactFlow.setCenter(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, {
          zoom: targetZoom,
          duration: 260,
        });
      });
    };

    window.addEventListener('workflow:focus-node', handleFocusNode);
    return () => window.removeEventListener('workflow:focus-node', handleFocusNode);
  }, [reactFlow, store]);

  useEffect(() => {
    const handlePanModeChange = (event: Event) => {
      const mode = (event as CustomEvent<string>).detail;
      setTrackpadMode(mode === 'trackpad');
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === 'suelr_canvas_pan_mode') {
        setTrackpadMode(event.newValue === 'trackpad');
      }
    };
    window.addEventListener('workflow:pan-mode-change', handlePanModeChange);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('workflow:pan-mode-change', handlePanModeChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useEffect(() => {
    const handleOpenNodeCatalog = () => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      store.selectNode(null);
      ctxMenu.openContextMenuAtScreenPoint('pane', {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      });
    };

    window.addEventListener('workflow:open-node-catalog', handleOpenNodeCatalog);
    return () => window.removeEventListener('workflow:open-node-catalog', handleOpenNodeCatalog);
  }, [ctxMenu, store]);

  useEffect(() => {
    const handleFitViewEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ duration?: number; nodeIds?: string[] }>).detail;
      requestAnimationFrame(() => {
        void reactFlow.fitView({
          ...FLOW_FIT_VIEW_OPTIONS,
          duration: detail?.duration ?? 260,
          ...(detail?.nodeIds?.length ? { nodes: detail.nodeIds.map((id) => ({ id })) } : {}),
        });
      });
    };

    window.addEventListener('workflow:fit-view', handleFitViewEvent);
    return () => window.removeEventListener('workflow:fit-view', handleFitViewEvent);
  }, [reactFlow]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isWorkflowModalOpen()) return;
      if (isEditableElement(event.target)) return;

      if (event.key === 'Delete' || event.key === 'Backspace') {
        const selectedNodeIds = store.nodes.filter((node) => node.selected).map((node) => node.id);
        if (selectedNodeIds.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          store.removeNodes(selectedNodeIds);
          return;
        }
      }

      if (event.code === 'Space' && !event.repeat) {
        event.preventDefault();
        setSpaceHeld(true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') setSpaceHeld(false);
    };

    const handleBlur = () => setSpaceHeld(false);

    const closeMenuOnWindowClick = () => {
      if (ctxMenu.wasContextMenuJustOpened()) return;
      ctxMenu.closeContextMenu();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('click', closeMenuOnWindowClick);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('click', closeMenuOnWindowClick);
    };
  }, [ctxMenu, store]);

  const renderModel = useMemo(
    () =>
      buildFlowCanvasRenderModel({
        nodes: store.nodes as FlowNodeType[],
        edges: store.edges,
      }),
    [store.edges, store.nodes],
  );

  const renderNodes = renderModel.nodes;
  const renderEdges = useMemo(() => {
    const previewEdges = buildEdgeInsertionPreviewEdges(
      edgeInsertionCandidate,
      renderNodes,
      renderModel.edges,
      store.edgeStyle,
    );
    const renderNodeMap = new Map(renderNodes.map((node) => [node.id, node]));
    const selectedIds = new Set(renderNodes.filter((n) => n.selected).map((n) => n.id));
    return [
      ...renderModel.edges.map((edge) => {
        const isConnected = selectedIds.has(edge.source) || selectedIds.has(edge.target);
        if (edge.id === edgeInsertionCandidate?.edgeId) {
          return {
            ...edge,
            animated: false,
            ...(isConnected
              ? {
                  type: animatedEdgeType,
                  data: { ...(edge.data || {}), flow: true, color: getEdgeDataTypeColor(edge, renderNodeMap) },
                }
              : {}),
            className: [edge.className, 'workflow-edge-insertion-target'].filter(Boolean).join(' '),
            style: { ...(edge.style || {}), stroke: getEdgeDataTypeColor(edge, renderNodeMap), strokeWidth: 2 },
          };
        }
        if (!isConnected) {
          return {
            ...edge,
            type: store.edgeStyle === 'smoothstep' ? 'smoothstep' : 'default',
            animated: false,
            ...(store.edgeStyle === 'smoothstep' ? { pathOptions: { borderRadius: 15 } } : {}),
          };
        }
        const typeColor = getEdgeDataTypeColor(edge, renderNodeMap);
        return {
          ...edge,
          type: animatedEdgeType,
          data: { ...(edge.data || {}), flow: true, color: typeColor },
          style: { ...(edge.style || {}), stroke: typeColor },
        };
      }),
      ...previewEdges,
    ];
  }, [edgeInsertionCandidate, renderModel.edges, renderNodes, store.edgeStyle]);

  const edgeCut = useFlowEdgeCutting({
    store,
    reactFlow,
    closeContextMenu: ctxMenu.closeContextMenu,
    renderEdges: renderModel.edges,
    renderNodes,
  });

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      store.onNodesChange(changes.filter((change) => !('id' in change) || change.id !== BATCH_OUTPUT_ID));
    },
    [store],
  );

  const onNodeDrag = useCallback<OnNodeDrag>(
    (_, node) => {
      if (isNodeLockedWithAncestors(node.id, store.nodes)) {
        setEdgeInsertionCandidate(null);
        setDropTargetGroupId((prev) => (prev === null ? prev : null));
        return;
      }

      const targetGroup = findDropTargetGroup(node as FlowNodeType, renderNodes);
      setDropTargetGroupId((prev) => (prev === targetGroup ? prev : targetGroup));

      if (targetGroup) {
        setEdgeInsertionCandidate(null);
        return;
      }

      const candidate = findEdgeInsertionCandidate(node as FlowNodeType, renderNodes, renderModel.edges);
      setEdgeInsertionCandidate(candidate ? { edgeId: candidate.id, node: node as FlowNodeType } : null);
    },
    [renderModel.edges, renderNodes, store.nodes],
  );

  const onNodeDragStop = useCallback<OnNodeDrag>(
    (_, node, draggedNodes) => {
      setDropTargetGroupId(null);

      if (isNodeLockedWithAncestors(node.id, store.nodes)) {
        setEdgeInsertionCandidate(null);
        return;
      }

      const targetGroupId = findDropTargetGroup(node as FlowNodeType, renderNodes);
      if (targetGroupId) {
        setEdgeInsertionCandidate(null);
        const draggedList = draggedNodes?.length ? draggedNodes : [node];
        const draggedRootIds = draggedList
          .filter(
            (item) =>
              item.type !== 'group' &&
              !(item as FlowNodeType & { parentId?: string }).parentId &&
              !isNodeLockedWithAncestors(item.id, store.nodes),
          )
          .map((item) => item.id);
        if (draggedRootIds.length > 0) {
          store.adoptNodesIntoGroup(draggedRootIds, targetGroupId);
          return;
        }
      }

      const corrected = pushRootNodeOutsideGroupAreas(node as FlowNodeType, renderNodes);
      let snapped = store.snapToGridEnabled ? snapNodeBox(corrected as FlowNodeType) : corrected;
      const parentId = (snapped as FlowNodeType & { parentId?: string }).parentId;
      if (parentId) {
        const parentNode = renderNodes.find((item) => item.id === parentId);
        if (parentNode?.type === 'group') {
          snapped = constrainChildNodeToGroupContent(snapped as FlowNodeType, parentNode);
        }
      }
      useWorkflowStore.setState((state) => ({
        nodes: enforceGroupLayout(
          state.nodes.map((item) =>
            item.id === node.id
              ? {
                  ...item,
                  position: snapped.position,
                  width: snapped.width,
                  height: snapped.height,
                }
              : item,
          ),
        ),
        hasUnsavedChanges: true,
      }));

      const candidate = findEdgeInsertionCandidate(snapped as FlowNodeType, renderNodes, renderModel.edges);
      const edgeId = candidate?.id || edgeInsertionCandidate?.edgeId;
      setEdgeInsertionCandidate(null);
      if (edgeId) {
        store.insertNodeOnEdge(node.id, edgeId);
      }
    },
    [edgeInsertionCandidate?.edgeId, renderModel.edges, renderNodes, store],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      store.onEdgesChange(changes);
    },
    [store],
  );

  const onEdgeDoubleClick = useCallback<EdgeMouseHandler>(
    (event, edge) => {
      event.preventDefault();
      event.stopPropagation();

      if (!edge.data?.collapsedGroupPreview) store.removeEdge(edge.id);
    },
    [store],
  );

  const connection = useFlowConnection({
    store,
    reactFlow,
    openContextMenuAtPoint: ctxMenu.openContextMenuAtPoint,
    renderNodeMap: renderModel.nodeMap,
  });

  const onNodeClick = useCallback(
    (event: ReactMouseEvent, node: { id: string }) => {
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
        if (node.id !== BATCH_OUTPUT_ID) store.selectNode(node.id);
      } else {
        if (node.id !== BATCH_OUTPUT_ID) store.selectNode(node.id);
      }
      ctxMenu.closeContextMenu();
    },
    [ctxMenu, store],
  );

  const onPaneClick = useCallback(() => {
    if (ctxMenu.wasContextMenuJustOpened()) return;
    store.selectNode(null);
    ctxMenu.closeContextMenu();
  }, [ctxMenu, store]);

  const updateLastPointerFlowPosition = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      // React portals bubble through the node tree even though the overlay is outside the canvas DOM.
      if (!isCanvasPointerEvent(event)) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;

      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      ) {
        return;
      }

      const pos = reactFlow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      lastPointerFlowPositionRef.current = pos;
      gridBackdropRef.current?.onPointerMove({
        flow: pos,
        screen: { x: event.clientX - rect.left, y: event.clientY - rect.top },
      });
    },
    [reactFlow],
  );

  const fileDrop = useFlowFileDrop({ store, reactFlow, closeContextMenu: ctxMenu.closeContextMenu });
  const contextNodeIds = useMemo(() => {
    if (!ctxMenu.contextMenu) return [];
    if (ctxMenu.contextMenu.selectedNodeIds?.length) return ctxMenu.contextMenu.selectedNodeIds;
    return ctxMenu.contextMenu.nodeId ? [ctxMenu.contextMenu.nodeId] : [];
  }, [ctxMenu.contextMenu, store.nodes, store.edges]);

  const selectedNodeIds = useMemo(
    () => store.nodes.filter((node) => node.selected).map((node) => node.id),
    [store.nodes],
  );

  const contextNodes = useMemo(
    () => contextNodeIds.map((nodeId) => store.nodes.find((item) => item.id === nodeId)).filter(Boolean),
    [contextNodeIds, store.nodes],
  );

  const hasMultipleContextNodes = contextNodes.length > 1;
  const hasSingleGroupContextNode = contextNodes.length === 1 && contextNodes[0]?.type === 'group';
  const hasSingleChildContextNode =
    contextNodes.length === 1 && Boolean((contextNodes[0] as FlowNodeType & { parentId?: string })?.parentId);
  const hasAnyChildContextNode = contextNodes.some((node) =>
    Boolean((node as FlowNodeType & { parentId?: string })?.parentId),
  );
  const canDetachSingleContextNode = contextNodes.length === 1 && contextNodes[0]?.type !== 'group';
  const canRunToSingleContextNode = (() => {
    if (contextNodes.length !== 1) return false;
    const node = contextNodes[0];
    if (!node || node.type === 'group') return false;
    const def = getNodeDef(node.type || '');
    return Boolean(def && ((def.inputs?.length || 0) > 0 || (def.maxInputs || 0) > 0));
  })();
  const canCreateGroup = hasMultipleContextNodes && contextNodes.every((node) => node?.type !== 'group');
  const allContextNodesDisabled =
    contextNodes.length > 0 && contextNodes.every((node) => Boolean(node?.data?.disabled));
  const allContextNodesLocked = contextNodes.length > 0 && contextNodes.every((node) => Boolean(node?.data?.locked));
  const getViewportCenterFlowPosition = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };

    return reactFlow.screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
  }, [reactFlow]);

  const clipboard = useFlowClipboard({
    store,
    reactFlow,
    closeContextMenu: ctxMenu.closeContextMenu,
    contextMenu: ctxMenu.contextMenu,
    contextNodeIds,
    selectedNodeIds,
    renderNodes,
    lastPointerFlowPositionRef,
    getViewportCenterFlowPosition,
    addFilesToCanvas: fileDrop.addFilesToCanvas,
  });

  const deleteContextNode = useCallback(() => {
    if (!ctxMenu.contextMenu?.nodeId) return;
    store.removeNode(ctxMenu.contextMenu.nodeId);
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, ctxMenu.contextMenu?.nodeId, store]);

  const detachContextNodeFromChain = useCallback(() => {
    if (!ctxMenu.contextMenu?.nodeId) return;
    store.detachNodeFromChain(ctxMenu.contextMenu.nodeId);
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, ctxMenu.contextMenu?.nodeId, store]);

  const runToContextNode = useCallback(() => {
    if (!ctxMenu.contextMenu?.nodeId) return;
    void store.executeWorkflowToNode(ctxMenu.contextMenu.nodeId);
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, ctxMenu.contextMenu?.nodeId, store]);

  const createGroupFromContextNodes = useCallback(() => {
    if (contextNodeIds.length < 2) return;
    store.createNodeGroup(contextNodeIds);
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, contextNodeIds, store]);

  const ungroupContextNodes = useCallback(() => {
    if (contextNodeIds.length === 0) return;
    store.ungroupNodes(contextNodeIds);
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, contextNodeIds, store]);

  const deleteContextNodes = useCallback(() => {
    if (contextNodeIds.length === 0) return;
    store.removeNodes(contextNodeIds);
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, contextNodeIds, store]);

  const releaseContextNodesFromGroup = useCallback(() => {
    if (contextNodeIds.length === 0) return;
    store.releaseNodesFromGroup(contextNodeIds);
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, contextNodeIds, store]);

  const setContextNodesDisabled = useCallback(
    (disabled: boolean) => {
      if (contextNodeIds.length === 0) return;
      store.toggleNodesDisabled(contextNodeIds, disabled);
      ctxMenu.closeContextMenu();
    },
    [ctxMenu.closeContextMenu, contextNodeIds, store],
  );

  const setContextNodesLocked = useCallback(
    (locked: boolean) => {
      if (contextNodeIds.length === 0) return;
      store.toggleNodesLocked(contextNodeIds, locked);
      ctxMenu.closeContextMenu();
    },
    [ctxMenu.closeContextMenu, contextNodeIds, store],
  );

  const switchContextAiMode = useCallback(
    (targetMode: AiPrimaryMode) => {
      const nodeId = ctxMenu.contextMenu?.nodeId;
      if (!nodeId) return;
      const state = useWorkflowStore.getState();
      const targetNode = state.nodes.find((n) => n.id === nodeId && n.type === 'ai');
      if (!targetNode) return;
      const data = (targetNode.data || {}) as Record<string, unknown>;
      const prevPrimary = resolveAiPrimaryMode(data);
      const savedMap =
        data._modeModels && typeof data._modeModels === 'object' && !Array.isArray(data._modeModels)
          ? { ...(data._modeModels as Record<string, string>) }
          : {};
      if (prevPrimary && typeof data.model === 'string' && data.model.trim()) {
        savedMap[prevPrimary] = data.model.trim();
      }
      const bucket =
        targetMode === 'image'
          ? [...(state.availableModels.image || []), ...(state.availableModels.midjourney || [])]
          : state.availableModels[targetMode] || [];
      const remembered = savedMap[targetMode];
      const matched =
        (remembered && bucket.find((m) => m.value === remembered || m.modelId === remembered)) || bucket[0];
      const isMj = matched && (state.availableModels.midjourney || []).some((m) => m.value === matched.value);
      store.updateNodeData(nodeId, {
        mode: isMj ? 'midjourney' : targetMode,
        model: matched?.value || '',
        _modeModels: savedMap,
      });
      ctxMenu.closeContextMenu();
    },
    [ctxMenu, store],
  );

  const resetContextIoKind = useCallback(() => {
    const nodeId = ctxMenu.contextMenu?.nodeId;
    if (!nodeId) return;
    store.updateNodeData(nodeId, {
      ioKind: undefined,
      text: '',
      content: [],
      _fileIds: [],
      _fileKinds: [],
      _fileNames: [],
      _fileOrder: [],
      _thumbnails: {},
    });
    ctxMenu.closeContextMenu();
  }, [ctxMenu, store]);

  const splitContextMixedIo = useCallback(() => {
    const nodeId = ctxMenu.contextMenu?.nodeId;
    if (!nodeId) return;
    splitMixedIoNode(nodeId);
    ctxMenu.closeContextMenu();
  }, [ctxMenu]);

  const resetContextNodeSize = useCallback(() => {
    if (!ctxMenu.contextMenu?.nodeId) return;
    store.resetNodeSize(ctxMenu.contextMenu.nodeId);
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, ctxMenu.contextMenu?.nodeId, store]);

  const autoArrangeFromContext = useCallback(() => {
    const prefs = loadCanvasArrangePreferences();
    store.autoArrangeWorkflow({ mode: prefs.mode, scope: 'all' });
    if (prefs.fitViewAfterArrange) {
      requestAnimationFrame(() => {
        void reactFlow.fitView({ ...FLOW_FIT_VIEW_OPTIONS, duration: 280 });
      });
    }
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, reactFlow, store]);

  const arrangeContextSelection = useCallback(() => {
    if (contextNodeIds.length < 2) return;
    const prefs = loadCanvasArrangePreferences();
    store.autoArrangeWorkflow({
      mode: prefs.mode,
      scope: 'selected',
      selectedNodeIds: contextNodeIds,
    });
    if (prefs.fitViewAfterArrange) {
      requestAnimationFrame(() => {
        void reactFlow.fitView({
          ...FLOW_FIT_VIEW_OPTIONS,
          duration: 280,
          nodes: contextNodeIds.map((id) => ({ id })),
        });
      });
    }
    ctxMenu.closeContextMenu();
  }, [contextNodeIds, ctxMenu.closeContextMenu, reactFlow, store]);

  const alignContextNodes = useCallback(
    (action: NodeAlignAction) => {
      if (contextNodeIds.length < 2) return;
      store.alignSelectedNodes(action, contextNodeIds);
    },
    [contextNodeIds, store],
  );

  const arrangeSingleContextGroup = useCallback(() => {
    const groupId = ctxMenu.contextMenu?.nodeId;
    if (!groupId) return;
    const prefs = loadCanvasArrangePreferences();
    store.autoArrangeWorkflow({
      mode: prefs.mode,
      scope: 'selected',
      selectedNodeIds: [groupId],
    });
    ctxMenu.closeContextMenu();
  }, [ctxMenu, store]);

  const fitSingleContextGroup = useCallback(() => {
    const groupId = ctxMenu.contextMenu?.nodeId;
    if (!groupId) return;
    store.fitGroupToContent(groupId);
    ctxMenu.closeContextMenu();
  }, [ctxMenu, store]);

  const setSingleContextGroupColor = useCallback(
    (colorId: GroupColorId) => {
      const groupId = ctxMenu.contextMenu?.nodeId;
      if (!groupId) return;
      store.setGroupColor(groupId, colorId);
    },
    [ctxMenu.contextMenu?.nodeId, store],
  );

  const fitViewFromContext = useCallback(() => {
    void reactFlow.fitView(FLOW_FIT_VIEW_OPTIONS);
    ctxMenu.closeContextMenu();
  }, [ctxMenu.closeContextMenu, reactFlow]);

  const resolveTargetHandle = useCallback((nodeType: string, sourceType?: string) => {
    const def = getNodeDef(nodeType);
    if (!def) return null;
    if (def.maxInputs) return 'item1';

    if (!sourceType) return def.inputs[0]?.id || null;

    const matchingInput = def.inputs.find((input) => {
      const compatibleTargets = PORT_COMPATIBILITY[sourceType];
      return compatibleTargets?.includes(input.type) ?? false;
    });

    return matchingInput?.id || null;
  }, []);

  const resolveSourceHandle = useCallback((nodeType: string, targetType?: string) => {
    const def = getNodeDef(nodeType);
    if (!def) return null;
    const outputs = def.maxOutputs ? getExpandedNodeOutputs(nodeType, buildDefaultData(nodeType)) : def.outputs;

    if (!targetType) return outputs[0]?.id || null;

    const matchingOutput = outputs.find((output) => {
      const compatibleTargets = PORT_COMPATIBILITY[output.type];
      return compatibleTargets?.includes(targetType) ?? false;
    });

    return matchingOutput?.id || null;
  }, []);

  const addNodeFromMenu = useCallback(
    (nodeType: string) => {
      if (!ctxMenu.contextMenu) return;
      if (FLOW_DISABLED_NEW_NODE_TYPES.has(nodeType)) return;

      const position = getCenteredPosition(nodeType, ctxMenu.contextMenu.flowPosition);
      const newNodeId = store.addNode(nodeType, position, buildDefaultData(nodeType));

      if (ctxMenu.contextMenu.kind === 'connect' && ctxMenu.contextMenu.sourceConnection) {
        const pending = ctxMenu.contextMenu.sourceConnection;

        if (pending.handleType === 'source' && pending.batchSourceIds) {
          const state = useWorkflowStore.getState();
          const target = state.nodes.find((node) => node.id === newNodeId);
          const def = getNodeDef(nodeType);
          const handles = def?.maxInputs ? [def.inputs[0]?.id] : def?.inputs.map((input) => input.id);
          for (const handle of handles || []) {
            if (!target || !handle) continue;
            const edges = planBatchConnection(state.nodes, state.edges, newNodeId, handle, pending.batchSourceIds);
            if (!edges.length) continue;
            edges.forEach(connection.commitConnection);
            break;
          }
        } else if (pending.handleType === 'source') {
          const targetHandle = resolveTargetHandle(nodeType, pending.sourceType);
          if (targetHandle) {
            connection.commitConnection({
              source: pending.sourceId,
              sourceHandle: pending.sourceHandle,
              target: newNodeId,
              targetHandle,
            });
          }
        } else {
          const sourceHandle = resolveSourceHandle(nodeType, pending.targetType);
          if (sourceHandle) {
            connection.commitConnection({
              source: newNodeId,
              sourceHandle,
              target: pending.targetId,
              targetHandle: pending.targetHandle,
            });
          }
        }
      }

      ctxMenu.closeContextMenu();
    },
    [ctxMenu.closeContextMenu, connection, ctxMenu.contextMenu, resolveSourceHandle, resolveTargetHandle, store],
  );

  const availableNodeDefs = useMemo(() => {
    if (!ctxMenu.contextMenu) return [];

    if (ctxMenu.contextMenu.kind !== 'connect' || !ctxMenu.contextMenu.sourceConnection) {
      return NODE_REGISTRY.filter(
        (nodeDef) => nodeDef.type !== 'group' && !FLOW_DISABLED_NEW_NODE_TYPES.has(nodeDef.type),
      );
    }

    const pending = ctxMenu.contextMenu.sourceConnection;

    return NODE_REGISTRY.filter(
      (nodeDef) => nodeDef.type !== 'group' && !FLOW_DISABLED_NEW_NODE_TYPES.has(nodeDef.type),
    ).filter((nodeDef) => {
      if (pending.handleType === 'source' && pending.batchSourceIds) {
        const target = {
          id: '__selection_target__',
          type: nodeDef.type,
          position: { x: 0, y: 0 },
          data: buildDefaultData(nodeDef.type),
        };
        return nodeDef.inputs.some(
          (input) =>
            planBatchConnection([...store.nodes, target], store.edges, target.id, input.id, pending.batchSourceIds)
              .length > 0,
        );
      }
      if (pending.handleType === 'source') {
        if (nodeDef.inputs.length === 0) return false;

        const sourceType = pending.sourceType;
        const sampleInput = nodeDef.maxInputs
          ? nodeDef.inputs[0]
          : nodeDef.inputs.find((input) => {
              const compatibleTargets = PORT_COMPATIBILITY[sourceType];
              return compatibleTargets?.includes(input.type) ?? false;
            });

        if (!sampleInput) return false;
        const compatibleTargets = PORT_COMPATIBILITY[sourceType];
        return compatibleTargets?.includes(sampleInput.type) ?? false;
      }

      const outputs = nodeDef.maxOutputs
        ? getExpandedNodeOutputs(nodeDef.type, buildDefaultData(nodeDef.type))
        : nodeDef.outputs;
      if (outputs.length === 0) return false;
      return outputs.some((output) => {
        const compatibleTargets = PORT_COMPATIBILITY[output.type];
        return compatibleTargets?.includes(pending.targetType) ?? false;
      });
    });
  }, [ctxMenu.contextMenu, store.nodes, store.edges]);

  const miniMapNodeColor = useCallback((node: { type?: string | null; data?: Record<string, unknown> }) => {
    if (node.type === 'ai' || node.type === 'io') {
      return getNodeVisualMeta(node.type, node.data).color;
    }
    if (node.type === 'group') {
      return resolveGroupColor(node.data);
    }
    return FLOW_NODE_COLORS[node.type || ''] || '#8E8E93';
  }, []);

  const displayedNodes = useMemo(() => {
    const decorated = dropTargetGroupId
      ? renderNodes.map((item) =>
          item.id === dropTargetGroupId ? { ...item, data: { ...item.data, isDropTarget: true } } : item,
        )
      : renderNodes;
    const output = batchOutputNode(decorated);
    return output ? [...decorated, output] : decorated;
  }, [dropTargetGroupId, renderNodes]);

  const defaultEdgeOptions = useMemo(
    () => ({
      type: store.edgeStyle === 'smoothstep' ? 'smoothstep' : 'default',
      style: DEFAULT_WORKFLOW_EDGE_STYLE,
      ...(store.edgeStyle === 'smoothstep' ? { pathOptions: { borderRadius: 15 } } : {}),
    }),
    [store.edgeStyle],
  );

  const canvasStyle = useMemo(
    () => ({
      background: 'var(--color-bg-canvas)',
      cursor: edgeCut.edgeCuttingActive ? 'crosshair' : spaceHeld ? 'grab' : undefined,
    }),
    [edgeCut.edgeCuttingActive, spaceHeld],
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: React Flow 画布表面承载指针与手势交互，不适用静态语义。
    <div
      ref={containerRef}
      className="relative h-full w-full"
      onDoubleClick={(event) => {
        if (isCanvasPointerEvent(event)) ctxMenu.onPaneDoubleClickOpenMenu(event);
      }}
      onMouseMove={updateLastPointerFlowPosition}
      onPointerDownCapture={(event) => {
        if (isCanvasPointerEvent(event)) edgeCut.onCanvasPointerDownCapture(event);
      }}
      onPointerMoveCapture={(event) => {
        if (isCanvasPointerEvent(event)) edgeCut.onCanvasPointerMoveCapture(event);
      }}
      onPointerUpCapture={(event) => {
        if (isCanvasPointerEvent(event)) edgeCut.onCanvasPointerUpCapture(event);
      }}
      onPointerCancelCapture={(event) => {
        if (isCanvasPointerEvent(event)) edgeCut.onCanvasPointerUpCapture(event);
      }}
    >
      <ReactFlow
        nodes={displayedNodes}
        edges={renderEdges}
        connectionMode={ConnectionMode.Strict}
        onInit={reportViewportCenter}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onEdgeDoubleClick={onEdgeDoubleClick}
        onConnect={connection.onConnect}
        onConnectStart={connection.onConnectStart}
        onConnectEnd={connection.onConnectEnd}
        onNodeClick={onNodeClick}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onPaneClick={onPaneClick}
        onNodeContextMenu={ctxMenu.onNodeContextMenu}
        onPaneContextMenu={ctxMenu.onPaneContextMenu}
        onMoveEnd={reportViewportCenter}
        onDragOver={fileDrop.onDragOver}
        onDrop={fileDrop.onDrop}
        nodeTypes={FLOW_NODE_TYPES}
        edgeTypes={FLOW_EDGE_TYPES}
        isValidConnection={connection.isValidConnection}
        defaultEdgeOptions={defaultEdgeOptions}
        connectionLineStyle={FLOW_CONNECTION_LINE_STYLE}
        connectionLineType={
          store.edgeStyle === 'smoothstep' ? ConnectionLineType.SmoothStep : ConnectionLineType.Bezier
        }
        fitView
        fitViewOptions={FLOW_FIT_VIEW_OPTIONS}
        defaultViewport={FLOW_DEFAULT_VIEWPORT}
        snapToGrid={store.snapToGridEnabled}
        snapGrid={FLOW_SNAP_GRID}
        multiSelectionKeyCode={FLOW_MULTI_SELECTION_KEYS}
        deleteKeyCode={null}
        minZoom={0.1}
        maxZoom={4}
        proOptions={FLOW_PRO_OPTIONS}
        style={canvasStyle}
        panOnDrag={edgeCut.edgeCuttingActive ? false : spaceHeld ? [0, 1] : [1]}
        panOnScroll={trackpadMode}
        zoomOnScroll={!trackpadMode}
        zoomOnPinch
        zoomOnDoubleClick={false}
        selectionOnDrag={!spaceHeld && !edgeCut.edgeCuttingActive}
        selectNodesOnDrag={!spaceHeld && !edgeCut.edgeCuttingActive}
      >
        <CanvasGridBackdrop
          containerWidth={containerSize.width}
          containerHeight={containerSize.height}
          controllerRef={gridBackdropRef}
        />
        <CanvasNavigation nodeColor={miniMapNodeColor} />
        {selectedNodeIds.length > 1 && (
          <WorkflowSelectionToolbar nodes={renderNodes.filter((node) => node.selected && !node.hidden)} />
        )}
      </ReactFlow>

      <NodeQuickActionBar />

      {ctxMenu.contextMenu &&
        (ctxMenu.contextMenu.kind === 'node' || ctxMenu.contextMenu.kind === 'paneActions' ? (
          <CanvasContextMenu
            key={`${ctxMenu.contextMenu.kind}-${ctxMenu.contextMenu.nodeId ?? ''}`}
            x={ctxMenu.contextMenu.x}
            y={
              ctxMenu.contextMenu.kind === 'paneActions' && containerSize.height > 0
                ? Math.min(ctxMenu.contextMenu.y, Math.max(8, containerSize.height - 230))
                : ctxMenu.contextMenu.y
            }
            label={ctxMenu.contextMenu.kind === 'paneActions' ? '画布右键菜单' : '节点右键菜单'}
            onDismiss={ctxMenu.closeContextMenu}
          >
            {ctxMenu.contextMenu.kind === 'paneActions' ? (
              <>
                <ContextMenuButton label="新建 IO 节点" onClick={() => addNodeFromMenu('io')} />
                <ContextMenuButton label="新建 AI 节点" onClick={() => addNodeFromMenu('ai')} />
                <ContextMenuButton label="新建节点组" onClick={() => addNodeFromMenu('group')} />
                <div role="separator" style={{ height: 1, background: 'var(--color-border)', margin: '2px 4px' }} />
                <ContextMenuButton
                  label="粘贴节点"
                  onClick={clipboard.pasteNodeAtContext}
                  disabled={!clipboard.clipboardNode}
                  title={!clipboard.clipboardNode ? '剪贴板里还没有可粘贴的节点' : undefined}
                />
                <div role="separator" style={{ height: 1, background: 'var(--color-border)', margin: '2px 4px' }} />
                <ContextMenuButton
                  label="自动整理布局"
                  onClick={autoArrangeFromContext}
                  disabled={store.nodes.length === 0}
                  title={store.nodes.length === 0 ? '当前画布暂无节点' : undefined}
                />
                <ContextMenuButton label="适应视图" onClick={fitViewFromContext} />
              </>
            ) : hasMultipleContextNodes ? (
              <>
                <ContextMenuButton label="整理所选节点" onClick={arrangeContextSelection} />
                <div className="workflow-context-align-row" role="group" aria-label="对齐与分布">
                  {NODE_ALIGN_ACTIONS.map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      className="workflow-context-align-btn"
                      title={action.label}
                      aria-label={action.label}
                      onClick={() => alignContextNodes(action.id)}
                    >
                      {action.icon}
                    </button>
                  ))}
                </div>
                <div role="separator" style={{ height: 1, background: 'var(--color-border)', margin: '2px 4px' }} />
                {canCreateGroup && <ContextMenuButton label="创建节点组" onClick={createGroupFromContextNodes} />}
                {hasAnyChildContextNode && (
                  <ContextMenuButton label="从组释放所选节点" onClick={releaseContextNodesFromGroup} />
                )}
                <ContextMenuButton label="复制所选节点" onClick={clipboard.copyContextNodes} />
                <ContextMenuButton
                  label={allContextNodesDisabled ? '启用所选节点' : '禁用所选节点'}
                  onClick={() => setContextNodesDisabled(!allContextNodesDisabled)}
                />
                <ContextMenuButton
                  label={allContextNodesLocked ? '解锁所选节点' : '锁定所选节点'}
                  onClick={() => setContextNodesLocked(!allContextNodesLocked)}
                />
                <ContextMenuButton label="删除所选节点" onClick={deleteContextNodes} danger />
              </>
            ) : (
              <>
                <ContextMenuButton
                  label={hasSingleGroupContextNode ? '复制节点组' : '复制节点'}
                  onClick={hasSingleGroupContextNode ? clipboard.copyContextNodes : clipboard.copySelectedNode}
                />
                <ContextMenuButton
                  label={
                    allContextNodesLocked
                      ? hasSingleGroupContextNode
                        ? '解锁组'
                        : '解锁节点'
                      : hasSingleGroupContextNode
                        ? '锁定组'
                        : '锁定节点'
                  }
                  onClick={() => setContextNodesLocked(!allContextNodesLocked)}
                />
                <ContextMenuButton
                  label={
                    allContextNodesDisabled
                      ? hasSingleGroupContextNode
                        ? '启用组'
                        : '启用节点'
                      : hasSingleGroupContextNode
                        ? '禁用组'
                        : '禁用节点'
                  }
                  onClick={() => setContextNodesDisabled(!allContextNodesDisabled)}
                />
                {canRunToSingleContextNode && (
                  <ContextMenuButton
                    label="运行到该节点"
                    onClick={runToContextNode}
                    disabled={store.isExecuting || allContextNodesDisabled}
                    title={
                      store.isExecuting
                        ? '当前已有工作流正在运行'
                        : allContextNodesDisabled
                          ? '当前节点已禁用'
                          : undefined
                    }
                  />
                )}
                {contextNodes.length === 1 &&
                  contextNodes[0]?.type === 'ai' &&
                  (() => {
                    const activeMode = resolveAiPrimaryMode(contextNodes[0].data as Record<string, unknown>);
                    return (
                      <>
                        <div
                          role="separator"
                          style={{ height: 1, background: 'var(--color-border)', margin: '2px 4px' }}
                        />
                        {AI_PRIMARY_MODE_OPTIONS.filter((opt) => opt.mode !== activeMode).map((opt) => (
                          <ContextMenuButton
                            key={opt.mode}
                            label={`切换为${opt.shortLabel} AI`}
                            onClick={() => switchContextAiMode(opt.mode)}
                          />
                        ))}
                      </>
                    );
                  })()}
                {contextNodes.length === 1 &&
                  contextNodes[0]?.type === 'io' &&
                  !store.edges.some((edge) => edge.target === contextNodes[0]?.id) &&
                  (() => {
                    const ioKind = resolveIoKind(contextNodes[0].data as Record<string, unknown>);
                    if (!ioKind) return null;
                    return (
                      <>
                        <div
                          role="separator"
                          style={{ height: 1, background: 'var(--color-border)', margin: '2px 4px' }}
                        />
                        {ioKind === 'mixed' ? (
                          <ContextMenuButton label="按类型拆分节点" onClick={splitContextMixedIo} />
                        ) : (
                          <ContextMenuButton label="重置节点类型" onClick={resetContextIoKind} />
                        )}
                      </>
                    );
                  })()}
                {hasSingleGroupContextNode && (
                  <>
                    <div role="separator" style={{ height: 1, background: 'var(--color-border)', margin: '2px 4px' }} />
                    <div className="workflow-context-color-row" role="group" aria-label="节点组颜色">
                      {GROUP_COLOR_PRESETS.map((preset) => {
                        const activeColor = resolveGroupColorId(
                          contextNodes[0]?.data as Record<string, unknown> | undefined,
                        );
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={`flow-group__color-swatch${activeColor === preset.id ? ' is-active' : ''}`}
                            style={{ '--swatch-color': preset.color } as CSSProperties}
                            title={preset.label}
                            aria-label={preset.label}
                            aria-pressed={activeColor === preset.id}
                            onClick={() => setSingleContextGroupColor(preset.id)}
                          />
                        );
                      })}
                    </div>
                    <ContextMenuButton
                      label="整理组内节点"
                      onClick={arrangeSingleContextGroup}
                      disabled={allContextNodesLocked}
                    />
                    <ContextMenuButton
                      label="贴合内容尺寸"
                      onClick={fitSingleContextGroup}
                      disabled={allContextNodesLocked}
                    />
                    <ContextMenuButton label="解组" onClick={ungroupContextNodes} />
                  </>
                )}
                {hasSingleChildContextNode && (
                  <ContextMenuButton label="从组释放" onClick={releaseContextNodesFromGroup} />
                )}
                {canDetachSingleContextNode && (
                  <ContextMenuButton label="摘除并重接" onClick={detachContextNodeFromChain} />
                )}
                <ContextMenuButton label="恢复默认尺寸" onClick={resetContextNodeSize} />
                <ContextMenuButton
                  label={hasSingleGroupContextNode ? '删除组' : '删除节点'}
                  onClick={deleteContextNode}
                  danger
                />
              </>
            )}
          </CanvasContextMenu>
        ) : (
          <CanvasNodeCatalog
            connecting={ctxMenu.contextMenu.kind === 'connect'}
            nodeDefs={availableNodeDefs}
            onChoose={addNodeFromMenu}
            onDismiss={ctxMenu.closeContextMenu}
          />
        ))}
    </div>
  );
}

export default function FlowCanvas({ onViewportCenterChange }: FlowCanvasProps) {
  return (
    <ReactFlowProvider>
      <FlowCanvasInner onViewportCenterChange={onViewportCenterChange} />
    </ReactFlowProvider>
  );
}
