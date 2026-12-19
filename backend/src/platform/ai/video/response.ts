import { ProviderError } from '../../../app/errors/index.ts';
import { toVideoDataUrl } from './download.ts';
import { isArkVideoTasksEndpoint, isVolcengineArkRuntime } from './protocols.ts';
import {
  ARK_VIDEO_TASKS_ENDPOINT,
  asRecord,
  getNestedRecord,
  getString,
  REMOTE_VIDEO_MAX_BYTES,
  type VideoProviderConfig,
} from './types.ts';

export { isArkVideoTasksEndpoint, isVolcengineArkRuntime };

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
  const output = getNestedRecord(data, 'output');
  return (
    getString(record.id) ||
    getString(record.task_id) ||
    getString(record.taskId) ||
    getString(nestedData.id) ||
    getString(nestedData.task_id) ||
    getString(nestedData.taskId) ||
    getString(output.task_id) ||
    getString(record.name) ||
    firstStringByKeys(data, ['id', 'task_id', 'taskId', 'name'])
  );
}

export function extractVideoFileId(data: unknown): string {
  const record = asRecord(data);
  const nestedData = getNestedRecord(data, 'data');
  return getString(record.file_id) || getString(nestedData.file_id) || firstStringByKeys(data, ['file_id']);
}

function isLikelyVideoResultUrl(url: string): boolean {
  return /^(?:https?:\/\/|\/|data:video\/)/i.test(url);
}

function extractUrlFromArray(value: unknown): string {
  if (!Array.isArray(value)) return '';
  for (const item of value) {
    if (typeof item === 'string' && item.trim() && isLikelyVideoResultUrl(item.trim())) {
      return item.trim();
    }
    if (item && typeof item === 'object') {
      const record = asRecord(item);
      const video = getNestedRecord(item, 'video');
      const candidate =
        getString(record.video_url) ||
        getString(record.url) ||
        getString(record.uri) ||
        getString(video.uri) ||
        getString(video.url);
      if (candidate && isLikelyVideoResultUrl(candidate)) return candidate;
    }
  }
  return '';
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
  const taskResult = getNestedRecord(nestedData, 'task_result');
  const topTaskResult = getNestedRecord(data, 'task_result');
  const response = getNestedRecord(data, 'response');
  const generateVideoResponse = getNestedRecord(response, 'generateVideoResponse');

  return (
    getString(record.video_url) ||
    getString(output.video_url) ||
    getString(content.video_url) ||
    getString(nestedData.video_url) ||
    getString(nestedDataOutput.video_url) ||
    getString(nestedDataContent.video_url) ||
    firstStringByKeys(data, ['video_url', 'file_url', 'media_url', 'download_url']) ||
    extractUrlFromArray(taskResult.videos) ||
    extractUrlFromArray(topTaskResult.videos) ||
    extractUrlFromArray(record.creations) ||
    extractUrlFromArray(nestedData.creations) ||
    extractUrlFromArray(generateVideoResponse.generatedSamples) ||
    extractUrlFromArray(record.output) ||
    extractUrlFromArray(nestedData.output) ||
    getString(nestedDataDataMetadata.url) ||
    firstStringByKeys(data, ['url', 'uri', 'result_url'], (url) =>
      /(?:\.(?:mp4|mov|webm|m4v)|\/videos?\/[^/]+\/(?:file|content)|:download)(?:[?#]|$)|^data:video\//i.test(url),
    )
  );
}

export function extractVideoTaskStatus(data: unknown): string {
  const record = asRecord(data);
  const nestedData = getNestedRecord(data, 'data');
  const output = getNestedRecord(data, 'output');
  const direct =
    getString(record.status) ||
    getString(record.task_status) ||
    getString(record.state) ||
    getString(nestedData.status) ||
    getString(nestedData.task_status) ||
    getString(nestedData.state) ||
    getString(output.task_status) ||
    getString(output.status) ||
    firstStringByKeys(data, ['status', 'task_status', 'state', 'phase']);
  if (direct) return direct;
  if (record.done === true) return record.error ? 'failed' : 'completed';
  if (record.done === false) return 'processing';
  return '';
}

export function normalizeVideoTaskStatus(status: unknown, hasVideoUrl = false, hasError = false): string {
  const normalized = String(status || '')
    .trim()
    .toLowerCase();

  if (['queued', 'pending', 'submitted', 'created', 'preparing', 'queueing'].includes(normalized)) return 'queued';
  if (['processing', 'running', 'in_progress', 'in-progress', 'progressing'].includes(normalized)) return 'processing';
  if (['succeeded', 'succeed', 'success', 'complete', 'completed', 'done', 'finished'].includes(normalized)) {
    return 'completed';
  }
  if (['failed', 'fail', 'error', 'errored'].includes(normalized)) return 'failed';
  if (['cancelled', 'canceled', 'aborted'].includes(normalized)) return 'cancelled';
  if (hasVideoUrl) return 'completed';
  if (hasError) return 'failed';
  return '';
}

export function extractVideoTaskError(data: unknown): string {
  const record = asRecord(data);
  const nestedData = getNestedRecord(data, 'data');
  const direct = record.error || nestedData.error || nestedData.task_status_msg || record.task_status_msg;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  if (direct && typeof direct === 'object') {
    const nested = firstStringByKeys(direct, ['message', 'detail', 'reason', 'error', 'code']);
    if (nested) return nested;
  }
  return firstStringByKeys(data, ['task_status_msg', 'error', 'message', 'detail', 'reason']);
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
