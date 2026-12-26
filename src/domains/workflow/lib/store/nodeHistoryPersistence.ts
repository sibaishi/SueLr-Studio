import type { Node } from '@xyflow/react';
import type { NodeOutputVersion } from './types';

export const MAX_NODE_OUTPUT_HISTORY = 5;

const NODE_HISTORY_STORAGE_KEY = 'suelr-studio-node-history-v1';
const MAX_PERSISTED_WORKFLOWS = 20;
const MAX_PERSISTED_TEXT_LENGTH = 50_000;

type PersistedNodeHistoryRecord = {
  activeVersionId: string | null;
  versions: NodeOutputVersion[];
};

type PersistedWorkflowNodeHistory = {
  updatedAt: number;
  nodes: Record<string, PersistedNodeHistoryRecord>;
};

type PersistedNodeHistoryStore = {
  version: 1;
  workflows: Record<string, PersistedWorkflowNodeHistory>;
};

function isTransientOutputUrl(value: string): boolean {
  return /^(?:data:|blob:|\/api\/runtime\/workflows\/)/i.test(value.trim());
}

export function stableSerializeOutputs(value: unknown): string {
  if (value === null) return 'null';
  const valueType = typeof value;
  if (valueType === 'boolean' || valueType === 'number' || valueType === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : stableSerializeOutputs(item))).join(',')}]`;
  }
  if (valueType === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entryValue = record[key];
      if (entryValue === undefined || typeof entryValue === 'function' || typeof entryValue === 'symbol') continue;
      parts.push(`${JSON.stringify(key)}:${stableSerializeOutputs(entryValue)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

export function findMatchingOutputVersionIndex(
  versions: NodeOutputVersion[] | undefined,
  activeOutputs: Record<string, unknown> | undefined,
): number {
  if (!versions?.length || !activeOutputs) return -1;
  const byRef = versions.findIndex((entry) => entry.outputs === activeOutputs);
  if (byRef >= 0) return byRef;
  const activeKey = stableSerializeOutputs(activeOutputs);
  for (let index = versions.length - 1; index >= 0; index -= 1) {
    if (stableSerializeOutputs(versions[index].outputs) === activeKey) {
      return index;
    }
  }
  return -1;
}

export function findMatchingOutputVersion(
  versions: NodeOutputVersion[] | undefined,
  activeOutputs: Record<string, unknown> | undefined,
): NodeOutputVersion | undefined {
  const index = findMatchingOutputVersionIndex(versions, activeOutputs);
  return index >= 0 && versions ? versions[index] : undefined;
}

function sanitizePersistedValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return undefined;
  if (typeof value === 'string') {
    if (isTransientOutputUrl(value)) return undefined;
    return value.length > MAX_PERSISTED_TEXT_LENGTH ? value.slice(0, MAX_PERSISTED_TEXT_LENGTH) : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) {
    const sanitized = value.map((item) => sanitizePersistedValue(item, depth + 1)).filter((item) => item !== undefined);
    return sanitized.length > 0 ? sanitized : undefined;
  }
  if (value && typeof value === 'object') {
    const entries: Array<[string, unknown]> = [];
    for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'rawData' || key === 'rawImages' || key === 'request' || key === 'savedPaths') continue;
      const cleaned = sanitizePersistedValue(entryValue, depth + 1);
      if (cleaned !== undefined) entries.push([key, cleaned]);
    }
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }
  return undefined;
}

function hasUsableOutputContent(outputs: Record<string, unknown>): boolean {
  const candidates = [outputs.result, outputs.images, outputs.videos, outputs.video, outputs.response];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) return true;
    if (Array.isArray(candidate) && candidate.some((item) => typeof item === 'string' && item.trim().length > 0)) {
      return true;
    }
  }
  return false;
}

function sanitizePersistedVersion(entry: unknown): NodeOutputVersion | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const record = entry as Record<string, unknown>;
  const id = typeof record.id === 'string' && record.id.trim() ? record.id : '';
  if (!id) return null;
  const timestamp = typeof record.timestamp === 'number' && Number.isFinite(record.timestamp) ? record.timestamp : 0;
  const versionNumber =
    typeof record.versionNumber === 'number' && Number.isFinite(record.versionNumber) && record.versionNumber > 0
      ? Math.floor(record.versionNumber)
      : undefined;
  const cleanedOutputs = sanitizePersistedValue(record.outputs);
  if (!cleanedOutputs || typeof cleanedOutputs !== 'object' || Array.isArray(cleanedOutputs)) return null;
  const outputs = cleanedOutputs as Record<string, unknown>;
  if (!hasUsableOutputContent(outputs)) return null;
  return {
    id,
    timestamp,
    ...(versionNumber !== undefined ? { versionNumber } : {}),
    outputs,
  };
}

function readPersistedStore(): PersistedNodeHistoryStore {
  if (typeof window === 'undefined') return { version: 1, workflows: {} };
  try {
    const raw = window.localStorage.getItem(NODE_HISTORY_STORAGE_KEY);
    if (!raw) return { version: 1, workflows: {} };
    const parsed = JSON.parse(raw) as Partial<PersistedNodeHistoryStore>;
    if (parsed?.version !== 1 || !parsed.workflows || typeof parsed.workflows !== 'object') {
      return { version: 1, workflows: {} };
    }
    return {
      version: 1,
      workflows: parsed.workflows,
    };
  } catch {
    return { version: 1, workflows: {} };
  }
}

