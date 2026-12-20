import type { Edge, Node } from '@xyflow/react';
import {
  DEFAULT_WORKFLOW_NAME,
  GRID_SIZE,
  getNodeAutoExpandedSize,
  getNodeDefaultSize,
  NODE_REGISTRY,
} from '@/domains/workflow/lib/constants';
import {
  expandNodeIdsWithDescendants,
  getAbsoluteNodePosition as getAbsolutePosition,
} from '@/domains/workflow/lib/graphHierarchy';
import {
  constrainChildNodeToGroupContent,
  constrainGroupChildPositions,
  enforceGroupLayout,
  GROUP_CONTENT_INSET_BOTTOM,
  GROUP_CONTENT_INSET_X,
  getEffectiveNodeSize,
  getGroupContentBounds,
  getGroupTopInset,
  pushRootNodeOutsideGroupAreas,
} from '@/domains/workflow/lib/groupLayout';
import { type GroupPortSide, normalizeGroupPortNodes, updateGroupPortList } from '@/domains/workflow/lib/groupPorts';
import { remapImageBindings } from '@/domains/workflow/lib/promptImageBindings';
import { gid } from '@/domains/workflow/lib/store/helpers';
import type { WorkflowState } from '@/domains/workflow/lib/store/types';

export { alignSelectedNodesList, autoArrangeNodes } from '@/domains/workflow/lib/canvasLayout';

export const FORCE_DISABLED_NODE_TYPES = new Set<string>();

function snapDownToGrid(value: number) {
  return Math.floor(value / GRID_SIZE) * GRID_SIZE;
}

function snapUpToGrid(value: number) {
  return Math.ceil(value / GRID_SIZE) * GRID_SIZE;
}

export type WorkflowStoreEditorActions = Pick<
  WorkflowState,
  | 'setWorkflowName'
  | 'addNode'
  | 'duplicateNode'
  | 'autoArrangeWorkflow'
  | 'alignSelectedNodes'
  | 'updateNodeData'
  | 'editIoImage'
  | 'setNodeSize'
  | 'resetNodeSize'
  | 'removeNode'
  | 'removeNodes'
  | 'removeNodeWithoutReconnect'
  | 'removeNodesWithoutReconnect'
  | 'detachNodeFromChain'
  | 'insertNodeOnEdge'
  | 'addEdge'
  | 'removeEdge'
  | 'selectNode'
  | 'duplicateNodes'
  | 'createNodeGroup'
  | 'adoptNodesIntoGroup'
  | 'fitGroupToContent'
  | 'setGroupColor'
  | 'toggleGroupCollapsed'
  | 'updateGroupPort'
  | 'ungroupNodes'
  | 'releaseNodesFromGroup'
  | 'toggleNodesLocked'
  | 'toggleNodesDisabled'
  | 'onNodesChange'
  | 'onEdgesChange'
  | 'setNodeExecStatus'
  | 'clearAllExecStatus'
  | 'setExecuting'
  | 'setExecutionResult'
  | 'addExecutionLog'
  | 'clearExecutionLogs'
  | 'applyEditorSnapshot'
  | 'newWorkflow'
  | 'markWorkflowDirty'
  | 'setShowDebugSizes'
  | 'setSnapToGridEnabled'
  | 'setEdgeStyle'
  | 'fetchModels'
  | 'setAvailableModels'
  | 'setProjectModels'
  | 'persistLocalDraft'
>;

function getMergeInputCount(node: Node, edges: Edge[]) {
  const nodeDef = NODE_REGISTRY.find((item) => item.type === node.type);
  if (!nodeDef?.maxInputs) return null;

  let maxConnectedIdx = 0;
  for (const edge of edges) {
    if (edge.target !== node.id || !edge.targetHandle) continue;

    const idx = Number.parseInt(edge.targetHandle.replace('item', ''), 10);
    if (Number.isFinite(idx) && idx > maxConnectedIdx) {
      maxConnectedIdx = idx;
    }
  }

  return Math.min(nodeDef.maxInputs, Math.max(1, maxConnectedIdx + 1));
}

function getDynamicInputIndex(handleId: string | null | undefined) {
  const match = String(handleId || '').match(/^item(\d+)$/);
  if (!match) return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) ? value : null;
}

