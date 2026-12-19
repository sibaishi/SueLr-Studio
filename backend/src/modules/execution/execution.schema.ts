import { z } from 'zod';
import { createPlainObjectSchema, createSafeIdSchema, isPlainObject } from '../../app/http/contract-schemas.ts';
import { zodValidator } from '../../app/middleware/zod-validator.ts';
import type { PlainObject } from '../types.ts';

const workflowIdSchema = createSafeIdSchema('workflow.id', 120, /^[a-zA-Z0-9._-]+$/);

const runIdSchema = createSafeIdSchema('runId', 200, /^[a-zA-Z0-9._:-]+$/);

const executionBodySchema = z
  .preprocess((value) => (value === undefined ? {} : value), createPlainObjectSchema('执行请求体必须为对象'))
  .superRefine((value, context) => {
    if (value.cachedNodeOutputs !== undefined) {
      if (!isPlainObject(value.cachedNodeOutputs)) {
        context.addIssue({
          code: 'custom',
          message: 'cachedNodeOutputs 必须为对象',
        });
      } else {
        for (const [nodeId, nodeOutput] of Object.entries(value.cachedNodeOutputs)) {
          if (!isPlainObject(nodeOutput)) {
            context.addIssue({
              code: 'custom',
              message: `cachedNodeOutputs.${nodeId} 必须为对象`,
            });
          }
        }
      }
    }
    if (value.source !== 'draft') return;
    if (!Array.isArray(value.nodes)) {
      context.addIssue({
        code: 'custom',
        message: 'draft 执行必须提供 nodes 数组',
      });
    }
    if (!Array.isArray(value.edges)) {
      context.addIssue({
        code: 'custom',
        message: 'draft 执行必须提供 edges 数组',
      });
    }
  })
  .transform((value) => {
    const source = value.source === 'draft' ? 'draft' : 'persisted';
    return {
      source,
      ...(typeof value.name === 'string' ? { name: value.name } : {}),
      ...(Array.isArray(value.nodes) ? { nodes: value.nodes } : {}),
      ...(Array.isArray(value.edges) ? { edges: value.edges } : {}),
      ...(isPlainObject(value.apiConfig) ? { apiConfig: value.apiConfig } : {}),
      ...(isPlainObject(value.cachedNodeOutputs) ? { cachedNodeOutputs: value.cachedNodeOutputs } : {}),
    } as PlainObject;
  });

const validateExecutionWorkflowIdBoundary = zodValidator(workflowIdSchema);
const validateExecutionRunIdBoundary = zodValidator(runIdSchema);
const validateExecutionBodyBoundary = zodValidator(executionBodySchema);

export function validateExecutionWorkflowId(value: unknown): string {
  return validateExecutionWorkflowIdBoundary(String(value || ''));
}

export function validateExecutionRunId(value: unknown): string {
  return validateExecutionRunIdBoundary(String(value || ''));
}

export function validateExecutionBody(value: unknown): PlainObject {
  return validateExecutionBodyBoundary(value);
}
