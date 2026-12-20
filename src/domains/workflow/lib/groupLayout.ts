import type { Node } from '@xyflow/react';
import { GRID_SIZE, getNodeDefaultSize } from '@/domains/workflow/lib/constants';

export const GROUP_SAFE_MARGIN = GRID_SIZE;
export const GROUP_HEADER_HEIGHT = 44;
export const GROUP_CONTENT_INSET_X = 20;
export const GROUP_CONTENT_INSET_BOTTOM = 20;
const GROUP_TOP_GAP = 12;
const GROUP_BORDER = 1;

export const GROUP_EXPANDED_LAYOUT = { padding: 10, gap: 8 };
export const GROUP_COLLAPSED_LAYOUT = { padding: 5, gap: 0 };
const GROUP_EXCLUSION_MARGIN = GROUP_SAFE_MARGIN;

export type GroupColorId = 'neutral' | 'blue' | 'purple' | 'amber' | 'emerald' | 'rose';

export interface GroupColorPreset {
  id: GroupColorId;
  label: string;
  color: string;
}

export const GROUP_COLOR_PRESETS: GroupColorPreset[] = [
  { id: 'neutral', label: '默认', color: '#8E8E93' },
  { id: 'blue', label: '蓝 · 文本', color: '#3B82F6' },
  { id: 'purple', label: '紫 · 图像', color: '#8B5CF6' },
  { id: 'amber', label: '琥珀 · 视频', color: '#F59E0B' },
  { id: 'emerald', label: '翠绿 · 音频', color: '#10B981' },
  { id: 'rose', label: '玫红 · 质检', color: '#EC4899' },
];

export function resolveGroupColorId(data?: Record<string, unknown>): GroupColorId {
  const raw = typeof data?.groupColor === 'string' ? data.groupColor : '';
  const found = GROUP_COLOR_PRESETS.find((preset) => preset.id === raw);
  return found ? found.id : 'neutral';
}

export function resolveGroupColor(data?: Record<string, unknown>): string {
  const id = resolveGroupColorId(data);
  return GROUP_COLOR_PRESETS.find((preset) => preset.id === id)?.color ?? GROUP_COLOR_PRESETS[0].color;
}

function snapValue(value: number) {
  return Math.round(value / GRID_SIZE) * GRID_SIZE;
}

function snapDownToGrid(value: number) {
  return Math.floor(value / GRID_SIZE) * GRID_SIZE;
}

