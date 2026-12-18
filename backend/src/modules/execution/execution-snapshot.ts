import { randomUUID } from 'node:crypto';
import { ValidationError } from '../../app/errors/index.ts';
import type { PlainObject } from '../types.ts';
import { CURRENT_WORKFLOW_SCHEMA_VERSION } from '../workflows/workflow-migrations.ts';
import { normalizePersistedWorkflow } from '../workflows/workflows.schema.ts';

export const CURRENT_SNAPSHOT_VERSION = 1;

export interface ExecutionSnapshotNode extends PlainObject {
  id: string;
  type: string;
  version: number;
  position: { x: number; y: number };
  data: PlainObject;
  ui: PlainObject;
}

export interface ExecutionSnapshotEdge extends PlainObject {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}

export interface ExecutionSnapshot extends PlainObject {
  runId: string;
  workflowId: string;
  workflowVersion: number;
  snapshotVersion: number;
  source: 'draft' | 'persisted';
  nodeContractVersion: number;
  name: string;
  nodes: ExecutionSnapshotNode[];
  edges: ExecutionSnapshotEdge[];
  settings: PlainObject;
  createdAt: number;
}

type ExecutionSnapshotInput = {
  persistedWorkflow?: PlainObject | null;
  draftWorkflow?: PlainObject | null;
  runId?: string;
};

function buildRunId(workflowId: string): string {
  const now = new Date().toISOString().replace(/[:.]/g, '-');
  return `${now}_${randomUUID()}_${workflowId}`;
}

export function createExecutionSnapshot({
  persistedWorkflow,
  draftWorkflow,
  runId = undefined,
}: ExecutionSnapshotInput): ExecutionSnapshot {
  const source: 'draft' | 'persisted' = draftWorkflow ? 'draft' : 'persisted';
  const baseWorkflow = draftWorkflow || persistedWorkflow;
  if (!baseWorkflow) {
    throw new ValidationError('EXECUTION_WORKFLOW_REQUIRED', '执行时缺少工作流数据');
  }

  const persistedUpdatedAt = typeof persistedWorkflow?.updatedAt === 'number' ? persistedWorkflow.updatedAt : undefined;
  const normalizedWorkflow = normalizePersistedWorkflow(baseWorkflow, {
    preserveCreatedAt: true,
    updatedAt: persistedUpdatedAt,
  });
  const normalizedId = String(normalizedWorkflow.id || '');
  const resolvedRunId = runId || buildRunId(normalizedId);
  const persistedId = typeof persistedWorkflow?.id === 'string' && persistedWorkflow.id ? persistedWorkflow.id : '';

  return {
    runId: resolvedRunId,
    workflowId: persistedId || normalizedId,
    workflowVersion: Number(normalizedWorkflow.version) || CURRENT_WORKFLOW_SCHEMA_VERSION,
    snapshotVersion: CURRENT_SNAPSHOT_VERSION,
    source,
    nodeContractVersion: 1,
    name: String(normalizedWorkflow.name || ''),
    nodes: (Array.isArray(normalizedWorkflow.nodes) ? normalizedWorkflow.nodes : []) as ExecutionSnapshotNode[],
    edges: (Array.isArray(normalizedWorkflow.edges) ? normalizedWorkflow.edges : []) as ExecutionSnapshotEdge[],
    settings:
      normalizedWorkflow.settings &&
      typeof normalizedWorkflow.settings === 'object' &&
      !Array.isArray(normalizedWorkflow.settings)
        ? (normalizedWorkflow.settings as PlainObject)
        : {},
    createdAt: Date.now(),
  };
}
