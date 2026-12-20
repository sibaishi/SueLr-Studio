import type { Edge, Node } from '@xyflow/react';
import { GRID_SIZE, getNodeDefaultSize } from '@/domains/workflow/lib/constants';
import { resolveWorkflowConnections } from '@/domains/workflow/lib/executionGraph';
import { expandNodeIdsWithDescendants } from '@/domains/workflow/lib/graphHierarchy';
import {
  enforceGroupLayout,
  GROUP_CONTENT_INSET_BOTTOM,
  GROUP_CONTENT_INSET_X,
  GROUP_SAFE_MARGIN,
  getCollapsedGroupNodeSize,
  getEffectiveNodeSize,
  getGroupTopInset,
} from '@/domains/workflow/lib/groupLayout';
import { resolveAiPrimaryMode, resolveIoKind } from '@/domains/workflow/lib/nodeModality';
import { snapValue } from '@/domains/workflow/lib/store/helpers';

export type CanvasLayoutMode = 'flow' | 'compact' | 'grid';
export type CanvasArrangeScope = 'auto' | 'all' | 'selected';

export type NodeAlignAction =
  | 'align-left'
  | 'align-center-x'
  | 'align-right'
  | 'align-top'
  | 'align-center-y'
  | 'align-bottom'
  | 'distribute-x'
  | 'distribute-y';

export interface AutoArrangeOptions {
  mode?: CanvasLayoutMode;
  scope?: CanvasArrangeScope;
  gatherIsolated?: boolean;
  selectedNodeIds?: string[];
}

export interface CanvasArrangePreferences {
  mode: CanvasLayoutMode;
  fitViewAfterArrange: boolean;
}

const ARRANGE_PREFS_STORAGE_KEY = 'suelr_canvas_arrange_prefs_v1';

export const DEFAULT_ARRANGE_PREFERENCES: CanvasArrangePreferences = {
  mode: 'flow',
  fitViewAfterArrange: true,
};

