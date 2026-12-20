import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { normalizeWorkflowNodeType } from '../../../../src/shared/workflow/node-registry.js';
import { omitRetiredWorkflowNodes } from '../../../../src/shared/workflow/retired-nodes.js';
import { NotFoundError, ValidationError } from '../../app/errors/index.ts';
import { createLogger } from '../../platform/logging/logger.ts';
import { ensureStorageDirectories, STORAGE_PATHS, safeResolveWithin } from '../../platform/storage/index.ts';
import { writeJsonFile } from '../../platform/storage/json-store.ts';
import type { PlainObject } from '../types.ts';
import { LEGACY_BUILTIN_WORKFLOW_TEMPLATES } from './legacy-workflow-templates.ts';
import { BUILTIN_WORKFLOW_TEMPLATES } from './workflow-templates.ts';

const logger = createLogger({ module: 'workflows-repository' });

export class WorkflowsRepository {
  constructor() {
    ensureStorageDirectories();
    this.initializeBuiltinTemplates();
  }

  getFilePath(id: string) {
    const filePath = safeResolveWithin(STORAGE_PATHS.workflowsDir, `${id}.json`);
    if (!filePath) throw new ValidationError('WORKFLOW_INVALID', '工作流 ID 非法');
    return filePath;
  }

  private initializeBuiltinTemplates() {
    const files = new Set(fs.readdirSync(STORAGE_PATHS.workflowsDir).filter((file) => file.endsWith('.json')));
    for (const template of BUILTIN_WORKFLOW_TEMPLATES) {
      if (files.size === 0) {
        this.save(template.id, template);
        continue;
      }
      if (!files.has(`${template.id}.json`)) continue;

      const legacyMatches = LEGACY_BUILTIN_WORKFLOW_TEMPLATES.filter(({ id }) => id === template.id);
      if (legacyMatches.length === 0) continue;
      try {
        const filePath = this.getFilePath(template.id);
        const saved: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        // The seed ID and metadata also survive edits. Compare the entire original document.
        if (legacyMatches.some((legacy) => isDeepStrictEqual(saved, legacy))) {
          writeJsonFile(filePath, template);
        }
      } catch {
        logger.warn('could not update builtin workflow', { workflowId: template.id });
      }
    }
  }

  list(): PlainObject[] {
    const files = fs.readdirSync(STORAGE_PATHS.workflowsDir).filter((file) => file.endsWith('.json'));
    const workflows: PlainObject[] = [];
    for (const file of files) {
      try {
        const workflow: unknown = JSON.parse(fs.readFileSync(path.join(STORAGE_PATHS.workflowsDir, file), 'utf8'));
        if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
          logger.warn('skipping invalid workflow file', { file });
          continue;
        }
        workflows.push(omitRetiredWorkflowNodes(workflow as PlainObject));
      } catch {
        logger.warn('skipping unreadable workflow file', { file });
      }
    }
    return workflows;
  }

  read(id: string): { filePath: string; workflow: PlainObject } {
    const filePath = this.getFilePath(id);
    if (!fs.existsSync(filePath)) throw new NotFoundError('WORKFLOW_NOT_FOUND', '工作流不存在');
    const workflow = omitRetiredWorkflowNodes(JSON.parse(fs.readFileSync(filePath, 'utf-8'))) as PlainObject;
    if (Array.isArray(workflow?.nodes)) {
      workflow.nodes = workflow.nodes.map((node: unknown) => {
        if (node && typeof node === 'object' && !Array.isArray(node)) {
          const record = node as PlainObject;
          if (typeof record.type === 'string') {
            return { ...record, type: normalizeWorkflowNodeType(record.type) };
          }
        }
        return node;
      });
    }
    return { filePath, workflow };
  }

  save<T>(id: string, workflow: T): T {
    const filePath = this.getFilePath(id);
    writeJsonFile(filePath, workflow);
    return workflow;
  }

  delete(id: string) {
    const { filePath } = this.read(id);
    fs.unlinkSync(filePath);
  }
}

export const workflowsRepository = new WorkflowsRepository();
