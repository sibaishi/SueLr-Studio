import { describe, expect, it } from 'vitest';
import {
  findDropTargetGroup,
  GROUP_CONTENT_INSET_BOTTOM,
  GROUP_CONTENT_INSET_X,
  getGroupTopInset,
  resolveGroupColor,
} from '@/domains/workflow/lib/groupLayout';
import { createWorkflowGroupEditorActions } from '@/domains/workflow/lib/store/editorGroups';
import { createWorkflowStoreHarness } from './testHarness';

describe('workflow store group editor actions', () => {
  it('creates a group around selected nodes and selects the new group', () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'a', type: 'io', position: { x: 84, y: 112 }, data: {} },
        { id: 'b', type: 'io', position: { x: 308, y: 112 }, data: {} },
      ],
    });

    const actions = createWorkflowGroupEditorActions(harness.set, harness.get);
    harness.attachActions(actions);

    const groupId = actions.createNodeGroup(['a', 'b']);

    const state = harness.getState();
    expect(groupId).toBeTruthy();
    expect(state.selectedNodeId).toBe(groupId);
    expect(state.hasUnsavedChanges).toBe(true);
    expect(state.nodes.find((node) => node.id === groupId)?.type).toBe('group');
    expect(state.nodes.find((node) => node.id === 'a')?.parentId).toBe(groupId);
    expect(state.nodes.find((node) => node.id === 'b')?.parentId).toBe(groupId);
  });

  it('keeps direct connections when grouping', () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'source', type: 'io', position: { x: 0, y: 0 }, data: {} },
        { id: 'innerA', type: 'ai', position: { x: 224, y: 0 }, data: {} },
        { id: 'innerB', type: 'io', position: { x: 476, y: 0 }, data: {} },
        { id: 'outside', type: 'io', position: { x: 728, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'source', sourceHandle: 'result', target: 'innerA', targetHandle: 'input' },
        { id: 'e2', source: 'innerA', sourceHandle: 'result', target: 'outside', targetHandle: 'input' },
      ],
    });

    const actions = createWorkflowGroupEditorActions(harness.set, harness.get);
    harness.attachActions(actions);

    const groupId = actions.createNodeGroup(['innerA', 'innerB']);
    const state = harness.getState();
    const groupNode = state.nodes.find((node) => node.id === groupId);
    expect(groupNode?.data).toEqual({ title: '节点组', collapsed: false });
    expect(state.edges).toEqual([
      expect.objectContaining({ id: 'e1', source: 'source', target: 'innerA' }),
      expect.objectContaining({ id: 'e2', source: 'innerA', target: 'outside' }),
    ]);
  });

  it('ungroups children back to root nodes with absolute positions', () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        {
          id: 'group',
          type: 'group',
          position: { x: 56, y: 84 },
          width: 392,
          height: 280,
          data: {},
        },
        {
          id: 'child',
          type: 'io',
          position: { x: 84, y: 112 },
          parentId: 'group',
          extent: 'parent',
          data: {},
        },
      ],
      selectedNodeId: 'group',
    });

    const actions = createWorkflowGroupEditorActions(harness.set, harness.get);
    harness.attachActions(actions);

    actions.ungroupNodes(['group']);

    const state = harness.getState();
    expect(state.nodes).toHaveLength(1);
    expect(state.nodes[0]?.id).toBe('child');
    expect(state.nodes[0]?.parentId).toBeUndefined();
    expect(state.nodes[0]?.position).toEqual({ x: 140, y: 196 });
    expect(state.selectedNodeId).toBeNull();
    expect(state.hasUnsavedChanges).toBe(true);
  });

  it('restores fan-out group input edges with unique ids when ungrouping', () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'source', type: 'io', position: { x: 0, y: 0 }, data: {} },
        {
          id: 'group',
          type: 'group',
          position: { x: 220, y: 0 },
          data: {
            groupInputs: [
              {
                id: 'port_in',
                label: 'Input 1',
                type: 'any',
                insideLinks: [
                  { nodeId: 'innerA', handleId: 'input' },
                  { nodeId: 'innerB', handleId: 'input' },
                ],
                outsideLinks: [{ nodeId: 'source', handleId: 'result' }],
              },
            ],
          },
        },
        { id: 'innerA', type: 'ai', position: { x: 56, y: 84 }, parentId: 'group', extent: 'parent', data: {} },
        { id: 'innerB', type: 'ai', position: { x: 56, y: 252 }, parentId: 'group', extent: 'parent', data: {} },
      ],
      edges: [
        {
          id: 'edge_outside_group',
          source: 'source',
          sourceHandle: 'result',
          target: 'group',
          targetHandle: 'group-port:input:external:port_in',
        },
        {
          id: 'edge_group_inner_a',
          source: 'group',
          sourceHandle: 'group-port:input:internal:port_in',
          target: 'innerA',
          targetHandle: 'input',
        },
        {
          id: 'edge_group_inner_b',
          source: 'group',
          sourceHandle: 'group-port:input:internal:port_in',
          target: 'innerB',
          targetHandle: 'input',
        },
      ],
    });

    const actions = createWorkflowGroupEditorActions(harness.set, harness.get);
    harness.attachActions(actions);

    actions.ungroupNodes(['group']);

    const state = harness.getState();
    const edgeIds = state.edges.map((edge) => edge.id);
    expect(new Set(edgeIds).size).toBe(edgeIds.length);
    expect(state.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({
        source: 'source',
        sourceHandle: 'result',
        target: 'innerA',
        targetHandle: 'input',
      }),
      expect.objectContaining({
        source: 'source',
        sourceHandle: 'result',
        target: 'innerB',
        targetHandle: 'input',
      }),
    ]));
    expect(state.edges).toHaveLength(2);
  });

  it('detects drop target groups and ignores collapsed or locked groups', () => {
    const nodes = [
      { id: 'openGroup', type: 'group', position: { x: 100, y: 100 }, width: 600, height: 500, data: {} },
      {
        id: 'lockedGroup',
        type: 'group',
        position: { x: 800, y: 100 },
        width: 600,
        height: 500,
        data: { locked: true },
      },
      {
        id: 'collapsedGroup',
        type: 'group',
        position: { x: 1500, y: 100 },
        width: 364,
        height: 92,
        data: { collapsed: true },
      },
      { id: 'dragged', type: 'io', position: { x: 180, y: 180 }, data: {} },
    ];

    expect(findDropTargetGroup(nodes[3], nodes)).toBe('openGroup');
    expect(findDropTargetGroup({ ...nodes[3], position: { x: 900, y: 180 } }, nodes)).toBeNull();
    expect(findDropTargetGroup({ ...nodes[3], position: { x: 1520, y: 110 } }, nodes)).toBeNull();
  });

  it('adopts dropped root nodes into an expanded group within its safe content bounds', () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'group', type: 'group', position: { x: 112, y: 112 }, width: 700, height: 560, data: {} },
        { id: 'loose', type: 'io', position: { x: 224, y: 224 }, data: {} },
      ],
    });

    const actions = createWorkflowGroupEditorActions(harness.set, harness.get);
    harness.attachActions(actions);

    actions.adoptNodesIntoGroup(['loose'], 'group');

    const state = harness.getState();
    const adopted = state.nodes.find((node) => node.id === 'loose');
    expect(adopted?.parentId).toBe('group');
    expect(adopted?.extent).toBe('parent');
    expect(adopted?.position.x).toBeGreaterThanOrEqual(GROUP_CONTENT_INSET_X);
    expect(adopted?.position.y).toBeGreaterThanOrEqual(getGroupTopInset());
    expect(state.hasUnsavedChanges).toBe(true);
  });

  it('fits a group frame snugly around its children while keeping children visually anchored', () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'group', type: 'group', position: { x: 56, y: 56 }, width: 1200, height: 900, data: {} },
        { id: 'child', type: 'io', parentId: 'group', extent: 'parent', position: { x: 300, y: 240 }, data: {} },
      ],
    });

    const beforeAbsX = 56 + 300;
    const beforeAbsY = 56 + 240;

    const actions = createWorkflowGroupEditorActions(harness.set, harness.get);
    harness.attachActions(actions);

    actions.fitGroupToContent('group');

    const state = harness.getState();
    const group = state.nodes.find((node) => node.id === 'group');
    const child = state.nodes.find((node) => node.id === 'child');

    expect(group?.width).toBeLessThan(1200);
    expect(group?.height).toBeLessThan(900);
    expect((group?.position.x ?? 0) + (child?.position.x ?? 0)).toBe(beforeAbsX);
    expect((group?.position.y ?? 0) + (child?.position.y ?? 0)).toBe(beforeAbsY);
    expect((group?.height ?? 0) - ((child?.position.y ?? 0) + 280)).toBeGreaterThanOrEqual(GROUP_CONTENT_INSET_BOTTOM);
  });

  it('updates group color preset and resets neutral to undefined', () => {
    const harness = createWorkflowStoreHarness({
      nodes: [{ id: 'group', type: 'group', position: { x: 0, y: 0 }, data: { title: '节点组', collapsed: false } }],
    });

    const actions = createWorkflowGroupEditorActions(harness.set, harness.get);
    harness.attachActions(actions);

    actions.setGroupColor('group', 'purple');
    const tinted = harness.getState().nodes.find((node) => node.id === 'group');
    expect(tinted?.data?.groupColor).toBe('purple');
    expect(resolveGroupColor(tinted?.data as Record<string, unknown>)).toBe('#8B5CF6');

    actions.setGroupColor('group', 'neutral');
    const reset = harness.getState().nodes.find((node) => node.id === 'group');
    expect(reset?.data?.groupColor).toBeUndefined();
    expect(resolveGroupColor(reset?.data as Record<string, unknown>)).toBe('#8E8E93');
  });
});
