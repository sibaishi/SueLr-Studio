import { assertSafeRemoteDownloadUrl } from '../security/network-guards.ts';
import { proxyAwareFetch } from './proxy-aware-fetch.ts';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const SENSITIVE_REDIRECT_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization', 'x-api-key']);

function stripSensitiveHeaders(headers?: Record<string, string>): Record<string, string> | undefined {
  if (!headers) return undefined;
  const filtered: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(key.toLowerCase())) {
      filtered[key] = value;
    }
  }
  return Object.keys(filtered).length > 0 ? filtered : undefined;
}

export async function fetchRemoteDownload(
  source: string,
  fieldName: string,
  signal: AbortSignal,
  headers?: Record<string, string>,
): Promise<Response> {
  let url = new URL(source);
  const initialOrigin = url.origin;
  let activeHeaders = headers;

  for (let redirects = 0; ; redirects += 1) {
    signal.throwIfAborted();
    await assertSafeRemoteDownloadUrl(url, fieldName);
    const response = await proxyAwareFetch(url.href, {
      signal,
      redirect: 'manual',
      ...(activeHeaders ? { headers: activeHeaders } : {}),
    });
    const location = response.headers.get('location');
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;

    await response.body?.cancel();
    if (redirects >= MAX_REDIRECTS) throw new Error('远程资源重定向次数超过限制');
    url = new URL(location, url);
    if (url.origin !== initialOrigin) {
      activeHeaders = stripSensitiveHeaders(activeHeaders);
    }
  }
}

export async function readDownloadBuffer(
  response: Response,
  maxBytes: number,
  sizeError: string,
  onChunk?: () => void,
): Promise<Buffer<ArrayBuffer>> {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error(sizeError);
  }

  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, totalBytes);
      if (!value.byteLength) continue;
      onChunk?.();
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error(sizeError);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}