export function compactDynamicInputEdges(nodes: Node[], edges: Edge[]) {
  const dynamicNodeIds = new Set(
    nodes
      .filter((node) => {
        const nodeDef = NODE_REGISTRY.find((item) => item.type === node.type);
        return Boolean(nodeDef?.maxInputs);
      })
      .map((node) => node.id),
  );
  if (dynamicNodeIds.size === 0) return edges;

  const incomingByTarget = new Map<string, Edge[]>();
  for (const edge of edges) {
    if (!dynamicNodeIds.has(edge.target) || getDynamicInputIndex(edge.targetHandle) === null) continue;
    incomingByTarget.set(edge.target, [...(incomingByTarget.get(edge.target) || []), edge]);
  }
  if (incomingByTarget.size === 0) return edges;

  const nextHandleByEdgeId = new Map<string, string>();
  for (const incomingEdges of incomingByTarget.values()) {
    incomingEdges
      .sort(
        (edgeA, edgeB) =>
          (getDynamicInputIndex(edgeA.targetHandle) ?? Number.MAX_SAFE_INTEGER) -
          (getDynamicInputIndex(edgeB.targetHandle) ?? Number.MAX_SAFE_INTEGER),
      )
      .forEach((edge, index) => {
        nextHandleByEdgeId.set(edge.id, `item${index + 1}`);
      });
  }

  let didChange = false;
  const compactedEdges = edges.map((edge) => {
    const nextHandle = nextHandleByEdgeId.get(edge.id);
    if (!nextHandle || edge.targetHandle === nextHandle) return edge;
    didChange = true;
    return {
      ...edge,
      targetHandle: nextHandle,
    };
  });

  return didChange ? compactedEdges : edges;
}

export function normalizeMergeNodeSizes(nodes: Node[], edges: Edge[]) {
  return nodes.map((node) => {
    const nextInputCount = getMergeInputCount(node, edges);
    if (nextInputCount === null) return node;

    const resolvedInputCount = nextInputCount ?? 1;
    const minSize = getNodeAutoExpandedSize(node.type || '', resolvedInputCount, 1);
    const currentInputCount = (node.data.inputCount as number) || 1;
    const nextWidth = typeof node.width === 'number' ? Math.max(node.width, minSize.w) : minSize.w;
    const nextHeight = typeof node.height === 'number' ? Math.max(node.height, minSize.h) : minSize.h;

    if (currentInputCount === resolvedInputCount && nextWidth === node.width && nextHeight === node.height) {
      return node;
    }

    return {
      ...node,
      width: nextWidth,
      height: nextHeight,
      data: {
        ...node.data,
        inputCount: resolvedInputCount,
      },
    };
  });
}

export function normalizeEditorNodes(nodes: Node[], edges: Edge[]) {
  const sized = normalizeMergeNodeSizes(nodes, edges);
  const hasLegacyPorts = sized.some(
    (node) => node.type === 'group' && ('groupInputs' in node.data || 'groupOutputs' in node.data),
  );
  return constrainGroupChildPositions(hasLegacyPorts ? normalizeGroupPortNodes(sized, edges) : sized);
}

export function expandNodeActionIds(nodes: Node[], nodeIds: string[]) {
  return expandNodeIdsWithDescendants(nodes, nodeIds);
}

export function isNodeLocked(node: Node | undefined) {
  return Boolean(node?.data?.locked);
}

export function isNodeLockedWithAncestors(nodeId: string, nodes: Node[]) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  let current = nodeMap.get(nodeId);

  while (current) {
    if (isNodeLocked(current)) return true;
    const parentId = (current as Node & { parentId?: string }).parentId;
    current = parentId ? nodeMap.get(parentId) : undefined;
  }

  return false;
}

export function duplicateNodesWithGroups(nodes: Node[], edges: Edge[], nodeIds: string[]) {
  const expandedIds = expandNodeActionIds(nodes, nodeIds);
  if (expandedIds.length === 0) return { nodes: [], edges: [] };

  const selectedSet = new Set(expandedIds);
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const positionMemo = new Map<string, { x: number; y: number }>();
  const idMap = new Map<string, string>();

  for (const nodeId of expandedIds) {
    idMap.set(nodeId, `node_${gid()}`);
  }

  const remapGroupData = (data: Record<string, unknown> | undefined) => {
    if (!data) return data;

    let nextData = { ...data };
    for (const side of ['input', 'output'] as GroupPortSide[]) {
      nextData = {
        ...nextData,
        ...updateGroupPortList(nextData, side, (ports) =>
          ports.map((port) => ({
            ...port,
            insideLinks: port.insideLinks.map((link) => ({
              ...link,
              nodeId: idMap.get(link.nodeId) || link.nodeId,
            })),
            outsideLinks: port.outsideLinks.map((link) => ({
              ...link,
              nodeId: idMap.get(link.nodeId) || link.nodeId,
            })),
          })),
        ),
      };
    }

    return nextData;
  };

  const duplicatedNodes = nodes
    .filter((node) => selectedSet.has(node.id))
    .map((node) => {
      const absolutePosition = getAbsolutePosition(node.id, nodeMap, positionMemo);
      const parentId = (node as Node & { parentId?: string }).parentId;
      const nextParentId = parentId && idMap.has(parentId) ? idMap.get(parentId) : undefined;

      return {
        ...node,
        id: idMap.get(node.id) || `node_${gid()}`,
        position: nextParentId
          ? { ...node.position }
          : {
              x: absolutePosition.x + 48,
              y: absolutePosition.y + 48,
            },
        parentId: nextParentId,
        extent: nextParentId ? 'parent' : undefined,
        data:
          node.type === 'group'
            ? remapGroupData(node.data as Record<string, unknown> | undefined) || {}
            : (node.data as Record<string, unknown> | undefined) || {},
        selected: true,
      } satisfies Node;
    });

  const internalEdges = edges.filter((edge) => selectedSet.has(edge.source) && selectedSet.has(edge.target));
  const duplicatedEdges = internalEdges.map((edge) => ({
    ...edge,
    id: `edge_${gid()}`,
    source: idMap.get(edge.source) || edge.source,
    target: idMap.get(edge.target) || edge.target,
  }));
  const edgeIds = new Map(internalEdges.map((edge, i) => [edge.id, duplicatedEdges[i].id]));
  return {
    nodes: normalizeEditorNodes(remapImageBindings(duplicatedNodes, edgeIds), duplicatedEdges),
    edges: duplicatedEdges,
  };
}

