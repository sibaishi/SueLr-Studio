import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowNodeProgress } from '@/shared/workflow/execution-progress';
import type { Edge, Node } from '@xyflow/react';
import { uploadUrlStore } from '@/domains/workflow/components/nodes/io/fileRawStore';
import {
  computeNodeExecutionSignatures,
  createWorkflowExecutionActions,
} from '@/domains/workflow/lib/store/execution';
import { createWorkflowStoreHarness } from './testHarness';

vi.mock('@/domains/workflow/lib/api/execution', () => ({
  executeWorkflow: vi.fn(),
  cancelExecution: vi.fn(),
  fetchExecutionStatus: vi.fn(),
}));

vi.mock('@/domains/workflow/lib/store/persistence', () => ({
  clearActiveRunSnapshot: vi.fn(),
  loadActiveRunSnapshot: vi.fn(() => null),
  saveActiveRunSnapshot: vi.fn(),
}));

import * as api from '@/domains/workflow/lib/api/execution';
import {
  clearActiveRunSnapshot,
  loadActiveRunSnapshot,
} from '@/domains/workflow/lib/store/persistence';

describe('workflow store execution actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps uploaded frames in canvas order and blocks a lost preview before sending text alone', async () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'ref', type: 'io', position: { x: 0, y: 0 }, data: {
          text: '镜头推进', content: ['blob:preview', '/api/files/b.jpg'],
          _fileIds: [11, 22], _fileKinds: ['image', 'image'], _fileOrder: [22, 11],
        } },
        { id: 'ai', type: 'ai', position: { x: 100, y: 0 }, data: {
          mode: 'video', model: 'seedance2.5（满血版）', firstLastFrame: true,
        } },
        { id: 'out', type: 'io', position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'a', source: 'ref', sourceHandle: 'result', target: 'ai', targetHandle: 'input' },
        { id: 'b', source: 'ai', sourceHandle: 'result', target: 'out', targetHandle: 'input' },
      ],
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    await actions.executeWorkflow();
    expect(api.executeWorkflow).not.toHaveBeenCalled();
    expect(harness.getState().isExecuting).toBe(false);
    expect(harness.getState().nodeWarnings.ref).toContain('图片读取失败');
    uploadUrlStore.set(11, '/api/files/a.jpg');
    try {
      await actions.executeWorkflow();
      const [, payload] = vi.mocked(api.executeWorkflow).mock.calls[0];
      expect(payload?.nodes?.[0]).toMatchObject({
        data: { _rawContent: ['镜头推进', '/api/files/b.jpg', '/api/files/a.jpg'] },
      });
    } finally {
      uploadUrlStore.delete(11);
    }
  });

  it('orders mixed media ids in the request and checks system references before submission', async () => {
    const nodes = [
      { id: 'ref', type: 'io', position: { x: 0, y: 0 }, data: {
        text: '说明', content: ['/api/files/a.mp4', '/api/files/b.mp3', '/api/files/c.mp4'],
        _fileIds: [1, 2, 3], _fileKinds: ['video', 'audio', 'video'], _fileOrder: [3, 2, 1],
      } },
      { id: 'ai', type: 'ai', position: { x: 100, y: 0 }, data: {
        mode: 'video', model: 'seedance-2.5', prompt: '@text1@video2@audio1',
        systemPrompt: '@text1', systemPromptRefs: [{ offset: 0, id: 'lost/text' }],
      } },
      { id: 'out', type: 'io', position: { x: 200, y: 0 }, data: {} },
    ];
    const edges = [
      { id: 'a', source: 'ref', sourceHandle: 'result', target: 'ai', targetHandle: 'input' },
      { id: 'b', source: 'ai', sourceHandle: 'result', target: 'out', targetHandle: 'input' },
    ];
    const video = createWorkflowStoreHarness({ nodes, edges });
    await createWorkflowExecutionActions(video.set, video.get).executeWorkflow();
    const [, payload] = vi.mocked(api.executeWorkflow).mock.calls[0];
    expect(payload?.nodes?.[0]).toMatchObject({ data: { _rawVideoIds: [3, 1], _rawAudioIds: [2] } });
    expect(nodes[0].data).not.toHaveProperty('_rawVideoIds');
    const chat = createWorkflowStoreHarness({
      nodes: nodes.map((n) => n.id === 'ai' ? { ...n, data: { ...n.data, mode: 'chat', prompt: '' } } : n), edges,
    });
    await createWorkflowExecutionActions(chat.set, chat.get).executeWorkflow();
    expect(chat.getState().nodeWarnings.ai).toContain('@text1 已失效');
    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
  });

  it('blocks a missing image binding before executing even if another file occupies its former slot', async () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'ref', type: 'io', position: { x: 0, y: 0 }, data: { _fileIds: [22], _fileKinds: ['image'] } },
        { id: 'ai', type: 'ai', position: { x: 100, y: 0 }, data: {
          mode: 'image', prompt: '@image1', promptImageRefs: [{ offset: 0, id: 'a/f11' }],
        } },
        { id: 'out', type: 'io', position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'a', source: 'ref', sourceHandle: 'result', target: 'ai', targetHandle: 'input' },
        { id: 'b', source: 'ai', sourceHandle: 'result', target: 'out', targetHandle: 'input' },
      ],
    });
    await createWorkflowExecutionActions(harness.set, harness.get).executeWorkflow();
    expect(api.executeWorkflow).not.toHaveBeenCalled();
    expect(harness.getState().nodeWarnings.ai).toContain('@image1 已失效');
  });

  it('stops before execution when a starter image workflow lacks credentials and a reference', async () => {
    const harness = createWorkflowStoreHarness({
      workflowId: 'starter_image_to_image',
      workflowRuntimeConfigs: [{ id: 'default', name: 'Default', base: 'https://example.test/v1', apiKey: '', models: [] }],
      nodes: [
        { id: 'reference', type: 'io', position: { x: 0, y: 0 }, data: {} },
        { id: 'generate', type: 'ai', position: { x: 100, y: 0 }, data: { mode: 'image' } },
        { id: 'output', type: 'io', position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'a', source: 'reference', sourceHandle: 'result', target: 'generate', targetHandle: 'input' },
        { id: 'b', source: 'generate', sourceHandle: 'result', target: 'output', targetHandle: 'input' },
      ],
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);

    await actions.executeWorkflow();

    expect(api.executeWorkflow).not.toHaveBeenCalled();
    expect(harness.getState().nodeWarnings).toEqual({
      generate: '缺少 API 密钥，请配置模型连接。',
      reference: '请添加参考图或绘制草图。',
    });
  });

  it('stops before execution when required reference upload IO nodes are empty', async () => {
    const harness = createWorkflowStoreHarness({
      workflowId: 'starter_ecom_tryon',
      workflowRuntimeConfigs: [{ id: 'default', name: 'Default', base: 'https://example.test/v1', apiKey: '', models: [] }],
      nodes: [
        { id: 'model-photo', type: 'io', position: { x: 0, y: 0 }, data: { requireReferenceImage: true } },
        { id: 'garment-photo', type: 'io', position: { x: 0, y: 364 }, data: { requireReferenceImage: true, content: ['/api/files/garment.png'] } },
        { id: 'tryon', type: 'ai', position: { x: 420, y: 364 }, data: { mode: 'image' } },
        { id: 'output', type: 'io', position: { x: 840, y: 364 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'model-photo', sourceHandle: 'result', target: 'tryon', targetHandle: 'input' },
        { id: 'e2', source: 'garment-photo', sourceHandle: 'result', target: 'tryon', targetHandle: 'input' },
        { id: 'e3', source: 'tryon', sourceHandle: 'result', target: 'output', targetHandle: 'input' },
      ],
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);

    await actions.executeWorkflow();

    expect(api.executeWorkflow).not.toHaveBeenCalled();
    expect(harness.getState().nodeWarnings).toEqual({
      'model-photo': '请添加参考图或绘制草图。',
      tryon: '缺少 API 密钥，请配置模型连接。',
    });
  });

  it('executes grouped transit ports as direct inner-to-outer connections', async () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        {
          id: 'outer_prompt',
          type: 'io',
          position: { x: 0, y: 0 },
          data: { text: 'hello group' },
        },
        {
          id: 'group',
          type: 'group',
          position: { x: 240, y: 0 },
          data: {
            groupInputs: [
              {
                id: 'port_in',
                label: '输入 1',
                type: 'any',
                binding: { nodeId: 'inner_ai', handleId: 'input' },
              },
              {
                id: 'port_in_empty',
                label: '输入 2',
                type: null,
                binding: null,
              },
            ],
            groupOutputs: [
              {
                id: 'port_out',
                label: '输出 1',
                type: 'any',
                binding: { nodeId: 'inner_ai', handleId: 'result' },
              },
              {
                id: 'port_out_empty',
                label: '输出 2',
                type: null,
                binding: null,
              },
            ],
          },
        },
        {
          id: 'inner_ai',
          type: 'ai',
          position: { x: 48, y: 96 },
          parentId: 'group',
          extent: 'parent',
          data: { disabled: false },
        },
        {
          id: 'outer_output',
          type: 'io',
          position: { x: 720, y: 0 },
          data: { disabled: false },
        },
      ],
      edges: [
        {
          id: 'edge_ext_in',
          source: 'outer_prompt',
          sourceHandle: 'result',
          target: 'group',
          targetHandle: 'group-port:input:external:port_in',
        },
        {
          id: 'edge_bind_in',
          source: 'group',
          sourceHandle: 'group-port:input:internal:port_in',
          target: 'inner_ai',
          targetHandle: 'input',
        },
        {
          id: 'edge_bind_out',
          source: 'inner_ai',
          sourceHandle: 'result',
          target: 'group',
          targetHandle: 'group-port:output:internal:port_out',
        },
        {
          id: 'edge_ext_out',
          source: 'group',
          sourceHandle: 'group-port:output:external:port_out',
          target: 'outer_output',
          targetHandle: 'input',
        },
      ],
      saveWorkflow: vi.fn(async () => true),
    });

    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflow();

    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
    expect(api.executeWorkflow).toHaveBeenCalledWith(
      'wf_local',
      expect.objectContaining({
        nodes: expect.arrayContaining([
          expect.objectContaining({ id: 'outer_prompt', type: 'io' }),
          expect.objectContaining({ id: 'inner_ai', type: 'ai' }),
          expect.objectContaining({ id: 'outer_output', type: 'io' }),
        ]),
        edges: expect.arrayContaining([
          expect.objectContaining({
            source: 'outer_prompt',
            sourceHandle: 'result',
            target: 'inner_ai',
            targetHandle: 'input',
          }),
          expect.objectContaining({
            source: 'inner_ai',
            sourceHandle: 'result',
            target: 'outer_output',
            targetHandle: 'input',
          }),
        ]),
      }),
      expect.any(Object),
    );

    const [, payload] = vi.mocked(api.executeWorkflow).mock.calls[0] || [];
    const payloadNodes = (payload?.nodes || []) as Node[];
    const payloadEdges = (payload?.edges || []) as Edge[];
    expect(payloadNodes).toHaveLength(3);
    expect(payloadNodes.find((node) => node.id === 'group')).toBeUndefined();
    expect(payloadEdges).toHaveLength(2);
    expect(payloadEdges.some((edge) => edge.source === 'group' || edge.target === 'group')).toBe(false);
  });

  it('executes standalone AI nodes and IO -> AI graphs without requiring a trailing IO node', async () => {
    const standaloneHarness = createWorkflowStoreHarness({
      nodes: [
        {
          id: 'ai_node',
          type: 'ai',
          position: { x: 0, y: 0 },
          data: { disabled: false, mode: 'chat', prompt: 'hello' },
        },
      ],
      edges: [],
    });

    const standaloneActions = createWorkflowExecutionActions(standaloneHarness.set, standaloneHarness.get);
    standaloneHarness.attachActions(standaloneActions);
    await standaloneActions.executeWorkflow();

    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
    expect(standaloneHarness.getState().workflowWarningMessage).toBeNull();
    expect(standaloneHarness.getState().nodeWarnings.ai_node).toBeUndefined();

    vi.clearAllMocks();

    const ioToAiHarness = createWorkflowStoreHarness({
      nodes: [
        { id: 'prompt', type: 'io', position: { x: 0, y: 0 }, data: { text: 'draw a cat' } },
        { id: 'ai_node', type: 'ai', position: { x: 200, y: 0 }, data: { disabled: false, mode: 'image' } },
      ],
      edges: [
        { id: 'prompt-ai', source: 'prompt', sourceHandle: 'result', target: 'ai_node', targetHandle: 'input' },
      ],
    });

    const ioToAiActions = createWorkflowExecutionActions(ioToAiHarness.set, ioToAiHarness.get);
    ioToAiHarness.attachActions(ioToAiActions);
    await ioToAiActions.executeWorkflow();

    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
    const [, payload] = vi.mocked(api.executeWorkflow).mock.calls[0] || [];
    const payloadNodes = (payload?.nodes || []) as Node[];
    expect(payloadNodes.map((node) => node.id)).toEqual(['prompt', 'ai_node']);
    expect(ioToAiHarness.getState().workflowWarningMessage).toBeNull();
  });

  it('accepts textInput as a valid terminal node for AI output validation', async () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        {
          id: 'prompt',
          type: 'io',
          position: { x: 0, y: 0 },
          data: { text: 'hello' },
        },
        {
          id: 'ai_node',
          type: 'ai',
          position: { x: 200, y: 0 },
          data: { disabled: false },
        },
        {
          id: 'editable_text',
          type: 'io',
          position: { x: 400, y: 0 },
          data: { content: 'local fallback' },
        },
      ],
      edges: [
        { id: 'edge-prompt-ai', source: 'prompt', sourceHandle: 'result', target: 'ai_node', targetHandle: 'input' },
        { id: 'edge-ai-text', source: 'ai_node', sourceHandle: 'result', target: 'editable_text', targetHandle: 'input' },
      ],
    });

    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflow();

    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
    expect(harness.getState().workflowWarningMessage).toBeNull();
  });

  it('executes only the upstream graph when running to a target node', async () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'a', type: 'io', position: { x: 0, y: 0 }, data: { text: 'a' } },
        {
          id: 'b',
          type: 'io',
          position: { x: 200, y: 0 },
          data: {},
        },
        { id: 'c', type: 'io', position: { x: 400, y: 0 }, data: {} },
        { id: 'd', type: 'io', position: { x: 600, y: 0 }, data: {} },
        { id: 'side', type: 'io', position: { x: 400, y: 160 }, data: {} },
        { id: 'other', type: 'io', position: { x: 0, y: 160 }, data: { text: 'other' } },
      ],
      edges: [
        { id: 'ab', source: 'a', sourceHandle: 'result', target: 'b', targetHandle: 'input' },
        { id: 'bc', source: 'b', sourceHandle: 'result', target: 'c', targetHandle: 'input' },
        { id: 'cd', source: 'c', sourceHandle: 'result', target: 'd', targetHandle: 'input' },
        { id: 'b-side', source: 'b', sourceHandle: 'result', target: 'side', targetHandle: 'input' },
      ],
    });

    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflowToNode('c');

    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
    const [, payload] = vi.mocked(api.executeWorkflow).mock.calls[0] || [];
    const payloadNodes = (payload?.nodes || []) as Node[];
    const payloadEdges = (payload?.edges || []) as Edge[];
    expect(payloadNodes.map((node) => node.id)).toEqual(['a', 'b', 'c']);
    expect(payloadEdges.map((edge) => edge.id)).toEqual(['ab', 'bc']);
  });

  it('running to a non-output node skips full AI terminal validation', async () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'prompt', type: 'io', position: { x: 0, y: 0 }, data: { text: 'hello' } },
        { id: 'ai_node', type: 'ai', position: { x: 200, y: 0 }, data: { disabled: false } },
        { id: 'clean_node', type: 'io', position: { x: 400, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'prompt-ai', source: 'prompt', sourceHandle: 'result', target: 'ai_node', targetHandle: 'input' },
        { id: 'ai-clean', source: 'ai_node', sourceHandle: 'result', target: 'clean_node', targetHandle: 'input' },
      ],
    });

    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflowToNode('clean_node');

    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
    expect(harness.getState().workflowWarningMessage).toBeNull();
  });

  it('runs directly to an AI capability node including its upstream graph', async () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'prompt', type: 'io', position: { x: 0, y: 0 }, data: { text: 'hello' } },
        { id: 'ai_node', type: 'ai', position: { x: 200, y: 0 }, data: { disabled: false } },
        { id: 'downstream_io', type: 'io', position: { x: 400, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'prompt-ai', source: 'prompt', sourceHandle: 'result', target: 'ai_node', targetHandle: 'input' },
        { id: 'ai-out', source: 'ai_node', sourceHandle: 'result', target: 'downstream_io', targetHandle: 'input' },
      ],
    });

    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflowToNode('ai_node');

    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
    const [, payload] = vi.mocked(api.executeWorkflow).mock.calls[0] || [];
    const payloadNodes = (payload?.nodes || []) as Node[];
    const payloadEdges = (payload?.edges || []) as Edge[];
    expect(payloadNodes.map((node) => node.id)).toEqual(['prompt', 'ai_node']);
    expect(payloadEdges.map((edge) => edge.id)).toEqual(['prompt-ai']);
    expect(harness.getState().workflowWarningMessage).toBeNull();
  });

  it('runs to a standalone io node because io is executable in the current catalog', async () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'source', type: 'io', position: { x: 0, y: 0 }, data: { apiKey: 'secret' } },
      ],
    });

    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflowToNode('source');

    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
    expect(harness.getState().workflowWarningMessage).toBeNull();
  });

  it('clears a stale active run snapshot when the upstream run is no longer running', async () => {
    vi.mocked(loadActiveRunSnapshot).mockReturnValue({
      runId: 'run_stale',
      workflowId: 'wf_remote',
    });
    vi.mocked(api.fetchExecutionStatus).mockResolvedValue({
      success: true,
      data: {
        runId: 'run_stale',
        status: 'completed',
      },
    });

    const harness = createWorkflowStoreHarness();
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.restoreExecutionRun();

    expect(clearActiveRunSnapshot).toHaveBeenCalledTimes(1);
    expect(harness.getState().isExecuting).toBe(false);
  });

  it('restores a running execution and reloads the matching workflow when needed', async () => {
    vi.mocked(loadActiveRunSnapshot).mockReturnValue({
      runId: 'run_live',
      workflowId: 'wf_remote',
      source: 'draft',
      snapshotVersion: 7,
    });
    vi.mocked(api.fetchExecutionStatus).mockResolvedValue({
      success: true,
      data: {
        runId: 'run_live',
        workflowId: 'wf_remote',
        status: 'running',
        source: 'draft',
        snapshotVersion: 7,
      },
    });

    const loadWorkflow = vi.fn(async (workflowId: string) => {
      harness.setState({ workflowId });
      return true;
    });
    const addExecutionLog = vi.fn();
    const harness = createWorkflowStoreHarness({
      workflowId: 'wf_local',
      loadWorkflow,
      addExecutionLog,
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.restoreExecutionRun();

    const state = harness.getState();
    expect(loadWorkflow).toHaveBeenCalledWith('wf_remote');
    expect(state.isExecuting).toBe(true);
    expect(state.currentRunId).toBe('run_live');
    expect(state.lastExecutionStatus).toBeNull();
    expect(addExecutionLog).toHaveBeenCalledTimes(1);
  });

  it('reconnects to a still-running execution status and settles completed runs', async () => {
    const startedAt = Date.now() - 30_000;
    const addExecutionLog = vi.fn();
    const harness = createWorkflowStoreHarness({
      currentRunId: 'run_sync',
      isExecuting: false,
      addExecutionLog,
      nodes: ['done', 'live'].map((id) => ({ id, type: 'io', position: { x: 0, y: 0 }, data: {} })),
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    vi.mocked(api.fetchExecutionStatus).mockResolvedValueOnce({
      success: true,
      data: {
        runId: 'run_sync',
        status: 'running',
        totalSteps: 2,
        successCount: 1,
        activeNodeProgress: { live: { phase: 'generating', percent: 25 } },
        completedNodeIds: ['done'],
        activeNodeStartedAt: { live: startedAt },
      },
    });

    await actions.syncExecutionRunStatus();

    expect(harness.getState().isExecuting).toBe(true);
    expect(harness.getState().executionMessage).toBeTruthy();
    expect(harness.getState()).toMatchObject({
      executionProgress: { current: 1, total: 2 },
      nodeExecStatus: { done: 'success', live: 'running' },
      nodeRunProgress: { live: { phase: 'generating', percent: 25 } },
      nodeExecutionStartedAt: { live: startedAt },
    });

    vi.mocked(api.fetchExecutionStatus).mockResolvedValueOnce({
      success: true,
      data: {
        runId: 'run_sync',
        status: 'completed',
      },
    });

    await actions.syncExecutionRunStatus();

    const state = harness.getState();
    expect(clearActiveRunSnapshot).toHaveBeenCalledTimes(1);
    expect(state.isExecuting).toBe(false);
    expect(state.currentRunId).toBeNull();
    expect(state.executingNodeId).toBeNull();
    expect(addExecutionLog).toHaveBeenCalledTimes(1);
  });

  it('executes draft workflows without saving first', async () => {
    const addExecutionLog = vi.fn();
    const saveWorkflow = vi.fn(async () => false);
    const harness = createWorkflowStoreHarness({
      nodes: [
        {
          id: 'text_node',
          type: 'io',
          position: { x: 0, y: 0 },
          data: { text: 'hello' },
        },
        {
          id: 'output_node',
          type: 'io',
          position: { x: 320, y: 0 },
          data: { disabled: false },
        },
      ],
      edges: [{ id: 'edge-1', source: 'text_node', sourceHandle: 'result', target: 'output_node', targetHandle: 'input' }],
      saveWorkflow,
      addExecutionLog,
    });

    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflow();

    expect(saveWorkflow).not.toHaveBeenCalled();
    expect(api.executeWorkflow).toHaveBeenCalledTimes(1);
    expect(api.executeWorkflow).toHaveBeenCalledWith(
      'wf_local',
      expect.objectContaining({
        name: 'Test Workflow',
        nodes: expect.arrayContaining([
          expect.objectContaining({ id: 'text_node', type: 'io' }),
        ]),
      }),
      expect.any(Object),
    );
  });

  it('writes upstream io execution output back into node content', async () => {
    vi.mocked(api.executeWorkflow).mockImplementation(async (_workflowId, _draft, callbacks) => {
      callbacks.onNodeComplete?.({
        nodeId: 'editable_text',
        outputs: { result: 'from upstream' },
        duration: 1,
      });
      callbacks.onWorkflowComplete?.({
        totalDuration: 1,
        successCount: 1,
        failCount: 0,
      });
    });

    const harness = createWorkflowStoreHarness({
      hasUnsavedChanges: false,
      nodes: [
        {
          id: 'source_text',
          type: 'io',
          position: { x: 0, y: 0 },
          data: { text: 'from upstream', content: [] },
        },
        {
          id: 'editable_text',
          type: 'io',
          position: { x: 300, y: 0 },
          data: { text: 'local fallback', content: [] },
        },
      ],
      edges: [{ id: 'edge-1', source: 'source_text', sourceHandle: 'result', target: 'editable_text', targetHandle: 'input' }],
      saveWorkflow: vi.fn(async () => false),
      addExecutionLog: vi.fn(),
    });

    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflow();

    const state = harness.getState();
    expect(state.nodes.find((node) => node.id === 'editable_text')?.data).toMatchObject({
      text: 'from upstream',
      content: [],
    });
    expect(state.hasUnsavedChanges).toBe(true);
  });

  it('preserves measured node progress across waits and counts only completed steps', async () => {
    const harness = createWorkflowStoreHarness({
      nodes: ['source', 'working', 'failed', 'pending'].map((id) => ({
        id,
        type: 'io',
        position: { x: 0, y: 0 },
        data: { content: id },
      })),
    });
    vi.mocked(api.executeWorkflow).mockImplementationOnce(async (_id, _payload, callbacks) => {
      const state = harness.getState;
      expect(state().executionProgress).toEqual({ current: 0, total: 4 });
      callbacks.onNodeComplete?.({ nodeId: 'source', cached: true, outputs: { result: 'source' }, duration: 0 });
      callbacks.onNodeStart?.({ nodeId: 'working', nodeType: 'io', index: 3, total: 4 });
      callbacks.onNodeStart?.({ nodeId: 'failed', nodeType: 'io', index: 2, total: 4 });
      expect(state().executionProgress).toEqual({ current: 1, total: 4 });

      const report = (message: string, nodeProgress?: WorkflowNodeProgress) =>
        callbacks.onNodeProgress?.({ nodeId: 'working', progress: -1, message, nodeProgress });
      report('比例偏差超过 1%');
      expect(state().nodeRunProgress.working).toEqual({ phase: 'preparing' });
      report('等待生成', { phase: 'waiting' });
      expect(state().nodeRunProgress.working).toEqual({ phase: 'waiting' });
      report('25%', { phase: 'generating', percent: 25 });
      report('等待下一次查询', { phase: 'waiting' });
      expect(state().nodeRunProgress.working).toEqual({ phase: 'generating', percent: 25 });
      report('正在取回', { phase: 'retrieving' });
      expect(state().nodeRunProgress.working).toEqual({ phase: 'retrieving' });

      callbacks.onNodeError?.({ nodeId: 'failed', error: '请求失败' });
      callbacks.onNodeError?.({ nodeId: 'working', error: '工作流已停止', interrupted: true });
      callbacks.onWorkflowError?.({ error: '请求失败', totalDuration: 500 });
    });

    await createWorkflowExecutionActions(harness.set, harness.get).executeWorkflow();
    expect(harness.getState()).toMatchObject({
      isExecuting: false,
      executionMessage: '工作流部分失败',
      lastExecutionStatus: 'error',
      lastExecutionSummary: { totalSteps: 4, successCount: 1, failCount: 1, totalDuration: 500 },
    });
  });

  it('marks execution stopped when cancel is requested without a run id', async () => {
    const addExecutionLog = vi.fn();
    const harness = createWorkflowStoreHarness({
      isExecuting: true,
      currentRunId: null,
      executionMessage: '正在执行工作流...',
      addExecutionLog,
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.cancelWorkflowExecution();

    const state = harness.getState();
    expect(api.cancelExecution).not.toHaveBeenCalled();
    expect(clearActiveRunSnapshot).toHaveBeenCalledTimes(1);
    expect(state.isExecuting).toBe(false);
    expect(state.executionMessage).toBe('工作流执行已停止');
    expect(state.lastExecutionStatus).toBe('error');
    expect(state.lastExecutionError).toBe('没有可取消的运行 ID');
    expect(addExecutionLog).toHaveBeenCalledWith(expect.objectContaining({
      level: 'info',
      message: '已请求停止',
    }));
  });

  it('keeps local execution state untouched when sync status fetch fails', async () => {
    vi.mocked(api.fetchExecutionStatus).mockResolvedValue({
      success: false,
      error: 'network failed',
    } as Awaited<ReturnType<typeof api.fetchExecutionStatus>>);

    const addExecutionLog = vi.fn();
    const harness = createWorkflowStoreHarness({
      currentRunId: 'run_sync_failed',
      isExecuting: true,
      executionMessage: '正在执行：节点 A',
      addExecutionLog,
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.syncExecutionRunStatus();

    const state = harness.getState();
    expect(clearActiveRunSnapshot).not.toHaveBeenCalled();
    expect(state.isExecuting).toBe(true);
    expect(state.currentRunId).toBe('run_sync_failed');
    expect(state.executionMessage).toBe('正在执行：节点 A');
    expect(addExecutionLog).not.toHaveBeenCalled();
  });

  it('settles synced completed runs into final success state', async () => {
    vi.mocked(api.fetchExecutionStatus).mockResolvedValue({
      success: true,
      data: {
        runId: 'run_completed_sync',
        status: 'completed',
        totalDuration: 1800,
        successCount: 3,
        failCount: 0,
      },
    } as Awaited<ReturnType<typeof api.fetchExecutionStatus>>);

    const addExecutionLog = vi.fn();
    const harness = createWorkflowStoreHarness({
      currentRunId: 'run_completed_sync',
      isExecuting: true,
      executionMessage: 'running...',
      addExecutionLog,
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.syncExecutionRunStatus();

    const state = harness.getState();
    expect(clearActiveRunSnapshot).toHaveBeenCalledTimes(1);
    expect(state.isExecuting).toBe(false);
    expect(state.currentRunId).toBeNull();
    expect(state.executingNodeId).toBeNull();
    expect(state.lastExecutionStatus).toBe('success');
    expect(state.lastExecutionTime).toBe(1800);
    expect(state.lastExecutionError).toBeNull();
    expect(state.lastExecutionSummary).toEqual({
      totalDuration: 1800,
      successCount: 3,
      failCount: 0,
    });
    expect(addExecutionLog).toHaveBeenCalledTimes(1);
  });

  it('settles synced failed runs into final error state', async () => {
    vi.mocked(api.fetchExecutionStatus).mockResolvedValue({
      success: true,
      data: {
        runId: 'run_failed_sync',
        status: 'failed',
        error: 'upstream timeout',
      },
    } as Awaited<ReturnType<typeof api.fetchExecutionStatus>>);

    const addExecutionLog = vi.fn();
    const harness = createWorkflowStoreHarness({
      currentRunId: 'run_failed_sync',
      isExecuting: true,
      executionMessage: 'running...',
      addExecutionLog,
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.syncExecutionRunStatus();

    const state = harness.getState();
    expect(clearActiveRunSnapshot).toHaveBeenCalledTimes(1);
    expect(state.isExecuting).toBe(false);
    expect(state.currentRunId).toBeNull();
    expect(state.lastExecutionStatus).toBe('error');
    expect(state.lastExecutionError).toBe('upstream timeout');
    expect(state.lastExecutionSummary).toBeNull();
    expect(addExecutionLog).toHaveBeenCalledTimes(2);
    expect(addExecutionLog).toHaveBeenLastCalledWith(expect.objectContaining({
      level: 'error',
      message: '工作流执行失败',
    }));
  });

  it('finalizes lingering running nodes when sync reports completion', async () => {
    vi.mocked(api.fetchExecutionStatus).mockResolvedValue({
      success: true,
      data: {
        runId: 'run_completed_sync',
        status: 'completed',
        totalDuration: 1800,
        successCount: 2,
        failCount: 0,
      },
    } as Awaited<ReturnType<typeof api.fetchExecutionStatus>>);

    const startedAt = Date.now() - 1500;
    const harness = createWorkflowStoreHarness({
      currentRunId: 'run_completed_sync',
      isExecuting: true,
      nodeExecStatus: { node_a: 'running' },
      nodeExecutionStartedAt: { node_a: startedAt },
      nodeExecutionTime: { node_a: 0 },
      addExecutionLog: vi.fn(),
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.syncExecutionRunStatus();

    const state = harness.getState();
    expect(state.nodeExecStatus.node_a).toBe('success');
    expect(state.nodeExecutionTime.node_a).toBeGreaterThanOrEqual(1000);
    expect(state.nodeErrors.node_a).toBeUndefined();
  });

  it('attaches fallback error details to lingering running nodes when sync reports failure', async () => {
    vi.mocked(api.fetchExecutionStatus).mockResolvedValue({
      success: true,
      data: {
        runId: 'run_failed_sync',
        status: 'failed',
        error: 'upstream timeout',
      },
    } as Awaited<ReturnType<typeof api.fetchExecutionStatus>>);

    const addExecutionLog = vi.fn();
    const harness = createWorkflowStoreHarness({
      currentRunId: 'run_failed_sync',
      isExecuting: true,
      nodeExecStatus: { node_b: 'running' },
      nodeExecutionStartedAt: { node_b: Date.now() - 600 },
      nodeExecutionTime: { node_b: 0 },
      addExecutionLog,
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.syncExecutionRunStatus();

    const state = harness.getState();
    expect(state.nodeExecStatus.node_b).toBe('error');
    expect(state.nodeErrors.node_b).toBe('upstream timeout');
    expect(state.nodeExecutionTime.node_b).toBeGreaterThanOrEqual(500);
    expect(addExecutionLog).toHaveBeenCalledTimes(2);
    expect(addExecutionLog).toHaveBeenLastCalledWith(expect.objectContaining({
      level: 'error',
      message: '工作流执行失败',
    }));
  });

  it('settles synced cancelled runs into final stopped state', async () => {
    vi.mocked(api.fetchExecutionStatus).mockResolvedValue({
      success: true,
      data: {
        runId: 'run_cancelled_sync',
        status: 'cancelled',
        totalDuration: 500,
      },
    } as Awaited<ReturnType<typeof api.fetchExecutionStatus>>);

    const addExecutionLog = vi.fn();
    const harness = createWorkflowStoreHarness({
      currentRunId: 'run_cancelled_sync',
      isExecuting: true,
      nodeExecStatus: { node_c: 'running' },
      nodeExecutionStartedAt: { node_c: Date.now() - 300 },
      addExecutionLog,
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.syncExecutionRunStatus();

    const stateAfterCancel = harness.getState();
    expect(clearActiveRunSnapshot).toHaveBeenCalledTimes(1);
    expect(stateAfterCancel.isExecuting).toBe(false);
    expect(stateAfterCancel.currentRunId).toBeNull();
    expect(stateAfterCancel.executingNodeId).toBeNull();
    expect(stateAfterCancel.lastExecutionStatus).toBe('error');
    expect(stateAfterCancel.lastExecutionError).toBe('工作流执行已取消');
    expect(stateAfterCancel.lastExecutionSummary).toBeNull();
    expect(stateAfterCancel.nodeExecStatus.node_c).toBe('error');
    expect(stateAfterCancel.nodeErrors.node_c).toBe('工作流执行已取消');
    expect(addExecutionLog).toHaveBeenLastCalledWith(expect.objectContaining({
      level: 'error',
      message: '已停止',
    }));
  });

  it('sends cachedNodeOutputs for unchanged upstream nodes on executeWorkflowToNode and records cache hits cleanly', async () => {
    const addExecutionLog = vi.fn();
    const nodes: Node[] = [
      { id: 'prompt', type: 'io', position: { x: 0, y: 0 }, data: { text: 'sunny mountain' } },
      { id: 'ai_node', type: 'ai', position: { x: 240, y: 0 }, data: { mode: 'image' } },
    ];
    const edges: Edge[] = [
      { id: 'e1', source: 'prompt', sourceHandle: 'result', target: 'ai_node', targetHandle: 'input' },
    ];

    let runNumber = 0;
    vi.mocked(api.executeWorkflow).mockImplementation(async (_workflowId, _draft, callbacks) => {
      runNumber += 1;
      if (runNumber === 1) {
        callbacks.onNodeComplete?.({
          nodeId: 'prompt',
          outputs: { result: 'sunny mountain' },
          duration: 10,
        });
        callbacks.onNodeComplete?.({
          nodeId: 'ai_node',
          outputs: { result: ['/api/outputs/images/v1.png'] },
          duration: 420,
        });
      } else {
        callbacks.onNodeComplete?.({
          nodeId: 'prompt',
          outputs: { result: 'sunny mountain' },
          duration: 0,
          cached: true,
        });
        callbacks.onNodeComplete?.({
          nodeId: 'ai_node',
          outputs: { result: ['/api/outputs/images/v2.png'] },
          duration: 380,
        });
      }
      callbacks.onWorkflowComplete?.({
        totalDuration: 400,
        successCount: 2,
        failCount: 0,
      });
    });

    const harness = createWorkflowStoreHarness({
      nodes,
      edges,
      addExecutionLog,
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflowToNode('ai_node');
    const [, firstPayload] = vi.mocked(api.executeWorkflow).mock.calls[0] || [];
    expect(firstPayload?.cachedNodeOutputs).toBeUndefined();
    expect(harness.getState().nodeOutputHistory.prompt).toHaveLength(1);
    expect(harness.getState().nodeOutputHistory.ai_node).toHaveLength(1);

    await actions.executeWorkflowToNode('ai_node');
    const [, secondPayload] = vi.mocked(api.executeWorkflow).mock.calls[1] || [];
    expect(secondPayload?.cachedNodeOutputs).toEqual({
      prompt: { result: 'sunny mountain' },
    });
    // Cached hit should not duplicate history for prompt, while ai_node gets v2
    expect(harness.getState().nodeOutputHistory.prompt).toHaveLength(1);
    expect(harness.getState().nodeOutputHistory.ai_node).toHaveLength(2);
    expect(addExecutionLog).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'success',
        nodeId: 'prompt',
        message: expect.stringContaining('已复用已有结果'),
      }),
    );
  });

  it('invalidates upstream and downstream signatures when upstream node text changes so cache is bypassed', async () => {
    const initialNodes: Node[] = [
      { id: 'prompt', type: 'io', position: { x: 0, y: 0 }, data: { text: 'version A', _thumbnails: ['ignore-me'] } },
      { id: 'ai_node', type: 'ai', position: { x: 240, y: 0 }, data: { mode: 'chat', width: 280 } },
    ];
    const edges: Edge[] = [
      { id: 'e1', source: 'prompt', sourceHandle: 'result', target: 'ai_node', targetHandle: 'input' },
    ];

    const sigInitial = computeNodeExecutionSignatures(initialNodes, edges);
    const sigTransientOnly = computeNodeExecutionSignatures(
      [
        {
          ...initialNodes[0],
          position: { x: 999, y: 500 },
          data: { text: 'version A', _thumbnails: ['changed-thumb'], selected: true },
        },
        { ...initialNodes[1], data: { mode: 'chat', width: 420, height: 300 } },
      ],
      edges,
    );
    expect(sigTransientOnly).toEqual(sigInitial);

    const modifiedNodes: Node[] = [
      { ...initialNodes[0], data: { text: 'version B' } },
      initialNodes[1],
    ];
    const sigModified = computeNodeExecutionSignatures(modifiedNodes, edges);
    expect(sigModified.prompt).not.toBe(sigInitial.prompt);
    expect(sigModified.ai_node).not.toBe(sigInitial.ai_node);

    const harness = createWorkflowStoreHarness({
      nodes: modifiedNodes,
      edges,
      nodeInputSignatures: sigInitial,
      nodeOutputs: {
        prompt: { result: 'version A' },
        ai_node: { result: 'stale answer' },
      },
      addExecutionLog: vi.fn(),
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflow();

    const [, payload] = vi.mocked(api.executeWorkflow).mock.calls[0] || [];
    expect(payload?.cachedNodeOutputs).toBeUndefined();
  });

  it('switches active nodeOutputs and aiResultOutputs via selectNodeOutputVersion', () => {
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'ai_node', type: 'ai', position: { x: 0, y: 0 }, data: { mode: 'image' } },
      ],
      nodeOutputs: {
        ai_node: { result: ['/api/outputs/images/v2.png'] },
      },
      aiResultOutputs: {
        ai_node: { result: ['/api/outputs/images/v2.png'] },
      },
      nodeOutputHistory: {
        ai_node: [
          { id: 'ver_1', timestamp: 1000, outputs: { result: ['/api/outputs/images/v1.png'] } },
          { id: 'ver_2', timestamp: 2000, outputs: { result: ['/api/outputs/images/v2.png'] } },
        ],
      },
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    actions.selectNodeOutputVersion('ai_node', 'ver_1');

    expect(harness.getState().nodeOutputs.ai_node).toEqual({ result: ['/api/outputs/images/v1.png'] });
    expect(harness.getState().aiResultOutputs.ai_node).toEqual({ result: ['/api/outputs/images/v1.png'] });
  });

  it('caps nodeOutputHistory at MAX_NODE_OUTPUT_HISTORY and increments versionNumber monotonically', async () => {
    const nodes: Node[] = [
      { id: 'ai_node', type: 'ai', position: { x: 0, y: 0 }, data: { mode: 'image' } },
    ];
    let runIndex = 0;
    vi.mocked(api.executeWorkflow).mockImplementation(async (_workflowId, _draft, callbacks) => {
      runIndex += 1;
      callbacks.onNodeComplete?.({
        nodeId: 'ai_node',
        outputs: { result: [`/api/outputs/images/gen-${runIndex}.png`] },
        duration: 120,
      });
      callbacks.onWorkflowComplete?.({ totalDuration: 150, successCount: 1, failCount: 0 });
    });

    const harness = createWorkflowStoreHarness({ nodes, edges: [] });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    for (let i = 0; i < 7; i += 1) {
      await actions.executeWorkflow({ force: true });
    }

    const history = harness.getState().nodeOutputHistory.ai_node;
    expect(history).toHaveLength(5);
    expect(history.map((entry) => entry.versionNumber)).toEqual([3, 4, 5, 6, 7]);
    expect(harness.getState().nodeOutputs.ai_node).toEqual({ result: ['/api/outputs/images/gen-7.png'] });
  });

  it('deletes a single version via removeNodeOutputVersion and clears old versions via clearNodeOutputHistory', () => {
    const v1 = { id: 'ver_1', timestamp: 1000, versionNumber: 1, outputs: { result: ['/api/outputs/images/v1.png'] } };
    const v2 = { id: 'ver_2', timestamp: 2000, versionNumber: 2, outputs: { result: ['/api/outputs/images/v2.png'] } };
    const v3 = { id: 'ver_3', timestamp: 3000, versionNumber: 3, outputs: { result: ['/api/outputs/images/v3.png'] } };
    const harness = createWorkflowStoreHarness({
      nodes: [
        { id: 'ai_node', type: 'ai', position: { x: 0, y: 0 }, data: { mode: 'image' } },
        { id: 'downstream_ai', type: 'ai', position: { x: 240, y: 0 }, data: { mode: 'image' } },
      ],
      edges: [
        { id: 'e1', source: 'ai_node', sourceHandle: 'result', target: 'downstream_ai', targetHandle: 'input' },
      ],
      nodeOutputs: { ai_node: v3.outputs },
      aiResultOutputs: { ai_node: v3.outputs },
      nodeInputSignatures: { ai_node: 'sig_ai', downstream_ai: 'sig_down' },
      nodeOutputHistory: { ai_node: [v1, v2, v3] },
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    // Switching version invalidates downstream signature but keeps ai_node cached
    actions.selectNodeOutputVersion('ai_node', 'ver_2');
    expect(harness.getState().nodeOutputs.ai_node).toBe(v2.outputs);
    expect(harness.getState().nodeInputSignatures.ai_node).toBe('sig_ai');
    expect(harness.getState().nodeInputSignatures.downstream_ai).toBeUndefined();

    // Deleting active version v2 switches cleanly to v3
    actions.removeNodeOutputVersion('ai_node', 'ver_2');
    expect(harness.getState().nodeOutputHistory.ai_node.map((entry) => entry.id)).toEqual(['ver_1', 'ver_3']);
    expect(harness.getState().nodeOutputs.ai_node).toBe(v3.outputs);

    // Clearing history with keepActive keeps only active v3
    actions.clearNodeOutputHistory('ai_node', { keepActive: true });
    expect(harness.getState().nodeOutputHistory.ai_node.map((entry) => entry.id)).toEqual(['ver_3']);
    expect(harness.getState().nodeOutputs.ai_node).toBe(v3.outputs);

    // Clearing all history removes node output and history completely
    actions.clearNodeOutputHistory('ai_node');
    expect(harness.getState().nodeOutputHistory.ai_node).toBeUndefined();
    expect(harness.getState().nodeOutputs.ai_node).toBeUndefined();
    expect(harness.getState().nodeInputSignatures.ai_node).toBeUndefined();
  });

  it('retains existing AI node output when a re-run fails', async () => {
    const existingOutput = { result: ['/api/outputs/images/v1.png'] };
    const existingVersion = { id: 'ver_1', timestamp: 1000, versionNumber: 1, outputs: existingOutput };
    vi.mocked(api.executeWorkflow).mockImplementation(async (_workflowId, _draft, callbacks) => {
      callbacks.onNodeStart?.({ nodeId: 'ai_node', nodeType: 'ai', index: 0, total: 1 });
      callbacks.onNodeError?.({ nodeId: 'ai_node', error: 'rate limited' });
      callbacks.onWorkflowError?.({ error: 'rate limited', totalDuration: 50 });
    });

    const harness = createWorkflowStoreHarness({
      nodes: [{ id: 'ai_node', type: 'ai', position: { x: 0, y: 0 }, data: { mode: 'image' } }],
      nodeOutputs: { ai_node: existingOutput },
      aiResultOutputs: { ai_node: existingOutput },
      nodeOutputHistory: { ai_node: [existingVersion] },
    });
    const actions = createWorkflowExecutionActions(harness.set, harness.get);
    harness.attachActions(actions);

    await actions.executeWorkflowToNode('ai_node');

    expect(harness.getState().nodeOutputs.ai_node).toBe(existingOutput);
    expect(harness.getState().nodeOutputHistory.ai_node).toEqual([existingVersion]);
  });

});
