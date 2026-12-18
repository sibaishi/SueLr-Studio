import { NotFoundError } from '../../app/errors/index.ts';
import { createLogger } from '../../platform/logging/logger.ts';
import { ensureResourceOwnership } from '../../platform/runtime/index.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import { isResourceVisibleForScope } from '../../platform/storage/index.ts';
import type { PlainObject } from '../types.ts';
import { migrateWorkflowDocument } from './workflow-migrations.ts';
import { exportWorkflowDocument, importWorkflowDocument } from './workflows.import-export.ts';
import { workflowsRepository } from './workflows.repository.ts';
import { normalizePersistedWorkflow } from './workflows.schema.ts';

const logger = createLogger({ module: 'workflows-service' });

type ScopeOptions = { scope?: RequestScope };
type WorkflowImportOptions = ScopeOptions & {
  id?: string;
  generateNewId?: boolean;
  mode?: string;
};

function asRequestScope(value: unknown): RequestScope | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RequestScope) : undefined;
}

function assertWorkflowVisible(workflow: PlainObject, scope?: RequestScope) {
  if (!isResourceVisibleForScope(workflow, scope)) {
    throw new NotFoundError('WORKFLOW_NOT_FOUND', '工作流不存在');
  }
  return workflow;
}

export class WorkflowsService {
  repository;

  constructor(repository = workflowsRepository) {
    this.repository = repository;
  }

  list(options: ScopeOptions = {}) {
    return this.repository
      .list()
      .filter((workflow) => isResourceVisibleForScope(workflow, options.scope))
      .map((workflow) => ensureResourceOwnership(workflow, options.scope) as PlainObject)
      .map((workflow) => ({
        id: workflow.id,
        name: workflow.name,
        description: workflow.description,
        nodeCount: Array.isArray(workflow.nodes) ? workflow.nodes.length : 0,
        updatedAt: workflow.updatedAt,
        coverUrl: typeof workflow.coverUrl === 'string' ? workflow.coverUrl : undefined,
      }))
      .sort((left, right) => (Number(right.updatedAt) || 0) - (Number(left.updatedAt) || 0));
  }

  getById(id: string, options: ScopeOptions = {}) {
    return ensureResourceOwnership(
      assertWorkflowVisible(this.repository.read(id).workflow, options.scope),
      options.scope,
    );
  }

  create(input: PlainObject, options: ScopeOptions = {}) {
    const id = input.id ? String(input.id) : `wf_${Date.now()}`;
    const { workflow: migrated } = migrateWorkflowDocument({ ...input, id });
    const workflow = normalizePersistedWorkflow(migrated, { preserveCreatedAt: false, scope: options.scope });
    this.repository.save(id, workflow);
    logger.info('workflow created', {
      workflowId: id,
    });
    return workflow;
  }

  update(id: string, input: PlainObject, options: ScopeOptions = {}) {
    const { workflow: existing } = this.repository.read(id);
    assertWorkflowVisible(existing, options.scope);
    const { workflow: migrated } = migrateWorkflowDocument({
      ...existing,
      ...input,
      id: existing.id,
      createdAt: existing.createdAt,
    });
    const updated = normalizePersistedWorkflow(migrated, {
      preserveCreatedAt: true,
      updatedAt: Date.now(),
      scope: asRequestScope(existing.scope) || options.scope,
    });
    this.repository.save(id, updated);
    logger.info('workflow updated', {
      workflowId: id,
    });
    return updated;
  }

  delete(id: string, _options: ScopeOptions = {}) {
    const { workflow } = this.repository.read(id);
    assertWorkflowVisible(workflow, _options.scope);
    this.repository.delete(id);
    logger.info('workflow deleted', { workflowId: id });
  }

  duplicate(id: string, options: ScopeOptions = {}) {
    const { workflow: source } = this.repository.read(id);
    assertWorkflowVisible(source, options.scope);
    const newId = `wf_${Date.now()}`;
    const duplicated = normalizePersistedWorkflow(
      {
        ...source,
        id: newId,
        name: `${source.name} (副本)`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      { preserveCreatedAt: true, updatedAt: Date.now(), scope: asRequestScope(source.scope) || options.scope },
    );
    this.repository.save(newId, duplicated);
    logger.info('workflow duplicated', { workflowId: id, duplicatedWorkflowId: newId });
    return duplicated;
  }

  export(id: string, _options: ScopeOptions = {}) {
    const { workflow } = this.repository.read(id);
    assertWorkflowVisible(workflow, _options.scope);
    return exportWorkflowDocument(workflow);
  }

  import(input: PlainObject, options: WorkflowImportOptions = {}) {
    const requestedId = options.id || input?.id;
    const hasExistingId =
      !options.generateNewId &&
      typeof requestedId === 'string' &&
      this.repository
        .list()
        .filter((workflow) => isResourceVisibleForScope(workflow, options.scope))
        .some((workflow) => workflow.id === requestedId);
    const { workflow, report } = importWorkflowDocument(input, { ...options, hasExistingId });
    this.repository.save(workflow.id, workflow);
    logger.info('workflow imported', { workflowId: workflow.id, result: report.result });
    return { workflow, report };
  }

  importDraft(input: PlainObject, options: ScopeOptions = {}) {
    const { workflow, report } = importWorkflowDocument(input, {
      generateNewId: true,
      mode: 'generate_new_id',
    });
    const scopedWorkflow = ensureResourceOwnership(workflow, options.scope);
    logger.info('workflow draft imported', { workflowId: scopedWorkflow.id, result: report.result });
    return { workflow: scopedWorkflow, report };
  }
}

export const workflowsService = new WorkflowsService();
