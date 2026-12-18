import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ensureDir } from './ensure-dir.ts';

const fileWriteQueues = new Map<string, Promise<unknown>>();

export function withFileLock<T>(filePath: string, task: () => Promise<T> | T): Promise<T> {
  const key = path.resolve(filePath);
  const previous = fileWriteQueues.get(key) ?? Promise.resolve();
  const next = previous.then(() => task());
  const tracked = next
    .catch(() => undefined)
    .finally(() => {
      if (fileWriteQueues.get(key) === tracked) {
        fileWriteQueues.delete(key);
      }
    });
  fileWriteQueues.set(key, tracked);
  return next;
}

export function ensureJsonFile(filePath: string, fallback: unknown) {
  ensureDir(path.dirname(filePath));
  if (!fs.existsSync(filePath)) {
    writeJsonFile(filePath, fallback);
  }
}

export function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonFile(filePath: string, value: unknown) {
  ensureDir(path.dirname(filePath));
  const temporaryPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporaryPath, JSON.stringify(value, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    fs.renameSync(temporaryPath, filePath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }
}

export async function writeFileAtomicAsync(filePath: string, data: Buffer | string, mode = 0o600): Promise<void> {
  const directory = path.dirname(filePath);
  await mkdir(directory, { recursive: true });
  const temporaryPath = path.join(directory, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporaryPath, data, { flag: 'wx', mode });
    await rename(temporaryPath, filePath);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export function updateJsonFileLocked<T>(
  filePath: string,
  fallback: T,
  updater: (current: T) => T | Promise<T>,
): Promise<T> {
  return withFileLock(filePath, async () => {
    const current = readJsonFile(filePath, fallback);
    const updated = await updater(current);
    await writeFileAtomicAsync(filePath, JSON.stringify(updated, null, 2), 0o600);
    return updated;
  });
}
