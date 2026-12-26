import { describe, expect, it } from 'vitest';
import { createWorkflowEditorSessionActions } from '@/domains/workflow/lib/store/editorSession';
import { createWorkflowStoreHarness } from './testHarness';

describe('workflow store editor session actions', () => {
  it('keeps direct edges when applying an editor snapshot', () => {
    const harness = createWorkflowStoreHarness({
      workflowId: 'wf_before',
      workflowName: 'Before',
      nodes: [{ id: 'stale', type: 'io', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
      nodeExecStatus: { stale: 'running' },
      executionLogs: [{ id: 'log_stale', timestamp: 1, level: 'info', message: 'stale' }],
      workflowWarningMessage: 'stale warning',
    });

    const actions = createWorkflowEditorSessionActions(harness.set, harness.get);
    harness.attachActions(actions);

    actions.applyEditorSnapshot({
      workflowId: 'wf_snapshot',
      workflowName: 'Snapshot',
      selectedNodeId: 'group',
      nodes: [
        { id: 'outside', type: 'io', position: { x: 0, y: 0 }, data: {} },
        { id: 'group', type: 'group', position: { x: 196, y: 0 }, data: {} },
        { id: 'inner', type: 'ai', position: { x: 56, y: 84 }, parentId: 'group', extent: 'parent', data: {} },
      ],
      edges: [
        { id: 'edge_in', source: 'outside', sourceHandle: 'result', target: 'inner', targetHandle: 'input' },
        { id: 'edge_out', source: 'inner', sourceHandle: 'result', target: 'outside', targetHandle: 'input' },
      ],
    });

    const state = harness.getState();
    const groupData = (state.nodes.find((node) => node.id === 'group')?.data || {}) as {
      groupInputs?: unknown[];
      groupOutputs?: unknown[];
    };

    expect(state.workflowId).toBe('wf_snapshot');
    expect(state.workflowName).toBe('Snapshot');
    expect(state.edges).toHaveLength(2);
    expect(groupData.groupInputs).toBeUndefined();
    expect(groupData.groupOutputs).toBeUndefined();
    expect(state.nodeExecStatus).toEqual({});
    expect(state.executionLogs).toEqual([]);
    expect(state.workflowWarningMessage).toBeNull();
  });

  it('preserves surviving node outputs and version history across undo/redo within the same workflow', () => {
    const v1 = { id: 'ver_1', timestamp: 1000, versionNumber: 1, outputs: { result: ['/api/outputs/images/v1.png'] } };
    const v2 = { id: 'ver_2', timestamp: 2000, versionNumber: 2, outputs: { result: ['/api/outputs/images/v2.png'] } };
    const harness = createWorkflowStoreHarness({
      workflowId: 'wf_same',
      workflowName: 'Same Workflow',
      nodes: [
        { id: 'ai_keep', type: 'ai', position: { x: 0, y: 0 }, data: { mode: 'image' } },
        { id: 'ai_removed', type: 'ai', position: { x: 200, y: 0 }, data: { mode: 'image' } },
      ],
      nodeOutputs: {
        ai_keep: v2.outputs,
        ai_removed: { result: ['/api/outputs/images/removed.png'] },
      },
      aiResultOutputs: {
        ai_keep: v2.outputs,
        ai_removed: { result: ['/api/outputs/images/removed.png'] },
      },
      nodeOutputHistory: {
        ai_keep: [v1, v2],
        ai_removed: [{ id: 'ver_r', timestamp: 500, versionNumber: 1, outputs: { result: ['/api/outputs/images/removed.png'] } }],
      },
      nodeInputSignatures: {
        ai_keep: 'sig_keep',
        ai_removed: 'sig_removed',
      },
    });

    const actions = createWorkflowEditorSessionActions(harness.set, harness.get);
    harness.attachActions(actions);

    actions.applyEditorSnapshot({
      workflowId: 'wf_same',
      workflowName: 'Same Workflow',
      selectedNodeId: 'ai_keep',
      nodes: [{ id: 'ai_keep', type: 'ai', position: { x: 40, y: 40 }, data: { mode: 'image' } }],
      edges: [],
    });

    const state = harness.getState();
    expect(state.nodeOutputs).toEqual({ ai_keep: v2.outputs });
    expect(state.aiResultOutputs).toEqual({ ai_keep: v2.outputs });
    expect(state.nodeOutputHistory).toEqual({ ai_keep: [v1, v2] });
    expect(state.nodeInputSignatures).toEqual({ ai_keep: 'sig_keep' });
  });
});