function snapUpToGrid(value: number) {
  return Math.ceil(value / GRID_SIZE) * GRID_SIZE;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export function getEffectiveNodeSize(node: Node) {
  if (node.type === 'group' && node.data?.collapsed) {
    return getCollapsedGroupNodeSize(node);
  }

  const inputCount = typeof node.data?.inputCount === 'number' ? node.data.inputCount : 1;
  const minSize = getNodeDefaultSize(node.type || '', inputCount);
  const measuredWidth =
    node.type !== 'group' && typeof node.measured?.width === 'number' && Number.isFinite(node.measured.width)
      ? node.measured.width
      : undefined;
  const measuredHeight =
    node.type !== 'group' && typeof node.measured?.height === 'number' && Number.isFinite(node.measured.height)
      ? node.measured.height
      : undefined;
  const explicitWidth = typeof node.width === 'number' && Number.isFinite(node.width) ? node.width : undefined;
  const explicitHeight = typeof node.height === 'number' && Number.isFinite(node.height) ? node.height : undefined;
  const width = measuredWidth ?? explicitWidth ?? minSize.w;
  const height = measuredHeight ?? explicitHeight ?? minSize.h;

  return {
    width: Math.max(width, minSize.w),
    height: Math.max(height, minSize.h),
  };
}

export function getGroupContentBounds(groupNode: Node, childNode?: Node) {
  const groupSize = getEffectiveNodeSize(groupNode);
  const childSize = childNode ? getEffectiveNodeSize(childNode) : { width: 0, height: 0 };
  const minX = GROUP_CONTENT_INSET_X;
  const minY = getGroupTopInset(groupNode);
  const maxX = Math.max(minX, groupSize.width - GROUP_CONTENT_INSET_X - childSize.width);
  const maxY = Math.max(minY, groupSize.height - GROUP_CONTENT_INSET_BOTTOM - childSize.height);
  return { minX, minY, maxX, maxY };
}

export function getGroupTopInset(_groupNode?: Pick<Node, 'data'>) {
  return GROUP_BORDER + GROUP_EXPANDED_LAYOUT.padding + GROUP_HEADER_HEIGHT + GROUP_TOP_GAP;
}

export function getCollapsedGroupNodeSize(_node: Pick<Node, 'data'>) {
  return {
    width: GRID_SIZE * 13,
    height: GROUP_HEADER_HEIGHT + 2 * (GROUP_COLLAPSED_LAYOUT.padding + GROUP_BORDER),
  };
}

/**
 * Find the expanded, unlocked group that contains the center of a dragged root non-group node.
 */
export function findDropTargetGroup(draggedNode: Node, nodes: Node[]): string | null {
  const parentId = (draggedNode as Node & { parentId?: string }).parentId;
  if (parentId || draggedNode.type === 'group') return null;

  const draggedSize = getEffectiveNodeSize(draggedNode);
  const centerX = draggedNode.position.x + draggedSize.width / 2;
  const centerY = draggedNode.position.y + draggedSize.height / 2;

  let bestMatch: { id: string; area: number } | null = null;
  for (const candidate of nodes) {
    if (candidate.type !== 'group' || candidate.id === draggedNode.id) continue;
    if (candidate.data?.collapsed || candidate.data?.locked) continue;

    const size = getEffectiveNodeSize(candidate);
    const inside =
      centerX >= candidate.position.x &&
      centerX <= candidate.position.x + size.width &&
      centerY >= candidate.position.y &&
      centerY <= candidate.position.y + size.height;
    if (!inside) continue;

    const area = size.width * size.height;
    if (!bestMatch || area < bestMatch.area) {
      bestMatch = { id: candidate.id, area };
    }
  }

  return bestMatch?.id ?? null;
}

/**
 * Adopt root non-group nodes into an expanded, unlocked target group.
 * Expands the group only if the current frame cannot comfortably hold the adopted node(s).
 */
export function adoptNodesIntoGroupList(nodes: Node[], nodeIds: string[], groupId: string): Node[] {
  const targetGroup = nodes.find((node) => node.id === groupId && node.type === 'group');
  if (!targetGroup || targetGroup.data?.collapsed || targetGroup.data?.locked) return nodes;

  const adoptSet = new Set(
    nodeIds.filter((id) => {
      const candidate = nodes.find((node) => node.id === id);
      if (!candidate || candidate.type === 'group' || candidate.id === groupId) return false;
      const candidateParent = (candidate as Node & { parentId?: string }).parentId;
      return !candidateParent && !candidate.data?.locked;
    }),
  );
  if (adoptSet.size === 0) return nodes;

  const topInset = getGroupTopInset(targetGroup);
  const currentGroupSize = getEffectiveNodeSize(targetGroup);
  let nextGroupWidth = currentGroupSize.width;
  let nextGroupHeight = currentGroupSize.height;

  // Pre-compute required size if the dropped node(s) are wider/taller than the group safe area.
  const tentativeRelativePositions = new Map<string, { x: number; y: number }>();
  for (const node of nodes) {
    if (!adoptSet.has(node.id)) continue;
    const nodeSize = getEffectiveNodeSize(node);
    const relX = Math.max(GROUP_CONTENT_INSET_X, snapValue(node.position.x - targetGroup.position.x));
    const relY = Math.max(topInset, snapValue(node.position.y - targetGroup.position.y));
    tentativeRelativePositions.set(node.id, { x: relX, y: relY });

    const minRequiredW = GROUP_CONTENT_INSET_X * 2 + nodeSize.width;
    const minRequiredH = topInset + GROUP_CONTENT_INSET_BOTTOM + nodeSize.height;
    if (nextGroupWidth < minRequiredW) {
      nextGroupWidth = snapUpToGrid(minRequiredW);
    }
    if (nextGroupHeight < minRequiredH) {
      nextGroupHeight = snapUpToGrid(minRequiredH);
    }
  }

  const resizedGroup: Node = {
    ...targetGroup,
    width: nextGroupWidth,
    height: nextGroupHeight,
  };

  const nextNodes = nodes.map((node) => {
    if (node.id === groupId) return resizedGroup;
    if (!adoptSet.has(node.id)) return node;

    const rel = tentativeRelativePositions.get(node.id) ?? { x: GROUP_CONTENT_INSET_X, y: topInset };
    const bounds = getGroupContentBounds(resizedGroup, node);
    const clampedPos = {
      x: clamp(rel.x, bounds.minX, bounds.maxX),
      y: clamp(rel.y, bounds.minY, bounds.maxY),
    };

    return constrainChildNodeToGroupContent(
      {
        ...node,
        position: clampedPos,
        parentId: groupId,
        extent: 'parent',
      } as Node,
      resizedGroup,
    );
  });

  return enforceGroupLayout(nextNodes);
}

/**
 * Shrink or expand an unlocked expanded group snugly around its direct children
 * while keeping children visually anchored at the same absolute canvas positions.
 */
export function fitGroupNodeToChildren(nodes: Node[], groupId: string): Node[] {
  const groupNode = nodes.find((node) => node.id === groupId && node.type === 'group');
  if (!groupNode || groupNode.data?.collapsed || groupNode.data?.locked) return nodes;

  const children = nodes.filter((node) => (node as Node & { parentId?: string }).parentId === groupId);
  const minSize = getNodeDefaultSize('group');
  const topInset = getGroupTopInset(groupNode);

  if (children.length === 0) {
    return nodes.map((node) =>
      node.id === groupId
        ? {
            ...node,
            width: minSize.w,
            height: minSize.h,
          }
        : node,
    );
  }

  let minAbsX = Number.POSITIVE_INFINITY;
  let minAbsY = Number.POSITIVE_INFINITY;
  let maxAbsX = Number.NEGATIVE_INFINITY;
  let maxAbsY = Number.NEGATIVE_INFINITY;

  for (const child of children) {
    const size = getEffectiveNodeSize(child);
    const absX = groupNode.position.x + child.position.x;
    const absY = groupNode.position.y + child.position.y;
    minAbsX = Math.min(minAbsX, absX);
    minAbsY = Math.min(minAbsY, absY);
    maxAbsX = Math.max(maxAbsX, absX + size.width);
    maxAbsY = Math.max(maxAbsY, absY + size.height);
  }

  const nextGroupX = snapDownToGrid(minAbsX - GROUP_CONTENT_INSET_X);
  const nextGroupY = snapDownToGrid(minAbsY - topInset);
  const deltaX = nextGroupX - groupNode.position.x;
  const deltaY = nextGroupY - groupNode.position.y;

  const contentRight = maxAbsX - nextGroupX;
  const contentBottom = maxAbsY - nextGroupY;
  const nextWidth = Math.max(minSize.w, snapUpToGrid(contentRight + GROUP_CONTENT_INSET_X));
  const nextHeight = Math.max(minSize.h, snapUpToGrid(contentBottom + GROUP_CONTENT_INSET_BOTTOM));

  const updatedGroup: Node = {
    ...groupNode,
    position: { x: nextGroupX, y: nextGroupY },
    width: nextWidth,
    height: nextHeight,
  };

  const nextNodes = nodes.map((node) => {
    if (node.id === groupId) return updatedGroup;
    if ((node as Node & { parentId?: string }).parentId === groupId) {
      return constrainChildNodeToGroupContent(
        {
          ...node,
          position: {
            x: node.position.x - deltaX,
            y: node.position.y - deltaY,
          },
        },
        updatedGroup,
      );
    }
    return node;
  });

  return enforceGroupLayout(nextNodes);
}

export function constrainGroupChildPositions(nodes: Node[]): Node[] {
  const groups = new Map(nodes.filter((node) => node.type === 'group').map((node) => [node.id, node]));
  return nodes.map((node) => {
    const group = node.parentId ? groups.get(node.parentId) : undefined;
    return group && !group.data.collapsed ? constrainChildPosition(node, group) : node;
  });
}

function constrainChildPosition<T extends Node>(node: T, group: Node): T {
  const bounds = getGroupContentBounds(group, node);
  const x = clamp(node.position.x, bounds.minX, bounds.maxX);
  const y = clamp(node.position.y, bounds.minY, bounds.maxY);
  return x === node.position.x && y === node.position.y ? node : { ...node, position: { x, y } };
}

export function constrainChildNodeSizeToGroupContent<T extends Node>(node: T, groupNode: Node): T {
  if (groupNode.data?.collapsed) return node;

  const groupSize = getEffectiveNodeSize(groupNode);
  const maxWidth = Math.max(GRID_SIZE * 2, groupSize.width - GROUP_CONTENT_INSET_X * 2);
  const maxHeight = Math.max(
    GRID_SIZE * 2,
    groupSize.height - getGroupTopInset(groupNode) - GROUP_CONTENT_INSET_BOTTOM,
  );
  const currentSize = getEffectiveNodeSize(node);

  return {
    ...node,
    width: Math.min(currentSize.width, maxWidth),
    height: Math.min(currentSize.height, maxHeight),
  } as T;
}

export function constrainChildNodeToGroupContent<T extends Node>(node: T, groupNode: Node): T {
  if (groupNode.data?.collapsed) {
    if ((node as Node & { extent?: unknown }).extent === 'parent') return node;
    return {
      ...node,
      extent: 'parent',
    } as T;
  }

  const constrainedNode = constrainChildPosition(constrainChildNodeSizeToGroupContent(node, groupNode), groupNode);
  return constrainedNode.extent === 'parent' ? constrainedNode : { ...constrainedNode, extent: 'parent' };
}

export function pushRootNodeOutsideGroupAreas<T extends Node>(node: T, nodes: Node[]): T {
  const parentId = (node as Node & { parentId?: string }).parentId;
  if (parentId || node.type === 'group') return node;

  const nodeSize = getEffectiveNodeSize(node);
  const groupNodes = nodes.filter((item) => item.type === 'group' && item.id !== node.id);
  let nextPosition = { ...node.position };
  let changed = false;

  for (const group of groupNodes) {
    const groupSize = getEffectiveNodeSize(group);
    const left = group.position.x - GROUP_EXCLUSION_MARGIN;
    const top = group.position.y - GROUP_EXCLUSION_MARGIN;
    const right = group.position.x + groupSize.width + GROUP_EXCLUSION_MARGIN;
    const bottom = group.position.y + groupSize.height + GROUP_EXCLUSION_MARGIN;

    const overlaps =
      nextPosition.x < right &&
      nextPosition.x + nodeSize.width > left &&
      nextPosition.y < bottom &&
      nextPosition.y + nodeSize.height > top;

    if (!overlaps) continue;

    const moveLeft = Math.abs(nextPosition.x + nodeSize.width - left);
    const moveRight = Math.abs(right - nextPosition.x);
    const moveUp = Math.abs(nextPosition.y + nodeSize.height - top);
    const moveDown = Math.abs(bottom - nextPosition.y);
    const minMove = Math.min(moveLeft, moveRight, moveUp, moveDown);

    if (minMove === moveLeft) {
      nextPosition = { ...nextPosition, x: left - nodeSize.width };
    } else if (minMove === moveRight) {
      nextPosition = { ...nextPosition, x: right };
    } else if (minMove === moveUp) {
      nextPosition = { ...nextPosition, y: top - nodeSize.height };
    } else {
      nextPosition = { ...nextPosition, y: bottom };
    }

    changed = true;
  }

  if (!changed) return node;

  return {
    ...node,
    position: {
      x: snapValue(nextPosition.x),
      y: snapValue(nextPosition.y),
    },
  } as T;
}

export function enforceGroupLayout<T extends Node>(nodes: T[]): T[] {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));

  const childrenConstrained = nodes.map((node) => {
    const parentId = (node as Node & { parentId?: string }).parentId;
    if (!parentId) return node;
    const parentNode = nodeMap.get(parentId);
    if (parentNode?.type !== 'group') return node;
    return constrainChildNodeToGroupContent(node, parentNode) as T;
  });

  return childrenConstrained.map((node) => pushRootNodeOutsideGroupAreas(node, childrenConstrained) as T);
}