export function buildGroupForNodes(nodes: Node[], edges: Edge[], nodeIds: string[]) {
  const targetIds = [...new Set(nodeIds)];
  const selectedNodes = nodes.filter((node) => targetIds.includes(node.id) && node.type !== 'group');
  if (selectedNodes.length < 2) return null;

  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const positionMemo = new Map<string, { x: number; y: number }>();
  const contentPaddingX = GROUP_CONTENT_INSET_X;
  const selectedSet = new Set(selectedNodes.map((node) => node.id));
  const contentPaddingTop = getGroupTopInset();
  const contentPaddingBottom = GROUP_CONTENT_INSET_BOTTOM;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const node of selectedNodes) {
    const absolutePosition = getAbsolutePosition(node.id, nodeMap, positionMemo);
    const size = getEffectiveNodeSize(node);
    minX = Math.min(minX, absolutePosition.x);
    minY = Math.min(minY, absolutePosition.y);
    maxX = Math.max(maxX, absolutePosition.x + size.width);
    maxY = Math.max(maxY, absolutePosition.y + size.height);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const minSize = getNodeDefaultSize('group');
  const groupId = `node_${gid()}`;
  const groupPosition = {
    x: snapDownToGrid(minX - contentPaddingX),
    y: snapDownToGrid(minY - contentPaddingTop),
  };
  const groupWidth = Math.max(minSize.w, snapUpToGrid(maxX - minX + contentPaddingX * 2));
  const groupHeight = Math.max(minSize.h, snapUpToGrid(maxY - minY + contentPaddingTop + contentPaddingBottom));

  const groupNode: Node = {
    id: groupId,
    type: 'group',
    position: groupPosition,
    width: groupWidth,
    height: groupHeight,
    data: {
      title: '节点组',
      collapsed: false,
    },
    selected: true,
  };

  const updatedNodes = nodes.map((node) => {
    if (!selectedSet.has(node.id)) {
      return pushRootNodeOutsideGroupAreas(node, [groupNode, ...nodes]);
    }

    const absolutePosition = getAbsolutePosition(node.id, nodeMap, positionMemo);
    const bounds = getGroupContentBounds(groupNode, node);
    const relativePosition = {
      x: Math.min(Math.max(absolutePosition.x - groupPosition.x, bounds.minX), bounds.maxX),
      y: Math.min(Math.max(absolutePosition.y - groupPosition.y, bounds.minY), bounds.maxY),
    };

    return constrainChildNodeToGroupContent(
      {
        ...node,
        position: relativePosition,
        parentId: groupId,
        selected: false,
      } as Node,
      groupNode,
    );
  });

  return {
    groupNode,
    nodes: normalizeEditorNodes(enforceGroupLayout([groupNode, ...updatedNodes]), edges),
    edges: edges,
  };
}

export function ungroupGroupNodes(nodes: Node[], groupIds: string[]) {
  const targetGroups = new Set(groupIds.filter((id) => nodes.some((node) => node.id === id && node.type === 'group')));
  if (targetGroups.size === 0) return nodes;

  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const positionMemo = new Map<string, { x: number; y: number }>();

  return nodes.flatMap((node) => {
    if (targetGroups.has(node.id)) return [];

    const parentId = (node as Node & { parentId?: string }).parentId;
    if (parentId && targetGroups.has(parentId)) {
      const absolutePosition = getAbsolutePosition(node.id, nodeMap, positionMemo);
      return [
        {
          ...node,
          parentId: undefined,
          extent: undefined,
          position: absolutePosition,
          selected: true,
        } satisfies Node,
      ];
    }

    return [node];
  });
}

export const EMPTY_WORKFLOW_SNAPSHOT = {
  workflowName: DEFAULT_WORKFLOW_NAME,
  nodes: [],
  edges: [],
};
