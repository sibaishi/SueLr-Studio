import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { GenerationRecord } from '../../../../src/shared/types/generation.ts';
import type { RequestScope } from '../runtime/request-scope.ts';
import { getScopedStoragePaths, safeResolveWithin } from '../storage/index.ts';
import { writeJsonFile } from '../storage/json-store.ts';
import { persistWorkflowMedia } from './workflow-media.ts';

const generationSchema = z.object({
  version: z.literal(1),
  runId: z.string(),
  workflowId: z.string(),
  nodeId: z.string(),
  createdAt: z.number().finite(),
  prompt: z.string(),
  references: z.array(
    z.object({
      url: z.string(),
      kind: z.enum(['image', 'video', 'audio']),
      role: z.enum(['reference', 'mask']).optional(),
    }),
  ),
  parameters: z.record(z.string(), z.union([z.string(), z.number().finite(), z.boolean()])),
});

export type GenerationRecords = Map<string, GenerationRecord | null>;
export function generationValueKey(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
function recordPath(relativePath: string, scope?: RequestScope) {
  if (!safeResolveWithin(getScopedStoragePaths(scope).generatedDir, relativePath)) return null;
  return path.join(
    getScopedStoragePaths(scope).logsDir,
    'output-generation',
    `${generationValueKey(relativePath)}.json`,
  );
}
async function withFileReferences(record: GenerationRecord, scope?: RequestScope) {
  if (!Array.isArray(record.references)) return record;
  let changed = false;
  const references: GenerationRecord['references'] = [];
  for (const reference of record.references) {
    const url = /^(data:|\/api\/runtime\/workflows\/)/i.test(reference.url)
      ? await persistWorkflowMedia(reference.url, scope)
      : reference.url;
    if (url !== reference.url) changed = true;
    references.push({ ...reference, url });
  }
  return changed ? { ...record, references } : record;
}

export async function writeOutputGeneration(relativePath: string, record: GenerationRecord, scope?: RequestScope) {
  const target = recordPath(relativePath, scope);
  if (target) writeJsonFile(target, await withFileReferences(record, scope));
}

const pendingReads = new Map<string, Promise<GenerationRecord | null>>();

export function readOutputGeneration(relativePath: string, scope?: RequestScope): Promise<GenerationRecord | null> {
  const target = recordPath(relativePath, scope);
  if (!target) return Promise.resolve(null);
  const pending = pendingReads.get(target);
  if (pending) return pending;
  const read = readFileReferences(target, scope).finally(() => pendingReads.delete(target));
  pendingReads.set(target, read);
  return read;
}

async function readFileReferences(target: string, scope?: RequestScope) {
  const before = fs.statSync(target, { throwIfNoEntry: false });
  if (!before) return null;
  let json: unknown;
  try {
    json = JSON.parse(await fs.promises.readFile(target, 'utf8'));
  } catch {
    return null;
  }
  const parsed = generationSchema.safeParse(json);
  if (!parsed.success) return null;
  const record = await withFileReferences(parsed.data, scope);
  const after = fs.statSync(target, { throwIfNoEntry: false });
  if (record !== parsed.data && after?.ino === before.ino && after.mtimeMs === before.mtimeMs) {
    writeJsonFile(target, record);
  }
  return record;
}
export function deleteOutputGeneration(relativePath: string, scope?: RequestScope) {
  const target = recordPath(relativePath, scope);
  if (target) fs.rmSync(target, { force: true });
}
