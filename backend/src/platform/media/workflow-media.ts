import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RequestScope } from '../runtime/request-scope.ts';
import { getScopedStoragePaths } from '../storage/index.ts';
import { extensionFromMimeType } from '../storage/workflow-runtime-assets.ts';
import { getMimeType, localUrlToFilePath } from './media-resolver.ts';

const inlineMedia = /^data:((?:image|video|audio)\/[\w.+-]+)(?:;charset=[\w-]+)?(;base64)?,/i;

export function decodeInlineWorkflowMedia(value: string) {
  const header = inlineMedia.exec(value);
  if (!header) return null;
  try {
    const body = value.slice(header[0].length);
    const bytes = header[2] ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body));
    return bytes.length ? { bytes, mimeType: header[1].toLowerCase() } : null;
  } catch {
    return null;
  }
}

export async function persistWorkflowMedia(url: string, scope?: RequestScope): Promise<string> {
  let media = decodeInlineWorkflowMedia(url);
  if (url.startsWith('/api/runtime/workflows/')) {
    const source = localUrlToFilePath(url, { scope });
    if (!source) return url;
    try {
      media = { bytes: await fs.readFile(source), mimeType: getMimeType(source) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return url;
      throw error;
    }
  }
  if (!media) return url;

  const { bytes, mimeType } = media;
  const { uploadsDir } = getScopedStoragePaths(scope);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const filename = `workflow-media-${digest}.${extensionFromMimeType(mimeType)}`;
  const target = path.join(uploadsDir, filename);
  await fs.mkdir(uploadsDir, { recursive: true });
  const entries = await fs.readdir(uploadsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || getMimeType(entry.name) !== mimeType) continue;
    try {
      const candidate = path.join(uploadsDir, entry.name);
      if ((await fs.stat(candidate)).size === bytes.length && bytes.equals(await fs.readFile(candidate))) {
        return `/api/files/${encodeURIComponent(entry.name)}`;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  const temporary = path.join(uploadsDir, `.${filename}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, target);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return `/api/files/${encodeURIComponent(filename)}`;
}
