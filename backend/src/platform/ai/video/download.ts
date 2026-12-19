import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { ProviderError, ValidationError } from '../../../app/errors/index.ts';
import { fetchRemoteDownload, readDownloadBuffer } from '../../http/remote-download.ts';
import { createLogger } from '../../logging/logger.ts';
import type { RequestScope } from '../../runtime/request-scope.ts';
import { getScopedStoragePaths, writeFileAtomicAsync } from '../../storage/index.ts';
import {
  REMOTE_VIDEO_DOWNLOAD_TIMEOUT_MS,
  REMOTE_VIDEO_MAX_BYTES,
  VIDEO_MIME_EXT,
  type VideoFilePayload,
  type VideoPayload,
} from './types.ts';

const logger = createLogger({ module: 'video-service' });

export function inspectVideoBuffer(buffer: Buffer, contentType?: string): VideoFilePayload {
  const boxType = buffer.toString('ascii', 4, 8);
  const detectedType = buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
    ? 'video/webm'
    : boxType === 'ftyp'
      ? 'video/mp4'
      : contentType === 'video/quicktime' && ['moov', 'mdat', 'wide'].includes(boxType)
        ? 'video/quicktime'
        : '';
  if (!detectedType || (contentType && contentType !== 'application/octet-stream' && !VIDEO_MIME_EXT[contentType])) {
    throw new ProviderError('VIDEO_RESULT_INVALID', '视频生成完成，但供应商返回的内容不是有效的视频文件');
  }
  const mimeType =
    detectedType === 'video/mp4' && (contentType === 'video/quicktime' || contentType === 'video/x-m4v')
      ? contentType
      : detectedType;
  return { buffer, mimeType };
}

export function toVideoDataUrl(buffer: Buffer, contentType?: string): string {
  const payload = inspectVideoBuffer(buffer, contentType);
  return `data:${payload.mimeType};base64,${payload.buffer.toString('base64')}`;
}

function describeVideoDownloadError(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('大小限制')) return '视频文件超过大小限制（150 MB），请降低分辨率或时长';
  if (error instanceof ValidationError) return `视频下载地址被安全策略拒绝：${message}`;
  const cause = (error as { cause?: { code?: string } } | null)?.cause;
  const code = typeof cause?.code === 'string' ? cause.code : '';
  if (code === 'ENOTFOUND') return '视频文件域名解析失败，请检查网络或 DNS';
  if (code === 'UND_ERR_SOCKET') return '视频下载连接被上游中断（UND_ERR_SOCKET），请重试';
  if (code === 'ECONNRESET') return '视频下载连接被重置（ECONNRESET），请重试';
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return '视频下载连接超时，请检查网络或代理';
  if (error instanceof Error && error.name === 'TimeoutError') return '视频下载超时（60 秒），请检查网络或文件大小';
  return '视频生成完成，但下载失败，请检查文件大小或供应商连接';
}

function isTransientVideoDownloadError(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } } | null)?.cause;
  const code = typeof cause?.code === 'string' ? cause.code : '';
  return (
    ['UND_ERR_SOCKET', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'EPIPE'].includes(code) ||
    (error instanceof Error && error.name === 'TimeoutError')
  );
}

function sanitizeDownloadHost(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return 'invalid-url';
  }
}

export async function downloadRemoteVideo(
  url: string,
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>,
): Promise<VideoFilePayload> {
  const host = sanitizeDownloadHost(url);
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const timeout = AbortSignal.timeout(REMOTE_VIDEO_DOWNLOAD_TIMEOUT_MS);
    try {
      logger.info('video download started', { host, attempt });
      const fallbackHeaders: Record<string, string> | undefined =
        attempt > 1
          ? {
              'User-Agent':
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
              Accept: 'video/*,*/*;q=0.8',
            }
          : undefined;
      const headers =
        extraHeaders || fallbackHeaders ? { ...(extraHeaders || {}), ...(fallbackHeaders || {}) } : undefined;
      const response = await fetchRemoteDownload(
        url,
        '视频下载地址',
        signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers,
      );
      const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      logger.info('video download response', {
        host,
        attempt,
        status: response.status,
        contentType,
        contentLength: response.headers.get('content-length'),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ProviderError('VIDEO_DOWNLOAD_FAILED', `视频生成完成，但下载失败（HTTP ${response.status}）`, {
          upstreamStatus: response.status,
        });
      }

      const buffer = await readDownloadBuffer(response, REMOTE_VIDEO_MAX_BYTES, '视频文件超过大小限制');
      return inspectVideoBuffer(buffer, contentType);
    } catch (error) {
      signal?.throwIfAborted();
      lastError = error;
      if (error instanceof ProviderError || error instanceof ValidationError) throw error;
      const cause = (error as { cause?: { code?: string; message?: string } } | null)?.cause;
      logger.warn('video download failed', {
        host,
        attempt,
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message.slice(0, 200) : '',
        causeCode: typeof cause?.code === 'string' ? cause.code : '',
        causeMessage: typeof cause?.message === 'string' ? cause.message.slice(0, 200) : '',
      });
      if (attempt === 1 && isTransientVideoDownloadError(error)) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        signal?.throwIfAborted();
        continue;
      }
      break;
    }
  }
  throw new ProviderError('VIDEO_DOWNLOAD_FAILED', describeVideoDownloadError(lastError), {
    retryableNetworkError: true,
  });
}

export async function writeGeneratedVideoFile(buffer: Buffer, mimeType: string, scope?: RequestScope): Promise<string> {
  const ext = VIDEO_MIME_EXT[mimeType] || 'mp4';
  const fileName = `videos/${randomUUID()}.${ext}`;
  const filePath = path.join(getScopedStoragePaths(scope).generatedDir, fileName);
  await writeFileAtomicAsync(filePath, buffer, 0o644);
  return `/api/outputs/${fileName}`;
}

export async function saveGeneratedVideoDataUrl(value: unknown, scope?: RequestScope): Promise<string | null> {
  const match = String(value || '').match(/^data:([^;]+);base64,([a-zA-Z0-9+/=\s]+)$/);
  if (!match) return null;
  return writeGeneratedVideoFile(Buffer.from(match[2], 'base64'), match[1].toLowerCase(), scope);
}

export function videoPayloadToDataUrl(payload: VideoPayload): string {
  return 'dataUrl' in payload ? payload.dataUrl : toVideoDataUrl(payload.buffer, payload.mimeType);
}

export async function saveVideoPayload(payload: VideoPayload, scope?: RequestScope): Promise<string> {
  if ('dataUrl' in payload) return (await saveGeneratedVideoDataUrl(payload.dataUrl, scope)) || payload.dataUrl;
  return writeGeneratedVideoFile(payload.buffer, payload.mimeType, scope);
}