function writePersistedStore(store: PersistedNodeHistoryStore): void {
  if (typeof window === 'undefined') return;
  const sortedEntries = Object.entries(store.workflows).sort(
    ([, a], [, b]) => (b?.updatedAt || 0) - (a?.updatedAt || 0),
  );
  const pruned: PersistedNodeHistoryStore = {
    version: 1,
    workflows: Object.fromEntries(sortedEntries.slice(0, MAX_PERSISTED_WORKFLOWS)),
  };
  try {
    window.localStorage.setItem(NODE_HISTORY_STORAGE_KEY, JSON.stringify(pruned));
  } catch {
    // Retry once with half the workflows if localStorage quota is tight.
    try {
      const compact: PersistedNodeHistoryStore = {
        version: 1,
        workflows: Object.fromEntries(sortedEntries.slice(0, Math.max(1, Math.floor(MAX_PERSISTED_WORKFLOWS / 2)))),
      };
      window.localStorage.setItem(NODE_HISTORY_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore persistence failures gracefully.
    }
  }
}

export function saveWorkflowNodeHistory(
  workflowId: string,
  nodes: Node[],
  nodeOutputHistory: Record<string, NodeOutputVersion[]>,
  nodeOutputs: Record<string, Record<string, unknown>>,
): void {
  if (typeof window === 'undefined' || !workflowId) return;
  const aiNodeIds = new Set(nodes.filter((node) => node.type === 'ai').map((node) => node.id));
  const persistedNodes: Record<string, PersistedNodeHistoryRecord> = {};

  for (const [nodeId, versions] of Object.entries(nodeOutputHistory || {})) {
    if (!aiNodeIds.has(nodeId) || !Array.isArray(versions) || versions.length === 0) continue;
    const sanitizedVersions = versions
      .slice(-MAX_NODE_OUTPUT_HISTORY)
      .map(sanitizePersistedVersion)
      .filter((entry): entry is NodeOutputVersion => entry !== null);
    if (sanitizedVersions.length === 0) continue;

    const activeVersion = findMatchingOutputVersion(versions, nodeOutputs[nodeId]);
    const activeVersionId =
      activeVersion && sanitizedVersions.some((entry) => entry.id === activeVersion.id)
        ? activeVersion.id
        : sanitizedVersions[sanitizedVersions.length - 1].id;

    persistedNodes[nodeId] = {
      activeVersionId,
      versions: sanitizedVersions,
    };
  }

  const store = readPersistedStore();
  if (Object.keys(persistedNodes).length === 0) {
    if (workflowId in store.workflows) {
      delete store.workflows[workflowId];
      writePersistedStore(store);
    }
    return;
  }

  store.workflows[workflowId] = {
    updatedAt: Date.now(),
    nodes: persistedNodes,
  };
  writePersistedStore(store);
}

export function loadWorkflowNodeHistory(
  workflowId: string,
  nodes: Node[],
): {
  nodeOutputHistory: Record<string, NodeOutputVersion[]>;
  nodeOutputs: Record<string, Record<string, unknown>>;
  aiResultOutputs: Record<string, Record<string, unknown>>;
} {
  const empty = { nodeOutputHistory: {}, nodeOutputs: {}, aiResultOutputs: {} };
  if (typeof window === 'undefined' || !workflowId) return empty;
  const store = readPersistedStore();
  const workflowEntry = store.workflows[workflowId];
  if (!workflowEntry?.nodes || typeof workflowEntry.nodes !== 'object') return empty;

  const aiNodeIds = new Set(nodes.filter((node) => node.type === 'ai').map((node) => node.id));
  const nodeOutputHistory: Record<string, NodeOutputVersion[]> = {};
  const nodeOutputs: Record<string, Record<string, unknown>> = {};
  const aiResultOutputs: Record<string, Record<string, unknown>> = {};

  for (const [nodeId, record] of Object.entries(workflowEntry.nodes)) {
    if (!aiNodeIds.has(nodeId) || !record || !Array.isArray(record.versions)) continue;
    const versions = record.versions
      .slice(-MAX_NODE_OUTPUT_HISTORY)
      .map(sanitizePersistedVersion)
      .filter((entry): entry is NodeOutputVersion => entry !== null);
    if (versions.length === 0) continue;

    const active =
      (record.activeVersionId ? versions.find((entry) => entry.id === record.activeVersionId) : undefined) ??
      versions[versions.length - 1];

    nodeOutputHistory[nodeId] = versions;
    nodeOutputs[nodeId] = active.outputs;
    aiResultOutputs[nodeId] = active.outputs;
  }

  return { nodeOutputHistory, nodeOutputs, aiResultOutputs };
}

export function deletePersistedWorkflowNodeHistory(workflowId: string): void {
  if (typeof window === 'undefined' || !workflowId) return;
  const store = readPersistedStore();
  if (!(workflowId in store.workflows)) return;
  delete store.workflows[workflowId];
  writePersistedStore(store);
}

export function clearAllPersistedNodeHistory(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(NODE_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors.
  }
}
