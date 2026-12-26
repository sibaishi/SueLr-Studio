import type { Node } from '@xyflow/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllPersistedNodeHistory,
  findMatchingOutputVersion,
  loadWorkflowNodeHistory,
  MAX_NODE_OUTPUT_HISTORY,
  saveWorkflowNodeHistory,
} from '@/domains/workflow/lib/store/nodeHistoryPersistence';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('nodeHistoryPersistence', () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    (globalThis as unknown as { window: { localStorage: Storage } }).window = { localStorage: storage };
    clearAllPersistedNodeHistory();
  });

  it('persists durable AI node history, restores active version, and strips ephemeral URLs', () => {
    const nodes: Node[] = [
      { id: 'ai_img', type: 'ai', position: { x: 0, y: 0 }, data: { mode: 'image' } },
      { id: 'io_node', type: 'io', position: { x: 200, y: 0 }, data: {} },
    ];
    const v1 = {
      id: 'v1',
      timestamp: 1000,
      versionNumber: 1,
      outputs: { result: ['/api/outputs/images/v1.png'] },
    };
    const vEphemeral = {
      id: 'v_ephemeral',
      timestamp: 1500,
      versionNumber: 2,
      outputs: { result: ['/api/runtime/workflows/run_1/temp.png'] },
    };
    const v2 = {
      id: 'v2',
      timestamp: 2000,
      versionNumber: 3,
      outputs: { result: ['/api/outputs/images/v2.png'] },
    };

    saveWorkflowNodeHistory(
      'wf_persist',
      nodes,
      {
        ai_img: [v1, vEphemeral, v2],
        io_node: [{ id: 'io1', timestamp: 1000, outputs: { result: 'ignore io' } }],
      },
      {
        ai_img: v1.outputs,
        io_node: { result: 'ignore io' },
      },
    );

    const restored = loadWorkflowNodeHistory('wf_persist', nodes);
    expect(restored.nodeOutputHistory.io_node).toBeUndefined();
    expect(restored.nodeOutputHistory.ai_img).toHaveLength(2);
    expect(restored.nodeOutputHistory.ai_img.map((entry) => entry.id)).toEqual(['v1', 'v2']);
    expect(restored.nodeOutputs.ai_img).toEqual({ result: ['/api/outputs/images/v1.png'] });
    expect(restored.aiResultOutputs.ai_img).toEqual({ result: ['/api/outputs/images/v1.png'] });
  });

  it('enforces MAX_NODE_OUTPUT_HISTORY cap when saving and loading', () => {
    const nodes: Node[] = [{ id: 'ai_text', type: 'ai', position: { x: 0, y: 0 }, data: { mode: 'chat' } }];
    const versions = Array.from({ length: MAX_NODE_OUTPUT_HISTORY + 4 }, (_, idx) => ({
      id: `v${idx + 1}`,
      timestamp: 1000 + idx,
      versionNumber: idx + 1,
      outputs: { result: `answer ${idx + 1}` },
    }));

    saveWorkflowNodeHistory('wf_cap', nodes, { ai_text: versions }, { ai_text: versions[versions.length - 1].outputs });

    const restored = loadWorkflowNodeHistory('wf_cap', nodes);
    expect(restored.nodeOutputHistory.ai_text).toHaveLength(MAX_NODE_OUTPUT_HISTORY);
    expect(restored.nodeOutputHistory.ai_text[0].versionNumber).toBe(5);
    expect(restored.nodeOutputHistory.ai_text[MAX_NODE_OUTPUT_HISTORY - 1].versionNumber).toBe(
      MAX_NODE_OUTPUT_HISTORY + 4,
    );
  });

  it('matches active output version by structure even when object reference changes', () => {
    const versions = [
      { id: 'v1', timestamp: 1, versionNumber: 1, outputs: { result: ['/api/outputs/images/a.png'] } },
      { id: 'v2', timestamp: 2, versionNumber: 2, outputs: { result: ['/api/outputs/images/b.png'] } },
    ];
    const clonedV1 = { result: ['/api/outputs/images/a.png'] };
    expect(findMatchingOutputVersion(versions, clonedV1)?.id).toBe('v1');
  });
});