export function loadCanvasArrangePreferences(): CanvasArrangePreferences {
  try {
    const raw = window.localStorage.getItem(ARRANGE_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_ARRANGE_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<CanvasArrangePreferences>;
    const mode: CanvasLayoutMode =
      parsed.mode === 'flow' || parsed.mode === 'compact' || parsed.mode === 'grid' ? parsed.mode : 'flow';
    const fitViewAfterArrange =
      typeof parsed.fitViewAfterArrange === 'boolean'
        ? parsed.fitViewAfterArrange
        : DEFAULT_ARRANGE_PREFERENCES.fitViewAfterArrange;
    return { mode, fitViewAfterArrange };
  } catch {
    return DEFAULT_ARRANGE_PREFERENCES;
  }
}

export function saveCanvasArrangePreferences(prefs: CanvasArrangePreferences) {
  try {
    window.localStorage.setItem(ARRANGE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

interface LayoutSpacing {
  columnGap: number;
  rowGap: number;
  blockGap: number;
  isolatedCols: number;
  gridCols: number;
}

const SPACING_BY_MODE: Record<CanvasLayoutMode, LayoutSpacing> = {
  flow: {
    columnGap: GRID_SIZE * 4,
    rowGap: GRID_SIZE * 2,
    blockGap: GRID_SIZE * 4,
    isolatedCols: 4,
    gridCols: 4,
  },
  compact: {
    columnGap: GRID_SIZE * 2,
    rowGap: GRID_SIZE,
    blockGap: GRID_SIZE * 2,
    isolatedCols: 5,
    gridCols: 4,
  },
  grid: {
    columnGap: GRID_SIZE * 2,
    rowGap: GRID_SIZE * 2,
    blockGap: GRID_SIZE * 3,
    isolatedCols: 4,
    gridCols: 4,
  },
};

function snapUpToGrid(value: number) {
  return Math.ceil(value / GRID_SIZE) * GRID_SIZE;
}

function normalizeZero(value: number) {
  return Object.is(value, -0) ? 0 : value;
}

function getNodeParentId(node: Node) {
  return (node as Node & { parentId?: string }).parentId;
}

function isNodeLocked(node: Node | undefined) {
  return Boolean(node?.data?.locked);
}

function isNodeLockedWithAncestors(nodeId: string, nodeMap: Map<string, Node>) {
  let current = nodeMap.get(nodeId);
  while (current) {
    if (isNodeLocked(current)) return true;
    const parentId = getNodeParentId(current);
    current = parentId ? nodeMap.get(parentId) : undefined;
  }
  return false;
}

function average(values: number[]) {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function getNodesBounds(nodes: Node[]) {
  return nodes.reduce(
    (acc, node) => {
      const size = getEffectiveNodeSize(node);
      return {
        minX: Math.min(acc.minX, node.position.x),
        minY: Math.min(acc.minY, node.position.y),
        maxX: Math.max(acc.maxX, node.position.x + size.width),
        maxY: Math.max(acc.maxY, node.position.y + size.height),
      };
    },
    {
      minX: Number.POSITIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
    },
  );
}

function getBoundsCenter(bounds: ReturnType<typeof getNodesBounds>) {
  return {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
  };
}

function getScopeChildNodeId(nodeId: string, nodeMap: Map<string, Node>, parentId?: string): string | null {
  let current = nodeMap.get(nodeId);
  while (current) {
    const currentParentId = getNodeParentId(current);
    if (currentParentId === parentId) {
      return current.id;
    }
    if (!currentParentId) {
      return parentId === undefined ? current.id : null;
    }
    current = nodeMap.get(currentParentId);
  }
  return null;
}

function buildScopedArrangementEdges(allNodes: Node[], scopeNodes: Node[], edges: Edge[], parentId?: string) {
  const scopeNodeSet = new Set(scopeNodes.map((node) => node.id));
  const nodeMap = new Map(allNodes.map((node) => [node.id, node]));
  // Use structural connections (not execution graph) so disabled nodes keep their visual topology in layout.
  const resolvedEdges = resolveWorkflowConnections(allNodes, edges);
  const seen = new Set<string>();
  const scopedEdges: Edge[] = [];

  for (const edge of resolvedEdges) {
    const sourceScopeId = getScopeChildNodeId(edge.source, nodeMap, parentId);
    const targetScopeId = getScopeChildNodeId(edge.target, nodeMap, parentId);
    if (!sourceScopeId || !targetScopeId || sourceScopeId === targetScopeId) continue;
    if (!scopeNodeSet.has(sourceScopeId) || !scopeNodeSet.has(targetScopeId)) continue;

    const key = `${sourceScopeId}->${targetScopeId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    scopedEdges.push({
      ...edge,
      id: `layout_${key}`,
      source: sourceScopeId,
      sourceHandle: null,
      target: targetScopeId,
      targetHandle: null,
    });
  }

  return scopedEdges;
}

function buildConnectedComponents(nodes: Node[], edges: Edge[]) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const adjacency = new Map<string, Set<string>>();

  for (const node of nodes) {
    adjacency.set(node.id, new Set());
  }

  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target) || edge.source === edge.target) continue;
    adjacency.get(edge.source)?.add(edge.target);
    adjacency.get(edge.target)?.add(edge.source);
  }

  const visited = new Set<string>();
  const connectedBlocks: Node[][] = [];
  const isolatedNodes: Node[] = [];

  const sortedNodes = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
  for (const node of sortedNodes) {
    if (visited.has(node.id)) continue;

    const neighbors = adjacency.get(node.id);
    if (!neighbors || neighbors.size === 0) {
      visited.add(node.id);
      isolatedNodes.push(node);
      continue;
    }

    const queue = [node.id];
    const blockIds: string[] = [];
    visited.add(node.id);

    while (queue.length > 0) {
      const currentId = queue.shift();
      if (!currentId) continue;
      blockIds.push(currentId);

      for (const nextId of adjacency.get(currentId) || []) {
        if (visited.has(nextId)) continue;
        visited.add(nextId);
        queue.push(nextId);
      }
    }

    const block = blockIds
      .map((id) => nodeMap.get(id))
      .filter((item): item is Node => Boolean(item))
      .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);

    if (block.length > 0) {
      connectedBlocks.push(block);
    }
  }

  connectedBlocks.sort((a, b) => {
    const boundsA = getNodesBounds(a);
    const boundsB = getNodesBounds(b);
    return boundsA.minY - boundsB.minY || boundsA.minX - boundsB.minX;
  });

  return { connectedBlocks, isolatedNodes };
}

/**
 * Longest-path layering followed by reverse consumer pull-right (ALAP),
 * so auxiliary input nodes (prompts, reference images) sit directly adjacent
 * to the downstream consumer step rather than stretched all the way to layer 0.
 */
function buildFlowLayerMap(nodes: Node[], edges: Edge[]) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const layerMap = new Map<string, number>();

  for (const node of nodes) {
    indegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target) || edge.source === edge.target) continue;
    outgoing.get(edge.source)?.push(edge.target);
    indegree.set(edge.target, (indegree.get(edge.target) || 0) + 1);
  }

  const queue = nodes
    .filter((node) => (indegree.get(node.id) || 0) === 0)
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    .map((node) => node.id);

  for (const id of queue) {
    layerMap.set(id, 0);
  }

  while (queue.length > 0) {
    const nodeId = queue.shift();
    if (!nodeId) continue;
    const currentLayer = layerMap.get(nodeId) || 0;
    for (const targetId of outgoing.get(nodeId) || []) {
      layerMap.set(targetId, Math.max(layerMap.get(targetId) || 0, currentLayer + 1));
      indegree.set(targetId, (indegree.get(targetId) || 0) - 1);
      if ((indegree.get(targetId) || 0) <= 0) {
        queue.push(targetId);
      }
    }
  }

  // Fallback for cyclic nodes.
  for (const node of nodes) {
    if (layerMap.has(node.id)) continue;
    const incomingLayers = edges
      .filter((edge) => edge.target === node.id && nodeIds.has(edge.source))
      .map((edge) => layerMap.get(edge.source) || 0);
    layerMap.set(node.id, incomingLayers.length > 0 ? Math.max(...incomingLayers) + 1 : 0);
  }

  // Reverse pull-right pass: pull feeder nodes right to min(targetLayer) - 1
  // while keeping every forward edge strictly left-to-right.
  const maxLayer = Math.max(0, ...layerMap.values());
  for (let pass = 0; pass < maxLayer; pass++) {
    let changed = false;
    const byLayerDesc = [...nodes].sort((a, b) => (layerMap.get(b.id) || 0) - (layerMap.get(a.id) || 0));
    for (const node of byLayerDesc) {
      const currentLayer = layerMap.get(node.id) || 0;
      const forwardTargetLayers = (outgoing.get(node.id) || [])
        .map((targetId) => layerMap.get(targetId))
        .filter((targetLayer): targetLayer is number => targetLayer !== undefined && targetLayer > currentLayer);
      if (forwardTargetLayers.length === 0) continue;

      const desiredLayer = Math.min(...forwardTargetLayers) - 1;
      if (desiredLayer > currentLayer) {
        layerMap.set(node.id, desiredLayer);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const minLayer = Math.min(...layerMap.values());
  if (minLayer > 0) {
    for (const [id, layer] of layerMap.entries()) {
      layerMap.set(id, layer - minLayer);
    }
  }

  return layerMap;
}

/**
 * Multi-pass forward/backward barycenter crossing reduction.
 */
function reduceLayerCrossings(groupedByLayer: Map<number, Node[]>, edges: Edge[], layerMap: Map<string, number>) {
  const layers = [...groupedByLayer.keys()].sort((a, b) => a - b);
  const ordered = new Map<number, Node[]>();
  for (const layer of layers) {
    const initial = [...(groupedByLayer.get(layer) || [])].sort(
      (a, b) => a.position.y - b.position.y || a.position.x - b.position.x,
    );
    ordered.set(layer, initial);
  }

  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    const srcLayer = layerMap.get(edge.source);
    const tgtLayer = layerMap.get(edge.target);
    if (srcLayer === undefined || tgtLayer === undefined || srcLayer === tgtLayer) continue;
    const inList = incoming.get(edge.target) || [];
    inList.push(edge.source);
    incoming.set(edge.target, inList);
    const outList = outgoing.get(edge.source) || [];
    outList.push(edge.target);
    outgoing.set(edge.source, outList);
  }

  const buildRankMap = () => {
    const rank = new Map<string, number>();
    for (const layer of layers) {
      const list = ordered.get(layer) || [];
      list.forEach((node, index) => {
        rank.set(node.id, index);
      });
    }
    return rank;
  };

  const sortLayerByNeighbors = (layer: number, direction: 'forward' | 'backward') => {
    const list = ordered.get(layer) || [];
    if (list.length <= 1) return;
    const rank = buildRankMap();
    const prevIndex = new Map(list.map((node, index) => [node.id, index]));

    const sorted = [...list].sort((a, b) => {
      const neighborsA = direction === 'forward' ? incoming.get(a.id) || [] : outgoing.get(a.id) || [];
      const neighborsB = direction === 'forward' ? incoming.get(b.id) || [] : outgoing.get(b.id) || [];
      const scoreA = average(
        neighborsA.map((id) => rank.get(id)).filter((value): value is number => value !== undefined),
      );
      const scoreB = average(
        neighborsB.map((id) => rank.get(id)).filter((value): value is number => value !== undefined),
      );

      if (scoreA !== null && scoreB !== null && scoreA !== scoreB) {
        return scoreA - scoreB;
      }
      return (prevIndex.get(a.id) ?? 0) - (prevIndex.get(b.id) ?? 0);
    });

    ordered.set(layer, sorted);
  };

  const PASSES = 4;
  for (let pass = 0; pass < PASSES; pass++) {
    for (let i = 1; i < layers.length; i++) {
      sortLayerByNeighbors(layers[i], 'forward');
    }
    for (let i = layers.length - 2; i >= 0; i--) {
      sortLayerByNeighbors(layers[i], 'backward');
    }
  }

  return { layers, ordered };
}

function resolveColumnYPositions(
  layerNodes: Node[],
  desiredCenters: Map<string, number>,
  nodeSizes: Map<string, { width: number; height: number }>,
  rowGap: number,
) {
  const placedTops = new Map<string, number>();
  if (layerNodes.length === 0) return placedTops;

  // Step 1: top-to-bottom placement respecting ideal center & minimum row gap.
  let prevBottom = Number.NEGATIVE_INFINITY;
  for (const node of layerNodes) {
    const height = nodeSizes.get(node.id)?.height ?? 280;
    const desiredCenter = desiredCenters.get(node.id);
    const idealTop =
      desiredCenter !== undefined ? desiredCenter - height / 2 : Number.isFinite(prevBottom) ? prevBottom + rowGap : 0;
    const top = Number.isFinite(prevBottom) ? Math.max(idealTop, prevBottom + rowGap) : idealTop;
    placedTops.set(node.id, top);
    prevBottom = top + height;
  }

  // Step 2: gentle upward balancing when downward collision push shifted the column below its anchor centroid.
  const anchoredNodes = layerNodes.filter((node) => desiredCenters.has(node.id));
  if (anchoredNodes.length > 0) {
    const avgDesired = average(anchoredNodes.map((node) => desiredCenters.get(node.id) ?? 0)) ?? 0;
    const avgActual =
      average(
        anchoredNodes.map((node) => {
          const top = placedTops.get(node.id) ?? 0;
          const height = nodeSizes.get(node.id)?.height ?? 280;
          return top + height / 2;
        }),
      ) ?? 0;
    const shift = avgDesired - avgActual;
    if (Math.abs(shift) > 1) {
      for (const node of layerNodes) {
        placedTops.set(node.id, (placedTops.get(node.id) ?? 0) + shift);
      }
    }
  }

  return placedTops;
}

function placeFlowBlockNodes(
  blockNodes: Node[],
  blockEdges: Edge[],
  startX: number,
  startY: number,
  spacing: LayoutSpacing,
  nodeMap: Map<string, Node>,
) {
  const layerMap = buildFlowLayerMap(blockNodes, blockEdges);
  const groupedByLayer = new Map<number, Node[]>();
  for (const node of blockNodes) {
    const layer = layerMap.get(node.id) || 0;
    const current = groupedByLayer.get(layer) || [];
    current.push(node);
    groupedByLayer.set(layer, current);
  }

  const { layers, ordered } = reduceLayerCrossings(groupedByLayer, blockEdges, layerMap);

  const nodeSizes = new Map<string, { width: number; height: number }>();
  for (const node of blockNodes) {
    nodeSizes.set(node.id, getEffectiveNodeSize(nodeMap.get(node.id) || node));
  }

  // Compute X per layer.
  const layerX = new Map<number, number>();
  let nextX = startX;
  for (const layer of layers) {
    layerX.set(layer, snapValue(nextX));
    const layerNodes = ordered.get(layer) || [];
    const maxWidth = layerNodes.reduce((max, node) => Math.max(max, nodeSizes.get(node.id)?.width ?? 280), 0);
    nextX = snapValue(nextX + maxWidth + spacing.columnGap);
  }

  // Build neighbor lookup across layers.
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const edge of blockEdges) {
    const srcLayer = layerMap.get(edge.source);
    const tgtLayer = layerMap.get(edge.target);
    if (srcLayer === undefined || tgtLayer === undefined || srcLayer === tgtLayer) continue;
    incoming.set(edge.target, [...(incoming.get(edge.target) || []), edge.source]);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) || []), edge.target]);
  }

  // Find tallest layer as vertical anchor so both fan-in and fan-out stay centered.
  let anchorIndex = 0;
  let maxLayerTotalHeight = -1;
  layers.forEach((layer, index) => {
    const list = ordered.get(layer) || [];
    const totalHeight =
      list.reduce((sum, node) => sum + (nodeSizes.get(node.id)?.height ?? 280), 0) +
      Math.max(0, list.length - 1) * spacing.rowGap;
    if (totalHeight > maxLayerTotalHeight) {
      maxLayerTotalHeight = totalHeight;
      anchorIndex = index;
    }
  });

  const yMap = new Map<string, number>();

  // Place anchor layer stacked from 0.
  let cursorY = 0;
  for (const node of ordered.get(layers[anchorIndex]) || []) {
    yMap.set(node.id, cursorY);
    cursorY += (nodeSizes.get(node.id)?.height ?? 280) + spacing.rowGap;
  }

  const getCenterY = (id: string) => {
    const top = yMap.get(id);
    if (top === undefined) return undefined;
    return top + (nodeSizes.get(id)?.height ?? 280) / 2;
  };

  // Sweep right from anchor layer.
  for (let i = anchorIndex + 1; i < layers.length; i++) {
    const list = ordered.get(layers[i]) || [];
    const desiredCenters = new Map<string, number>();
    for (const node of list) {
      const parentCenters = (incoming.get(node.id) || [])
        .map(getCenterY)
        .filter((value): value is number => value !== undefined);
      const avg = average(parentCenters);
      if (avg !== null) desiredCenters.set(node.id, avg);
    }
    const tops = resolveColumnYPositions(list, desiredCenters, nodeSizes, spacing.rowGap);
    for (const [id, top] of tops.entries()) {
      yMap.set(id, top);
    }
  }

  // Sweep left from anchor layer.
  for (let i = anchorIndex - 1; i >= 0; i--) {
    const list = ordered.get(layers[i]) || [];
    const desiredCenters = new Map<string, number>();
    for (const node of list) {
      const childCenters = (outgoing.get(node.id) || [])
        .map(getCenterY)
        .filter((value): value is number => value !== undefined);
      const avg = average(childCenters);
      if (avg !== null) desiredCenters.set(node.id, avg);
    }
    const tops = resolveColumnYPositions(list, desiredCenters, nodeSizes, spacing.rowGap);
    for (const [id, top] of tops.entries()) {
      yMap.set(id, top);
    }
  }

  // Normalize block top to startY and snap to grid while preserving minimum rowGap per layer.
  let minY = Number.POSITIVE_INFINITY;
  for (const top of yMap.values()) {
    if (top < minY) minY = top;
  }
  const offsetY = Number.isFinite(minY) ? startY - minY : startY;

  for (const layer of layers) {
    const list = ordered.get(layer) || [];
    const x = layerX.get(layer) ?? startX;
    let prevBottom = Number.NEGATIVE_INFINITY;
    for (const node of list) {
      const size = nodeSizes.get(node.id) ?? { width: 280, height: 280 };
      const rawY = snapValue((yMap.get(node.id) ?? 0) + offsetY);
      const safeY = Number.isFinite(prevBottom) ? Math.max(rawY, snapUpToGrid(prevBottom + spacing.rowGap)) : rawY;
      if (!isNodeLockedWithAncestors(node.id, nodeMap)) {
        node.position = {
          x: normalizeZero(x),
          y: normalizeZero(safeY),
        };
      }
      prevBottom = safeY + size.height;
    }
  }
}

function getModalitySortBucket(node: Node): number {
  if (node.type === 'io') {
    const kind = resolveIoKind(node.data);
    if (kind === 'text') return 10;
    if (kind === 'image') return 11;
    if (kind === 'video') return 12;
    if (kind === 'audio') return 13;
    return 14;
  }
  if (node.type === 'ai') {
    const mode = resolveAiPrimaryMode(node.data);
    if (mode === 'chat') return 20;
    if (mode === 'image') return 21;
    if (mode === 'video') return 22;
    if (mode === 'audio') return 23;
    return 24;
  }
  if (node.type === 'group') return 30;
  return 40;
}

function sortNodesForGrid(nodes: Node[]) {
  return [...nodes].sort(
    (a, b) =>
      getModalitySortBucket(a) - getModalitySortBucket(b) || a.position.y - b.position.y || a.position.x - b.position.x,
  );
}

function placeNodesInGrid(
  orderedNodes: Node[],
  startX: number,
  startY: number,
  maxCols: number,
  colGap: number,
  rowGap: number,
  nodeMap: Map<string, Node>,
) {
  if (orderedNodes.length === 0) return;

  const cols = Math.min(maxCols, Math.max(1, orderedNodes.length));
  const rows = Math.ceil(orderedNodes.length / cols);
  const colWidths = Array.from({ length: cols }, () => 0);
  const rowHeights = Array.from({ length: rows }, () => 0);

  orderedNodes.forEach((node, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const size = getEffectiveNodeSize(nodeMap.get(node.id) || node);
    colWidths[col] = Math.max(colWidths[col], size.width);
    rowHeights[row] = Math.max(rowHeights[row], size.height);
  });

  const colOffsets: number[] = [];
  let cursorX = startX;
  for (let c = 0; c < cols; c++) {
    colOffsets.push(snapValue(cursorX));
    cursorX = snapValue(cursorX + colWidths[c] + colGap);
  }

  const rowOffsets: number[] = [];
  let cursorY = startY;
  for (let r = 0; r < rows; r++) {
    rowOffsets.push(snapValue(cursorY));
    cursorY = snapValue(cursorY + rowHeights[r] + rowGap);
  }

  orderedNodes.forEach((node, index) => {
    if (isNodeLockedWithAncestors(node.id, nodeMap)) return;
    const col = index % cols;
    const row = Math.floor(index / cols);
    node.position = {
      x: normalizeZero(colOffsets[col]),
      y: normalizeZero(rowOffsets[row]),
    };
  });
}

function resolveOverlapWithLockedNodes(movableNodes: Node[], lockedNodes: Node[], gap: number) {
  if (lockedNodes.length === 0 || movableNodes.length === 0) return;

  const rectsOverlap = (
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
  ) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

  const lockedRects = lockedNodes.map((node) => {
    const size = getEffectiveNodeSize(node);
    return { x: node.position.x, y: node.position.y, w: size.width, h: size.height };
  });

  const placedMovableRects: Array<{ x: number; y: number; w: number; h: number }> = [];

  for (const node of movableNodes) {
    const size = getEffectiveNodeSize(node);
    let candidate = { x: node.position.x, y: node.position.y, w: size.width, h: size.height };
    let guard = 0;

    while (
      guard < 40 &&
      (lockedRects.some((locked) => rectsOverlap(candidate, locked)) ||
        placedMovableRects.some((placed) => rectsOverlap(candidate, placed)))
    ) {
      const blocking =
        lockedRects.find((locked) => rectsOverlap(candidate, locked)) ||
        placedMovableRects.find((placed) => rectsOverlap(candidate, placed));
      if (!blocking) break;
      candidate = {
        ...candidate,
        y: snapUpToGrid(blocking.y + blocking.h + gap),
      };
      guard++;
    }

    node.position = {
      x: normalizeZero(snapValue(candidate.x)),
      y: normalizeZero(snapValue(candidate.y)),
    };
    placedMovableRects.push(candidate);
  }
}

function resolveExpandedTargetIds(nodes: Node[], options?: AutoArrangeOptions): Set<string> | null {
  const scope = options?.scope ?? 'auto';
  if (scope === 'all') return null;

  const rawSelectedIds = options?.selectedNodeIds ?? [];
  if (rawSelectedIds.length === 0) return null;

  if (scope === 'auto' && rawSelectedIds.length === 1) {
    const singleNode = nodes.find((node) => node.id === rawSelectedIds[0]);
    // Selecting a single group arranges that group's children;
    // selecting a single regular node arranges the whole canvas (avoids "clicked arrange, nothing happened").
    if (singleNode?.type !== 'group') {
      return null;
    }
  }

  return new Set(expandNodeIdsWithDescendants(nodes, rawSelectedIds));
}

export function autoArrangeNodes(
  nodes: Node[],
  edges: Edge[],
  selectedOrOptions?: string[] | AutoArrangeOptions,
): Node[] {
  const options: AutoArrangeOptions = Array.isArray(selectedOrOptions)
    ? { selectedNodeIds: selectedOrOptions }
    : (selectedOrOptions ?? {});

  const mode: CanvasLayoutMode = options.mode ?? 'flow';
  const gatherIsolated = options.gatherIsolated ?? true;
  const spacing = SPACING_BY_MODE[mode];

  const nextNodes = nodes.map((node) => ({
    ...node,
    position: { ...node.position },
    data: node.data ? { ...node.data } : node.data,
  }));
  const nodeMap = new Map(nextNodes.map((node) => [node.id, node]));
  const rootStart = GRID_SIZE * 2;
  const expandedSelectedIds = resolveExpandedTargetIds(nextNodes, options);

  const arrangeScope = (parentId?: string) => {
    const directChildren = nextNodes.filter((node) => getNodeParentId(node) === parentId);
    if (directChildren.length === 0) return;

    // Arrange child groups first so their final dimensions are accurate before arranging this scope.
    for (const child of directChildren) {
      if (child.type === 'group') {
        arrangeScope(child.id);
      }
    }

    const targetChildren = expandedSelectedIds
      ? directChildren.filter((node) => expandedSelectedIds.has(node.id))
      : directChildren;
    if (targetChildren.length === 0) return;

    const movableTargetChildren = targetChildren.filter((node) => !isNodeLockedWithAncestors(node.id, nodeMap));
    const lockedDirectChildren = directChildren.filter((node) => isNodeLockedWithAncestors(node.id, nodeMap));
    const scopedEdges = buildScopedArrangementEdges(nextNodes, targetChildren, edges, parentId);

    const selectedBounds = getNodesBounds(targetChildren);
    const originalMovableBounds = movableTargetChildren.length > 0 ? getNodesBounds(movableTargetChildren) : null;

    const baseX = Number.isFinite(selectedBounds.minX) ? selectedBounds.minX : parentId ? GROUP_SAFE_MARGIN : rootStart;
    const groupTopInset = parentId ? getGroupTopInset(nodeMap.get(parentId)) : rootStart;
    const baseY = Number.isFinite(selectedBounds.minY) ? selectedBounds.minY : groupTopInset;

    const startX = snapValue(parentId ? Math.max(GROUP_SAFE_MARGIN, baseX) : Math.max(rootStart, baseX));
    let nextBlockY = parentId ? snapUpToGrid(Math.max(groupTopInset, baseY)) : snapValue(Math.max(rootStart, baseY));

    const { connectedBlocks, isolatedNodes } = buildConnectedComponents(targetChildren, scopedEdges);

    if (mode === 'grid') {
      const gridOrder: Node[] = [];
      for (const blockNodes of connectedBlocks) {
        const blockNodeIds = new Set(blockNodes.map((node) => node.id));
        const blockEdges = scopedEdges.filter((edge) => blockNodeIds.has(edge.source) && blockNodeIds.has(edge.target));
        const layerMap = buildFlowLayerMap(blockNodes, blockEdges);
        const sortedBlock = [...blockNodes].sort(
          (a, b) =>
            (layerMap.get(a.id) || 0) - (layerMap.get(b.id) || 0) ||
            a.position.y - b.position.y ||
            a.position.x - b.position.x,
        );
        gridOrder.push(...sortedBlock);
      }
      gridOrder.push(...sortNodesForGrid(isolatedNodes));
      placeNodesInGrid(gridOrder, startX, nextBlockY, spacing.gridCols, spacing.columnGap, spacing.rowGap, nodeMap);
    } else {
      for (const blockNodes of connectedBlocks) {
        const blockNodeIds = new Set(blockNodes.map((node) => node.id));
        const blockEdges = scopedEdges.filter((edge) => blockNodeIds.has(edge.source) && blockNodeIds.has(edge.target));
        placeFlowBlockNodes(blockNodes, blockEdges, startX, nextBlockY, spacing, nodeMap);
        const arrangedBlockBounds = getNodesBounds(blockNodes);
        nextBlockY = snapUpToGrid(arrangedBlockBounds.maxY + spacing.blockGap);
      }

      if (isolatedNodes.length > 0 && gatherIsolated) {
        const sortedIsolated = sortNodesForGrid(isolatedNodes);
        placeNodesInGrid(
          sortedIsolated,
          startX,
          nextBlockY,
          spacing.isolatedCols,
          spacing.rowGap,
          spacing.rowGap,
          nodeMap,
        );
      }
    }

    // Keep root arrangement anchored around original movable center before locked collision polish.
    if (!parentId && originalMovableBounds && movableTargetChildren.length > 0) {
      const arrangedMovableBounds = getNodesBounds(movableTargetChildren);
      const originalCenter = getBoundsCenter(originalMovableBounds);
      const arrangedCenter = getBoundsCenter(arrangedMovableBounds);
      const deltaX = snapValue(originalCenter.x - arrangedCenter.x);
      const deltaY = snapValue(originalCenter.y - arrangedCenter.y);

      if (deltaX !== 0 || deltaY !== 0) {
        for (const node of movableTargetChildren) {
          node.position = {
            x: normalizeZero(snapValue(node.position.x + deltaX)),
            y: normalizeZero(snapValue(node.position.y + deltaY)),
          };
        }
      }
    }

    // Ensure movable nodes do not land on top of locked nodes in the same scope.
    if (lockedDirectChildren.length > 0 && movableTargetChildren.length > 0) {
      resolveOverlapWithLockedNodes(movableTargetChildren, lockedDirectChildren, spacing.rowGap);
    }

    if (!parentId) return;

    const groupNode = nodeMap.get(parentId);
    if (groupNode?.type !== 'group') return;

    if (groupNode.data?.collapsed) {
      const collapsedSize = getCollapsedGroupNodeSize(groupNode);
      if (!isNodeLocked(groupNode)) {
        groupNode.width = collapsedSize.width;
        groupNode.height = collapsedSize.height;
      }
      return;
    }

    const minSize = getNodeDefaultSize('group');
    let maxX = GROUP_CONTENT_INSET_X;
    let maxY = getGroupTopInset(groupNode);

    for (const child of directChildren) {
      const size = getEffectiveNodeSize(child);
      maxX = Math.max(maxX, child.position.x + size.width);
      maxY = Math.max(maxY, child.position.y + size.height);
    }

    if (!isNodeLocked(groupNode)) {
      groupNode.width = Math.max(minSize.w, snapUpToGrid(maxX + GROUP_CONTENT_INSET_X));
      groupNode.height = Math.max(minSize.h, snapUpToGrid(maxY + GROUP_CONTENT_INSET_BOTTOM));
    }
  };

  arrangeScope(undefined);

  return enforceGroupLayout(nextNodes).map((node) => ({
    ...node,
    position: {
      x: normalizeZero(node.position.x),
      y: normalizeZero(node.position.y),
    },
  }));
}

/**
 * Align or evenly distribute a multi-selected set of nodes.
 * Locked nodes are ignored; nodes within the same parent scope align together.
 */
export function alignSelectedNodesList(nodes: Node[], action: NodeAlignAction, selectedNodeIds?: string[]): Node[] {
  const nextNodes = nodes.map((node) => ({
    ...node,
    position: { ...node.position },
  }));
  const nodeMap = new Map(nextNodes.map((node) => [node.id, node]));
  const selectedSet = new Set(
    selectedNodeIds?.length ? selectedNodeIds : nextNodes.filter((node) => node.selected).map((node) => node.id),
  );

  // Only align top-level nodes of the selection (skip descendants if their parent group is also selected).
  const targetNodes = nextNodes.filter((node) => {
    if (!selectedSet.has(node.id)) return false;
    if (isNodeLockedWithAncestors(node.id, nodeMap)) return false;
    let parentId = getNodeParentId(node);
    while (parentId) {
      if (selectedSet.has(parentId)) return false;
      const parent = nodeMap.get(parentId);
      parentId = parent ? getNodeParentId(parent) : undefined;
    }
    return true;
  });

  if (targetNodes.length < 2) return nodes;

  // Group by parentId so sibling nodes align cleanly within their own coordinate space.
  const byParent = new Map<string, Node[]>();
  for (const node of targetNodes) {
    const key = getNodeParentId(node) ?? '__root__';
    byParent.set(key, [...(byParent.get(key) || []), node]);
  }

  for (const group of byParent.values()) {
    if (group.length < 2) continue;

    const metrics = group.map((node) => {
      const size = getEffectiveNodeSize(node);
      return {
        node,
        width: size.width,
        height: size.height,
        left: node.position.x,
        right: node.position.x + size.width,
        top: node.position.y,
        bottom: node.position.y + size.height,
      };
    });

    const minX = Math.min(...metrics.map((m) => m.left));
    const maxX = Math.max(...metrics.map((m) => m.right));
    const minY = Math.min(...metrics.map((m) => m.top));
    const maxY = Math.max(...metrics.map((m) => m.bottom));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    if (action === 'align-left') {
      const x = snapValue(minX);
      for (const m of metrics) m.node.position.x = normalizeZero(x);
    } else if (action === 'align-center-x') {
      for (const m of metrics) {
        m.node.position.x = normalizeZero(snapValue(centerX - m.width / 2));
      }
    } else if (action === 'align-right') {
      const targetRight = snapValue(maxX);
      for (const m of metrics) {
        m.node.position.x = normalizeZero(snapValue(targetRight - m.width));
      }
    } else if (action === 'align-top') {
      const y = snapValue(minY);
      for (const m of metrics) m.node.position.y = normalizeZero(y);
    } else if (action === 'align-center-y') {
      for (const m of metrics) {
        m.node.position.y = normalizeZero(snapValue(centerY - m.height / 2));
      }
    } else if (action === 'align-bottom') {
      const targetBottom = snapValue(maxY);
      for (const m of metrics) {
        m.node.position.y = normalizeZero(snapValue(targetBottom - m.height));
      }
    } else if (action === 'distribute-x') {
      const sorted = [...metrics].sort((a, b) => a.left - b.left || a.top - b.top);
      const totalWidth = sorted.reduce((sum, m) => sum + m.width, 0);
      const span = sorted[sorted.length - 1].right - sorted[0].left;
      const rawGap = (span - totalWidth) / Math.max(1, sorted.length - 1);
      const gap = Math.max(GRID_SIZE, rawGap);
      let cursorX = sorted[0].left;
      for (let i = 0; i < sorted.length; i++) {
        if (i === 0) {
          cursorX = sorted[0].left + sorted[0].width + gap;
          continue;
        }
        sorted[i].node.position.x = normalizeZero(snapValue(cursorX));
        cursorX += sorted[i].width + gap;
      }
    } else if (action === 'distribute-y') {
      const sorted = [...metrics].sort((a, b) => a.top - b.top || a.left - b.left);
      const totalHeight = sorted.reduce((sum, m) => sum + m.height, 0);
      const span = sorted[sorted.length - 1].bottom - sorted[0].top;
      const rawGap = (span - totalHeight) / Math.max(1, sorted.length - 1);
      const gap = Math.max(GRID_SIZE, rawGap);
      let cursorY = sorted[0].top;
      for (let i = 0; i < sorted.length; i++) {
        if (i === 0) {
          cursorY = sorted[0].top + sorted[0].height + gap;
          continue;
        }
        sorted[i].node.position.y = normalizeZero(snapValue(cursorY));
        cursorY += sorted[i].height + gap;
      }
    }
  }

  return enforceGroupLayout(nextNodes).map((node) => ({
    ...node,
    position: {
      x: normalizeZero(node.position.x),
      y: normalizeZero(node.position.y),
    },
  }));
}
