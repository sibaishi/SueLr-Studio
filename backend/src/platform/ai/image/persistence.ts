import { randomUUID } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import { createImageTimeout } from '../../http/image-timeout.ts';
import { fetchRemoteDownload, readDownloadBuffer } from '../../http/remote-download.ts';
import type { RequestScope } from '../../runtime/request-scope.ts';
import { validateImageBuffer } from '../../security/network-guards.ts';
import { getScopedStoragePaths, writeFileAtomicAsync } from '../../storage/index.ts';
import type { ImageRuntimeConfig } from './normalization.ts';
import { type buildSeedreamBody, describeSeedreamOutput } from './seedream.ts';
import type { ProgressCallback } from './shared.ts';

const REMOTE_IMAGE_DOWNLOAD_TIMEOUT_MS = 60_000;
const REMOTE_IMAGE_MAX_BYTES = 64 * 1024 * 1024;
const ALLOWED_IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

export interface PersistedGeneratedImage {
  fileName: string;
  url: string;
  absolutePath: string;
}

function describeFetchError(error: unknown): string {
  const err = error as { message?: string; code?: string; cause?: { message?: string; code?: string } } | null;
  const message = err?.message || String(error);
  const causeMessage = err?.cause?.message ? `; cause=${err.cause.message}` : '';
  const code = err?.cause?.code || err?.code;
  const codeMessage = code ? `; code=${code}` : '';
  return `${message}${causeMessage}${codeMessage}`;
}

function errorMessage(error: unknown): string {
  return (error as { message?: string } | null)?.message || String(error);
}

function sanitizeImageExt(mime: string): string {
  const raw = (mime.split('/').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (raw === 'jpeg') return 'jpeg';
  return ALLOWED_IMAGE_EXT.has(raw) ? raw : 'png';
}

async function writeGeneratedImageFile(
  fileName: string,
  buffer: Buffer,
  runtimeConfig: ImageRuntimeConfig,
): Promise<string> {
  const filePath = path.join(
    getScopedStoragePaths(runtimeConfig.scope as RequestScope | undefined).generatedDir,
    fileName,
  );
  await writeFileAtomicAsync(filePath, buffer, 0o644);
  return `/api/outputs/${fileName}`;
}

function getPersistedAbsolutePath(fileName: string, runtimeConfig: ImageRuntimeConfig): string {
  return path.join(getScopedStoragePaths(runtimeConfig.scope as RequestScope | undefined).generatedDir, fileName);
}

async function downloadRemoteImage(
  url: string,
  sendProgress: ProgressCallback,
  externalSignal: AbortSignal | undefined,
): Promise<string> {
  sendProgress?.('正在下载生成结果...');

  const timeout = createImageTimeout(REMOTE_IMAGE_DOWNLOAD_TIMEOUT_MS, externalSignal);
  try {
    const response = await fetchRemoteDownload(url, '图片下载地址', timeout.signal);
    timeout.startReceiving();
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type')?.split(';')[0].trim() || 'image/png';
    const buffer = await readDownloadBuffer(response, REMOTE_IMAGE_MAX_BYTES, '文件超过大小限制', timeout.onChunk);
    validateImageBuffer(buffer);
    return `data:${contentType};base64,${buffer.toString('base64')}`;
  } catch (error) {
    externalSignal?.throwIfAborted();
    throw new Error(`下载图片失败: ${describeFetchError(timeout.signal.reason ?? error)}`);
  } finally {
    timeout.dispose();
  }
}

export async function processGeneratedImageOutput({
  image,
  runtimeConfig,
  shouldPersistGeneratedOutputs,
  seedream,
  sendProgress,
  abortSignal,
  persistedFiles,
}: {
  image: string;
  runtimeConfig: ImageRuntimeConfig;
  shouldPersistGeneratedOutputs: boolean;
  seedream?: ReturnType<typeof buildSeedreamBody>;
  sendProgress?: ProgressCallback;
  abortSignal?: AbortSignal;
  persistedFiles: PersistedGeneratedImage[];
}): Promise<string | undefined> {
  let imageStr = String(image);
  if (imageStr.startsWith('http://') || imageStr.startsWith('https://')) {
    try {
      imageStr = await downloadRemoteImage(image, sendProgress, abortSignal);
    } catch (error) {
      abortSignal?.throwIfAborted();
      sendProgress?.(`下载远程图片失败，已保留原始URL继续流程: ${String(image)}; ${errorMessage(error)}`);
      return String(image);
    }
  } else if (!imageStr.startsWith('data:')) {
    throw new Error(`无法识别的图片返回格式: ${String(image).slice(0, 120)}`);
  }

  const match = imageStr.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return undefined;
  if (!shouldPersistGeneratedOutputs && !seedream) return imageStr;

  const buffer = Buffer.from(match[2], 'base64');
  let mime = match[1] || 'image/png';
  if (seedream) {
    const metadata = await sharp(buffer)
      .metadata()
      .catch(() => null);
    if (metadata?.width && metadata.height) {
      sendProgress?.(describeSeedreamOutput(seedream, metadata.width, metadata.height));
      if (['png', 'jpeg', 'webp'].includes(metadata.format)) mime = `image/${metadata.format}`;
    } else {
      sendProgress?.('无法读取 Seedream 5.5 返回图片的尺寸，已保留原始数据');
    }
  }
  if (mime !== match[1]) imageStr = `data:${mime};base64,${match[2]}`;
  if (!shouldPersistGeneratedOutputs) return imageStr;

  try {
    const ext = sanitizeImageExt(mime);
    const fileName = `images/${randomUUID()}.${ext}`;
    const url = await writeGeneratedImageFile(fileName, buffer, runtimeConfig);
    persistedFiles.push({ fileName, url, absolutePath: getPersistedAbsolutePath(fileName, runtimeConfig) });
    return url;
  } catch {
    return imageStr;
  }
}
