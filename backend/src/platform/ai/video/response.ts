import { ProviderError } from '../../../app/errors/index.ts';
import { toVideoDataUrl } from './download.ts';
import {
  ARK_VIDEO_TASKS_ENDPOINT,
  asRecord,
  getNestedRecord,
  getString,
  REMOTE_VIDEO_MAX_BYTES,
  type VideoProviderConfig,
} from './types.ts';

export function isVolcengineArkRuntime(baseUrl: unknown): boolean {
  const value = String(baseUrl || '').toLowerCase();
  if (!value) return false;
  if (value.includes('/contents/generations/tasks')) return true;
  if (value.includes('volces.com')) return true;
  try {
    const host = new URL(value).hostname;
    return host.startsWith('ark.') || host.includes('.ark.');
  } catch {
    return false;
  }
}

export function isArkVideoTasksEndpoint(endpoint: unknown): boolean {
  return String(endpoint || '')
    .toLowerCase()
    .includes('/contents/generations/tasks');
}

export function resolveVideoTasksEndpoint(
  baseUrl: unknown,
  providerConfig?: VideoProviderConfig,
  endpoint?: unknown,
): string {
  if (isArkVideoTasksEndpoint(endpoint)) return String(endpoint);
  if (isVolcengineArkRuntime(baseUrl)) return ARK_VIDEO_TASKS_ENDPOINT;
  return String(endpoint || providerConfig?.videoEndpoint || '/v1/video/generations');
}

function firstStringByKeys(value: unknown, keys: string[], accepts = (_value: string) => true): string {
  if (!value || typeof value !== 'object') return '';
  const keySet = new Set(keys);
  const queue: unknown[] = [value];
  const seen = new Set<object>();
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item || typeof item !== 'object' || seen.has(item)) continue;
    seen.add(item);
    for (const [key, nested] of Object.entries(item)) {
      if (keySet.has(key) && typeof nested === 'string' && nested.trim() && accepts(nested.trim())) {
        return nested.trim();
      }
      if (nested && typeof nested === 'object') queue.push(nested);
    }
  }
  return '';
}

export function extractVideoTaskId(data: unknown): string {
  const record = asRecord(data);
  const nestedData = getNestedRecord(data, 'data');
  return (
    getString(record.id) ||
    getString(record.task_id) ||
    getString(nestedData.id) ||
    getString(nestedData.task_id) ||
    firstStringByKeys(data, ['id', 'task_id'])
  );
}

export function extractVideoUrl(data: unknown): string {
  const record = asRecord(data);
  const output = getNestedRecord(data, 'output');
  const content = getNestedRecord(data, 'content');
  const nestedData = getNestedRecord(data, 'data');
  const nestedDataOutput = getNestedRecord(nestedData, 'output');
  const nestedDataContent = getNestedRecord(nestedData, 'content');
  const nestedDataData = getNestedRecord(nestedData, 'data');
  const nestedDataDataMetadata = getNestedRecord(nestedDataData, 'metadata');
  return (
    getString(record.video_url) ||
    getString(output.video_url) ||
    getString(content.video_url) ||
    getString(nestedData.video_url) ||
    getString(nestedDataOutput.video_url) ||
    getString(nestedDataContent.video_url) ||
    firstStringByKeys(data, ['video_url', 'file_url', 'media_url', 'download_url']) ||
    getString(nestedDataDataMetadata.url) ||
    firstStringByKeys(data, ['url', 'result_url'], (url) =>
      /(?:\.(?:mp4|mov|webm|m4v)|\/videos?\/[^/]+\/file)(?:[?#]|$)|^data:video\//i.test(url),
    )
  );
}

export function extractVideoTaskStatus(data: unknown): string {
  return firstStringByKeys(data, ['status', 'state', 'phase']);
}

export function normalizeVideoTaskStatus(status: unknown, hasVideoUrl = false, hasError = false): string {
  const normalized = String(status || '')
    .trim()
    .toLowerCase();

  if (['queued', 'pending', 'submitted', 'created'].includes(normalized)) return 'queued';
  if (['processing', 'running', 'in_progress', 'in-progress', 'progressing'].includes(normalized)) return 'processing';
  if (['succeeded', 'success', 'complete', 'completed', 'done', 'finished'].includes(normalized)) return 'completed';
  if (['failed', 'error', 'errored'].includes(normalized)) return 'failed';
  if (['cancelled', 'canceled', 'aborted'].includes(normalized)) return 'cancelled';
  if (hasVideoUrl) return 'completed';
  if (hasError) return 'failed';
  return '';
}

export function extractVideoTaskError(data: unknown): string {
  const record = asRecord(data);
  const nestedData = getNestedRecord(data, 'data');
  const direct = record.error || nestedData.error;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  if (direct && typeof direct === 'object') {
    const nested = firstStringByKeys(direct, ['message', 'detail', 'reason', 'error', 'code']);
    if (nested) return nested;
  }
  return firstStringByKeys(data, ['error', 'message', 'detail', 'reason']);
}

export function resolveVideoResultUrl(value: string, requestUrl: string): string {
  const candidate = value.trim();
  const inline = candidate.match(/^data:(video\/(?:mp4|webm|quicktime|x-m4v));base64,([a-z0-9+/=\s]+)$/i);
  if (inline) {
    const encoded = inline[2].replace(/\s/g, '');
    if (encoded.length > Math.ceil(REMOTE_VIDEO_MAX_BYTES / 3) * 4) {
      throw new ProviderError('VIDEO_RESULT_INVALID', '视频文件超过大小限制');
    }
    return toVideoDataUrl(Buffer.from(encoded, 'base64'), inline[1].toLowerCase());
  }
  try {
    const url = new URL(candidate, requestUrl);
    if (
      candidate &&
      !candidate.startsWith('?') &&
      !candidate.startsWith('#') &&
      /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    // Report a stable error without including signed URLs.
  }
  throw new ProviderError('VIDEO_RESULT_INVALID', '视频生成完成，但供应商返回的视频地址无效');
}
