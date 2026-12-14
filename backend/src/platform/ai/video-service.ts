import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  isSeedanceModel,
  resolveVideoModelCapabilities,
  resolveSeedanceVersion,
  supportsVideoDuration,
  supportsVideoResolution,
  VIDEO_RESOLUTION_VALUES,
} from '../../../../src/shared/workflow/video-capabilities.ts';
import { ProviderError, ValidationError } from '../../app/errors/index.ts';
import { resolveModelRuntime } from '../../engine/helpers/apiConfig.ts';
import { fileToBase64, isLocalFileUrl } from '../../engine/helpers/fileHelper.ts';
import { createLogger } from '../logging/logger.ts';
import { formatVideoProviderStatus } from '../providers/provider-http.ts';
import { getProviderAdapter } from '../providers/index.ts';
import type { RequestScope } from '../runtime/request-scope.ts';
import { fetchRemoteDownload, readDownloadBuffer } from '../http/remote-download.ts';
import { getScopedStoragePaths } from '../storage/index.ts';
import { waitForAsyncTask } from './async-task-runner.ts';

const REMOTE_VIDEO_DOWNLOAD_TIMEOUT_MS = 60_000;
const REMOTE_VIDEO_MAX_BYTES = 150 * 1024 * 1024;
const ARK_VIDEO_TASKS_ENDPOINT = '/contents/generations/tasks';
const logger = createLogger({ module: 'video-service' });

const VIDEO_MIME_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
};

type ProgressHandler = (message: string) => void;
type JsonRecord = Record<string, unknown>;
type MediaInput = unknown[] | unknown;

interface ProviderConfig extends JsonRecord {
  videoEndpoint?: string;
}

interface RuntimeConfig {
  apiKey?: string;
  baseUrl: string;
  providerConfig?: ProviderConfig;
  projectModels?: unknown[];
  abortSignal?: AbortSignal;
  persistGeneratedOutputs?: boolean;
  onDownloadFailed?: (task: VideoResultTask) => void;
  scope?: RequestScope;
}

interface VideoMessage {
  content?: unknown;
  [key: string]: unknown;
}

interface AudioPayload {
  data?: unknown;
  format?: unknown;
}

interface VideoGenerationRequest extends JsonRecord {
  model?: string;
  prompt?: unknown;
  duration?: unknown;
  aspect_ratio?: string;
  resolution?: unknown;
  watermark?: unknown;
  generate_audio?: unknown;
  image_url?: unknown;
  image_urls?: unknown[];
  video_url?: unknown;
  video_urls?: unknown[];
  input_audio?: unknown;
  input_audios?: unknown[];
  first_frame?: unknown;
  last_frame?: unknown;
  messages?: VideoMessage[];
}

interface SubmitVideoGenerationRequest extends RuntimeConfig, VideoGenerationRequest {
  signal?: AbortSignal;
  sendProgress?: ProgressHandler;
}

interface PollVideoTaskRequest extends RuntimeConfig {
  taskId: string;
  endpoint?: string;
  signal?: AbortSignal;
}

export type VideoResultTask = Pick<PollVideoTaskRequest, 'taskId' | 'endpoint' | 'baseUrl'>;

interface WaitForVideoTaskRequest extends PollVideoTaskRequest {
  sendProgress?: ProgressHandler;
}

interface VideoGenerationPayload {
  parts: Array<Record<string, unknown>>;
  images: string[];
  videos: string[];
  audios: Array<{ data: string; format: string }>;
  firstFrame?: string;
  lastFrame?: string;
}

type VideoTask =
  | { mode: 'poll'; taskId: string; endpoint: string; raw: unknown }
  | { mode: 'sync'; videoUrl: string; raw: unknown };

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function getNestedRecord(value: unknown, key: string): JsonRecord {
  return asRecord(asRecord(value)[key]);
}

function getString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeTextInput(value: unknown): string {
  if (Array.isArray(value)) {
    return value.filter((item) => item !== undefined && item !== null && item !== '').join('\n');
  }
  return String(value || '').trim();
}

function normalizeMediaArray(value: MediaInput): unknown[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.filter((item) => item !== undefined && item !== null && item !== '');
  }
  return [value];
}

function summarizeMedia(value: unknown): JsonRecord | null {
  const text = String(value || '');
  const dataMatch = text.match(/^data:([^;]+);base64,(.*)$/s);
  if (dataMatch) {
    return {
      kind: 'data-url',
      mimeType: dataMatch[1],
      base64Length: dataMatch[2].replace(/\s+/g, '').length,
    };
  }
  if (text.startsWith('/api/')) return { kind: 'local-api-url', length: text.length };
  if (/^https?:\/\//i.test(text)) {
    try {
      const parsed = new URL(text);
      return { kind: 'remote-url', host: parsed.host, path: parsed.pathname };
    } catch {
      return { kind: 'remote-url', length: text.length };
    }
  }
  return text ? { kind: 'other', length: text.length } : null;
}

function summarizeMediaList(value: MediaInput): JsonRecord[] {
  return normalizeMediaArray(value)
    .map(summarizeMedia)
    .filter((item): item is JsonRecord => Boolean(item));
}

function normalizeDuration(value: unknown, model: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const duration = Number(value);
  if (!Number.isFinite(duration) || !Number.isInteger(duration)) {
    throw new ProviderError('VIDEO_PARAM_INVALID', '视频时长 duration 必须为整数秒');
  }
  if (!supportsVideoDuration(model, duration)) {
    const capabilities = resolveVideoModelCapabilities(model);
    const supported = capabilities.durations
      ? capabilities.durations.join(' / ')
      : `4 到 ${capabilities.durationMax}`;
    throw new ProviderError(
      'VIDEO_PARAM_UNSUPPORTED',
      `当前模型不支持 ${duration} 秒的视频时长（支持 ${supported}${capabilities.allowAutoDuration ? ' 或自动' : ''}）`,
    );
  }
  return duration;
}

function normalizeVideoResolution(value: unknown, model: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const resolution = String(value).trim().toLowerCase();
  if (resolution === 'auto') return undefined;
  if (
    !(VIDEO_RESOLUTION_VALUES as readonly string[]).includes(resolution) ||
    !supportsVideoResolution(model, resolution)
  ) {
    throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', `当前模型不支持分辨率 ${resolution}`);
  }
  return resolution;
}

function normalizeOptionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new ProviderError('VIDEO_PARAM_INVALID', `${label}必须是布尔值`);
}

function toInputAudioPart(base64: string): { type: 'input_audio'; input_audio: { data: string; format: string } } {
  const mimeMatch = String(base64).match(/^data:(audio\/[^;]+);/);
  const format = mimeMatch ? mimeMatch[1].split('/')[1] : 'mp3';
  return { type: 'input_audio', input_audio: { data: String(base64).split(',')[1], format } };
}

function isVolcengineArkRuntime(baseUrl: unknown): boolean {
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

function isArkVideoTasksEndpoint(endpoint: unknown): boolean {
  return String(endpoint || '')
    .toLowerCase()
    .includes('/contents/generations/tasks');
}

function resolveVideoTasksEndpoint(baseUrl: unknown, providerConfig?: ProviderConfig, endpoint?: unknown): string {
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

function extractVideoTaskId(data: unknown): string {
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

function extractVideoUrl(data: unknown): string {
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

function extractVideoTaskStatus(data: unknown): string {
  return firstStringByKeys(data, ['status', 'state', 'phase']);
}

function normalizeVideoTaskStatus(status: unknown, hasVideoUrl = false, hasError = false): string {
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

function extractVideoTaskError(data: unknown): string {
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

/**
 * 单图默认作为首帧（不写 role），多图才进入「参考图」场景。
 * 官方文档：图生视频-首帧的 role 为 first_frame 或不填；参考图必须显式 reference_image。
 */
function shouldUseReferenceImageRole(imageCount: number): boolean {
  return imageCount > 1;
}

function buildArkVideoContent({
  prompt,
  image_url,
  image_urls,
  video_url,
  video_urls,
  input_audio,
  input_audios,
  first_frame,
  last_frame,
  messages,
}: VideoGenerationRequest): Array<Record<string, unknown>> {
  const hasExplicitMedia = Boolean(
    image_url ||
      image_urls?.length ||
      video_url ||
      video_urls?.length ||
      input_audio ||
      input_audios?.length ||
      first_frame ||
      last_frame,
  );
  if (!hasExplicitMedia && Array.isArray(messages) && messages.length > 0) {
    const content = messages.flatMap((message) => {
      if (Array.isArray(message?.content)) return message.content;
      if (typeof message?.content === 'string' && message.content.trim()) {
        return [{ type: 'text', text: message.content.trim() }];
      }
      return [];
    });
    if (content.length > 0) return content;
  }

  const content: Array<Record<string, unknown>> = [];
  const text = normalizeTextInput(prompt);
  if (text) content.push({ type: 'text', text });

  if (first_frame) {
    content.push({ type: 'image_url', image_url: { url: first_frame }, role: 'first_frame' });
  }
  if (last_frame) {
    content.push({ type: 'image_url', image_url: { url: last_frame }, role: 'last_frame' });
  }

  const images = normalizeMediaArray(image_urls?.length ? image_urls : image_url);
  const imageRole = shouldUseReferenceImageRole(images.length) ? 'reference_image' : '';
  for (const image of images) {
    content.push({
      type: 'image_url',
      image_url: { url: image },
      ...(imageRole ? { role: imageRole } : {}),
    });
  }
  for (const video of normalizeMediaArray(video_urls?.length ? video_urls : video_url)) {
    content.push({ type: 'video_url', video_url: { url: video }, role: 'reference_video' });
  }
  for (const audio of normalizeMediaArray(input_audios?.length ? input_audios : input_audio)) {
    const audioRecord = asRecord(audio);
    if (audioRecord.data && audioRecord.format) {
      content.push({
        type: 'audio_url',
        audio_url: { url: `data:audio/${audioRecord.format};base64,${audioRecord.data}` },
        role: 'reference_audio',
      });
    } else {
      content.push({ type: 'audio_url', audio_url: { url: audio }, role: 'reference_audio' });
    }
  }

  return content;
}

async function buildVideoGenerationPayload(
  prompt: string,
  inputs: VideoGenerationRequest,
  scope?: RequestScope,
  sendProgress?: ProgressHandler,
): Promise<VideoGenerationPayload> {
  const parts: Array<Record<string, unknown>> = [];

  if (prompt) {
    parts.push({ type: 'text', text: prompt });
  }

  async function addImage(source: unknown): Promise<string> {
    const url = await fileToBase64(source, { scope });
    if (!url || isLocalFileUrl(url) || !/^(?:data:image\/[^,]+,.|https?:\/\/)/i.test(url)) {
      throw new ProviderError('VIDEO_IMAGE_INVALID', '视频输入图片读取失败，请重新选择图片后再试。');
    }
    parts.push({ type: 'image_url', image_url: { url } });
    return url;
  }

  const firstFrame = inputs.first_frame ? await addImage(inputs.first_frame) : undefined;
  const lastFrame = inputs.last_frame ? await addImage(inputs.last_frame) : undefined;
  const images: string[] = [];
  const references = normalizeMediaArray(inputs.reference);
  const sources = references.length
    ? references
    : normalizeMediaArray(inputs.image_urls?.length ? inputs.image_urls : inputs.image_url);
  for (const source of sources) {
    images.push(await addImage(source));
  }

  const videos: string[] = [];
  for (const videoUrl of normalizeMediaArray(inputs.video || inputs.video_url || inputs.video_urls)) {
    const base64 = await fileToBase64(videoUrl, { scope });
    if (!base64) continue;
    videos.push(base64);
    parts.push({ type: 'image_url', image_url: { url: base64 } });
  }

  const audios: Array<{ data: string; format: string }> = [];
  for (const audioUrl of normalizeMediaArray(inputs.audio || inputs.input_audio || inputs.input_audios)) {
    const base64 = await fileToBase64(audioUrl, { scope });
    if (!base64) continue;
    const audioPart = toInputAudioPart(base64);
    audios.push(audioPart.input_audio);
    parts.push(audioPart);
  }

  const imageCount = images.length + Number(Boolean(firstFrame)) + Number(Boolean(lastFrame));
  const frameInfo = lastFrame ? '（首帧、尾帧）' : firstFrame ? '（首帧）' : '';
  sendProgress?.(`已整理输入素材: 图片 ${imageCount}${frameInfo}，视频 ${videos.length}，音频 ${audios.length}`);

  return { parts, images, videos, audios, firstFrame, lastFrame };
}

function resolveVideoResultUrl(value: string, requestUrl: string): string {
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

interface VideoFilePayload {
  buffer: Buffer;
  mimeType: string;
}

type VideoPayload = { dataUrl: string } | VideoFilePayload;

function inspectVideoBuffer(buffer: Buffer, contentType?: string): VideoFilePayload {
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

function toVideoDataUrl(buffer: Buffer, contentType?: string): string {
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

async function downloadRemoteVideo(url: string, signal?: AbortSignal): Promise<VideoFilePayload> {
  const host = sanitizeDownloadHost(url);
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const timeout = AbortSignal.timeout(REMOTE_VIDEO_DOWNLOAD_TIMEOUT_MS);
    try {
      logger.info('video download started', { host, attempt });
      const response = await fetchRemoteDownload(
        url,
        '视频下载地址',
        signal ? AbortSignal.any([signal, timeout]) : timeout,
        // 部分中转的 CDN/WAF 会重置没有浏览器标识的请求，第二次改用浏览器 UA 兜底。
        attempt > 1
          ? {
              'User-Agent':
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
              Accept: 'video/*,*/*;q=0.8',
            }
          : undefined,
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
        throw new ProviderError('VIDEO_DOWNLOAD_FAILED', `视频生成完成，但下载失败（HTTP ${response.status}）`, { upstreamStatus: response.status });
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
  throw new ProviderError('VIDEO_DOWNLOAD_FAILED', describeVideoDownloadError(lastError));
}

function writeGeneratedVideoFile(buffer: Buffer, mimeType: string, scope?: RequestScope): string {
  const ext = VIDEO_MIME_EXT[mimeType] || 'mp4';
  const fileName = `videos/${randomUUID()}.${ext}`;
  const filePath = path.join(getScopedStoragePaths(scope).generatedDir, fileName);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);
  return `/api/outputs/${fileName}`;
}

function saveGeneratedVideoDataUrl(value: unknown, scope?: RequestScope): string | null {
  const match = String(value || '').match(/^data:([^;]+);base64,([a-zA-Z0-9+/=\s]+)$/);
  if (!match) return null;
  return writeGeneratedVideoFile(Buffer.from(match[2], 'base64'), match[1].toLowerCase(), scope);
}

function videoPayloadToDataUrl(payload: VideoPayload): string {
  return 'dataUrl' in payload ? payload.dataUrl : toVideoDataUrl(payload.buffer, payload.mimeType);
}

function saveVideoPayload(payload: VideoPayload, scope?: RequestScope): string {
  if ('dataUrl' in payload) return saveGeneratedVideoDataUrl(payload.dataUrl, scope) || payload.dataUrl;
  return writeGeneratedVideoFile(payload.buffer, payload.mimeType, scope);
}

export async function submitVideoGeneration({
  apiKey,
  baseUrl,
  providerConfig,
  projectModels,
  model,
  prompt,
  duration,
  aspect_ratio,
  resolution,
  watermark,
  generate_audio,
  image_url,
  image_urls,
  video_url,
  video_urls,
  input_audio,
  input_audios,
  first_frame,
  last_frame,
  messages,
  signal,
  sendProgress,
}: SubmitVideoGenerationRequest): Promise<VideoTask> {
  if (!apiKey) {
    throw new Error('Missing API Key');
  }
  if (!model) {
    throw new Error('缺少视频模型 model');
  }
  if (
    !normalizeTextInput(prompt) &&
    !(
      image_url ||
      image_urls?.length ||
      video_url ||
      video_urls?.length ||
      input_audio ||
      input_audios?.length ||
      first_frame ||
      last_frame ||
      messages?.length
    )
  ) {
    throw new Error('缺少视频生成输入');
  }

  const runtimeConfig = { apiKey, baseUrl, providerConfig, projectModels };
  const adapter = getProviderAdapter();
  const resolved = resolveModelRuntime(runtimeConfig, model, { expectedType: 'video', purpose: 'video' });
  const resolvedModelId = resolved.model?.modelId || model;
  const endpoint = resolveVideoTasksEndpoint(baseUrl, providerConfig, resolved.endpoint);
  const usesArkVideoTasks = isArkVideoTasksEndpoint(endpoint);
  const capabilities = resolveVideoModelCapabilities(resolvedModelId);
  const imageInputs = normalizeMediaArray(image_urls?.length ? image_urls : image_url);
  const videoInputs = normalizeMediaArray(video_urls?.length ? video_urls : video_url);
  const audioInputs = normalizeMediaArray(input_audios?.length ? input_audios : input_audio);

  if (isSeedanceModel(resolvedModelId)) {
    if (imageInputs.length > capabilities.maxReferenceImages) {
      throw new ProviderError(
        'VIDEO_PARAM_UNSUPPORTED',
        `当前模型最多接收 ${capabilities.maxReferenceImages} 张图片`,
      );
    }
    if (videoInputs.length > capabilities.maxReferenceVideos) {
      throw new ProviderError(
        'VIDEO_PARAM_UNSUPPORTED',
        `当前模型最多接收 ${capabilities.maxReferenceVideos} 个参考视频`,
      );
    }
    if (audioInputs.length > 0) {
      if (!capabilities.referenceAudio) {
        throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', '当前模型不支持参考音频');
      }
      if (audioInputs.length > capabilities.referenceAudio.maxCount) {
        throw new ProviderError(
          'VIDEO_PARAM_UNSUPPORTED',
          `参考音频最多 ${capabilities.referenceAudio.maxCount} 段`,
        );
      }
    }
  }
  const normalizedDuration = normalizeDuration(duration, resolvedModelId);
  const normalizedResolution = normalizeVideoResolution(resolution, resolvedModelId);
  const normalizedWatermark = normalizeOptionalBoolean(watermark, '水印');
  const normalizedGenerateAudio = normalizeOptionalBoolean(generate_audio, '生成音频');

  if (normalizedWatermark !== undefined && !capabilities.watermark) {
    throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', '当前模型不支持水印开关');
  }
  if (normalizedGenerateAudio !== undefined && !capabilities.generateAudio) {
    throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', '当前模型不支持生成音频');
  }
  if ((first_frame || last_frame) && !capabilities.firstLastFrame) {
    throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', '当前模型不支持首帧/尾帧');
  }
  if (last_frame && !first_frame) {
    throw new ProviderError('VIDEO_PARAM_INVALID', '使用尾帧时需要同时提供首帧');
  }
  // 官方文档：首帧、首尾帧与全模态参考（参考图/视频/音频）三种场景互斥。
  if ((first_frame || last_frame) && (imageInputs.length > 0 || videoInputs.length > 0 || audioInputs.length > 0)) {
    throw new ProviderError(
      'VIDEO_PARAM_INVALID',
      '首帧/尾帧不能与参考图、参考视频或参考音频同时使用',
    );
  }

  const optionalVideoParams = {
    ...(normalizedResolution ? { resolution: normalizedResolution } : {}),
    ...(normalizedWatermark !== undefined ? { watermark: normalizedWatermark } : {}),
    ...(normalizedGenerateAudio !== undefined ? { generate_audio: normalizedGenerateAudio } : {}),
  };

  const durationParams = normalizedDuration !== undefined ? { duration: normalizedDuration } : {};
  const ratio = aspect_ratio && aspect_ratio !== 'auto' ? aspect_ratio : undefined;
  const frameInputs = [first_frame, last_frame].filter(Boolean);
  const images = frameInputs.length ? frameInputs : imageInputs;
  const usesSeedanceRelay =
    isSeedanceModel(resolvedModelId) &&
    /(?:^|\/)v1\/video\/generations\/?(?:[?#]|$)/i.test(endpoint) &&
    images.length > 0;
  const media = { image_url, image_urls, video_url, video_urls, input_audio, input_audios, first_frame, last_frame };
  const controls = { ...durationParams, ...(ratio ? { ratio } : {}), ...optionalVideoParams };
  const flatParams = {
    model: resolvedModelId,
    ...(prompt ? { prompt } : {}),
    ...durationParams,
    ...(ratio ? { aspect_ratio: ratio } : {}),
    ...optionalVideoParams,
  };

  let body: JsonRecord;
  if (usesArkVideoTasks) {
    body = { model: resolvedModelId, content: buildArkVideoContent({ prompt, ...media, messages }), ...controls };
  } else if (usesSeedanceRelay) {
    // New API reads images, then its Doubao adapter uses metadata.content for explicit media roles.
    // The prompt is appended by the adapter. Don't repeat it or attach a third copy via messages.
    body = {
      ...flatParams,
      images,
      metadata: { ...controls, content: buildArkVideoContent(media) },
    };
  } else {
    body = {
      ...flatParams,
      ...(image_url ? { image_url } : {}),
      ...(image_urls?.length ? { image_urls } : {}),
      ...(video_url ? { video_url } : {}),
      ...(video_urls?.length ? { video_urls } : {}),
      ...(input_audio ? { input_audio } : {}),
      ...(input_audios?.length ? { input_audios } : {}),
      ...(first_frame ? { first_frame } : {}),
      ...(last_frame ? { last_frame } : {}),
      ...(messages?.length ? { messages } : {}),
    };
  }
  sendProgress?.(`调用视频生成接口: ${endpoint}; model=${resolvedModelId}`);
  logger.info('video generation request prepared', {
    endpoint,
    model: resolvedModelId,
    mode: usesArkVideoTasks ? 'content' : usesSeedanceRelay ? 'seedance-relay' : 'flat',
    promptLength: normalizeTextInput(prompt).length,
    duration: normalizedDuration,
    aspectRatio: aspect_ratio || '',
    resolution: normalizedResolution || '',
    watermark: normalizedWatermark,
    generateAudio: normalizedGenerateAudio,
    firstFrame: summarizeMedia(first_frame),
    lastFrame: summarizeMedia(last_frame),
    imageUrl: summarizeMedia(image_url),
    imageUrls: summarizeMediaList(image_urls),
    videoUrl: summarizeMedia(video_url),
    videoUrls: summarizeMediaList(video_urls),
    inputAudio: summarizeMedia(input_audio),
    inputAudios: summarizeMediaList(input_audios),
    messagesCount: Array.isArray(body.messages) ? body.messages.length : 0,
  });
  const response = await adapter.jsonRequest({
    apiKey,
    providerConfig,
    baseUrl,
    endpoint,
    method: 'POST',
    signal,
    errorCode: 'VIDEO_SUBMIT_FAILED',
    body,
  });

  const data = await response.json().catch(() => ({}));
  const dataRecord = asRecord(data);
  const dataError = asRecord(dataRecord.error);
  if (!response.ok) {
    throw new ProviderError(
      'VIDEO_SUBMIT_FAILED',
      getString(dataError.message) || getString(dataRecord.message) || 'VIDEO_SUBMIT_FAILED',
    );
  }

  const videoUrl = extractVideoUrl(data);
  const status = normalizeVideoTaskStatus(extractVideoTaskStatus(data));
  if (status === 'failed' || status === 'cancelled') {
    throw new ProviderError('VIDEO_SUBMIT_FAILED', '供应商未能完成视频生成');
  }
  if (videoUrl && status !== 'queued' && status !== 'processing') {
    return {
      mode: 'sync',
      videoUrl: resolveVideoResultUrl(videoUrl, response.url || adapter.buildEndpoint(baseUrl, endpoint)),
      raw: data,
    };
  }

  const taskId = extractVideoTaskId(data);
  if (taskId) {
    sendProgress?.(`视频生成任务已提交: taskId=${taskId}; endpoint=${endpoint}`);
    return { mode: 'poll', taskId, endpoint, raw: data };
  }

  throw new ProviderError('VIDEO_RESULT_INVALID', '供应商响应缺少任务 ID 和可用的视频地址');
}

async function fetchVideoTask({
  baseUrl,
  apiKey,
  providerConfig,
  taskId,
  endpoint: taskEndpoint,
  signal,
}: PollVideoTaskRequest): Promise<{ data: unknown; requestUrl: string }> {
  const endpoint = resolveVideoTasksEndpoint(baseUrl, providerConfig, taskEndpoint || providerConfig?.videoEndpoint);
  const adapter = getProviderAdapter();
  const pollEndpoint = `${endpoint}/${encodeURIComponent(taskId)}`;
  const response = await adapter.rawRequest({
    apiKey,
    providerConfig,
    baseUrl,
    endpoint: pollEndpoint,
    signal,
    errorCode: 'VIDEO_STATUS_FAILED',
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new ProviderError('VIDEO_STATUS_FAILED', formatVideoProviderStatus(response.status, 'poll'));
  }

  return {
    data: await response.json().catch(() => ({})),
    requestUrl: response.url || adapter.buildEndpoint(baseUrl, pollEndpoint),
  };
}

async function refreshVideoResultUrl(request: PollVideoTaskRequest) {
  const { data, requestUrl } = await fetchVideoTask(request);
  const url = extractVideoUrl(data);
  if (!url || normalizeVideoTaskStatus(extractVideoTaskStatus(data), true) !== 'completed') {
    throw new ProviderError('VIDEO_RESULT_UNAVAILABLE', '供应商暂未返回可取回的视频。');
  }
  return resolveVideoResultUrl(url, requestUrl);
}

export async function recoverVideoResult(request: PollVideoTaskRequest) {
  const url = await refreshVideoResultUrl(request);
  if (url.startsWith('data:')) {
    const output = saveGeneratedVideoDataUrl(url, request.scope);
    if (!output) throw new ProviderError('VIDEO_RESULT_INVALID', '视频文件无法保存。');
    return output;
  }
  const payload = await downloadRemoteVideo(url, request.signal);
  return writeGeneratedVideoFile(payload.buffer, payload.mimeType, request.scope);
}

export async function pollVideoTask(request: PollVideoTaskRequest): Promise<unknown> {
  return (await fetchVideoTask(request)).data;
}

/** 用户手动停止后，尽力通知供应商取消仍在排队的任务；失败不影响本地停止。 */
async function cancelVideoTask(request: PollVideoTaskRequest): Promise<void> {
  const endpoint = resolveVideoTasksEndpoint(request.baseUrl, request.providerConfig, request.endpoint);
  if (!isArkVideoTasksEndpoint(endpoint)) return;
  const adapter = getProviderAdapter();
  const response = await adapter.rawRequest({
    apiKey: request.apiKey,
    providerConfig: request.providerConfig,
    baseUrl: request.baseUrl,
    endpoint: `${endpoint}/${encodeURIComponent(request.taskId)}`,
    method: 'DELETE',
    signal: AbortSignal.timeout(5_000),
    errorCode: 'VIDEO_CANCEL_FAILED',
  });
  await response.body?.cancel();
}

export async function waitForVideoTask({
  baseUrl,
  apiKey,
  providerConfig,
  taskId,
  endpoint,
  signal,
  sendProgress,
}: WaitForVideoTaskRequest): Promise<string> {
  const maxAttempts = 240;
  const intervalMs = 5000;
  const timeoutMinutes = Math.round((maxAttempts * intervalMs) / 60_000);
  return waitForAsyncTask({
    poll: () => fetchVideoTask({ baseUrl, apiKey, providerConfig, taskId, endpoint, signal }),
    inspect: ({ data, requestUrl }) => {
      const videoUrl = extractVideoUrl(data);
      const rawStatus = extractVideoTaskStatus(data);
      const dataRecord = asRecord(data);
      const status = normalizeVideoTaskStatus(
        rawStatus,
        Boolean(videoUrl),
        Boolean(dataRecord.error || getNestedRecord(data, 'data').error),
      );

      if (status === 'completed') {
        return videoUrl
          ? ({ state: 'completed', result: resolveVideoResultUrl(videoUrl, requestUrl) } as const)
          : ({ state: 'failed', error: '视频生成完成，但供应商未返回可用的视频地址' } as const);
      }

      if (status === 'failed' || status === 'cancelled') {
        const normalizedError = extractVideoTaskError(data) || '视频生成失败';
        return { state: 'failed', error: `视频生成失败: ${normalizedError}` } as const;
      }

      const progress = dataRecord.progress || getNestedRecord(data, 'data').progress;
      return {
        state: 'pending',
        ...(typeof progress === 'number' ? { progress } : {}),
      } as const;
    },
    signal,
    intervalMs,
    maxAttempts,
    abortMessage: '工作流已手动停止',
    timeoutMessage: `视频生成超时(超过 ${timeoutMinutes} 分钟)`,
    onAttempt: (attempt) =>
      sendProgress?.(`正在等待视频生成... (${Math.round((attempt * intervalMs) / 1000)}s)`),
    onProgress: (progress) =>
      sendProgress?.(`视频生成进度: ${Math.min(100, Math.round(progress <= 1 ? progress * 100 : progress))}%`),
    shouldRetryError: (error) => !(error instanceof ProviderError && error.code === 'VIDEO_RESULT_INVALID'),
  });
}

export async function executeVideoGeneration(
  request: VideoGenerationRequest,
  runtimeConfig: RuntimeConfig,
  sendProgress?: ProgressHandler,
): Promise<{ video: string }> {
  const { apiKey, baseUrl, providerConfig, projectModels, abortSignal } = runtimeConfig;
  const shouldPersistGeneratedOutputs = runtimeConfig.persistGeneratedOutputs !== false;
  const prompt = normalizeTextInput(request.prompt);
  if (!prompt) {
    throw new Error('Missing video prompt');
  }

  sendProgress?.('正在处理输入素材...');
  const payload = await buildVideoGenerationPayload(prompt, request, runtimeConfig.scope, sendProgress);

  const task = await submitVideoGeneration({
    apiKey,
    baseUrl,
    providerConfig,
    projectModels,
    model: request.model,
    prompt,
    duration: request.duration || 5,
    aspect_ratio: request.aspect_ratio || 'auto',
    resolution: request.resolution,
    watermark: request.watermark,
    generate_audio: request.generate_audio,
    image_url: payload.images[0] || null,
    image_urls: payload.images,
    video_url: payload.videos[0] || null,
    video_urls: payload.videos,
    input_audio: payload.audios[0] || null,
    input_audios: payload.audios,
    first_frame: payload.firstFrame || null,
    last_frame: payload.lastFrame || null,
    messages:
      payload.parts.length > 0
        ? [
            {
              role: 'user',
              content:
                payload.parts.length === 1 && payload.parts[0].type === 'text' ? payload.parts[0].text : payload.parts,
            },
          ]
        : [],
    signal: abortSignal,
    sendProgress,
  });

  const pollRequest = task.mode === 'poll'
    ? { baseUrl, apiKey, providerConfig, taskId: task.taskId, endpoint: task.endpoint, signal: abortSignal }
    : null;
  let videoUrl: string;
  try {
    videoUrl =
      task.mode === 'sync'
        ? task.videoUrl
        : await waitForVideoTask({ baseUrl, apiKey, providerConfig, taskId: task.taskId, endpoint: task.endpoint, signal: abortSignal, sendProgress });
  } catch (error) {
    if (task.mode === 'poll' && abortSignal?.aborted) {
      await cancelVideoTask({ baseUrl, apiKey, providerConfig, taskId: task.taskId, endpoint: task.endpoint }).catch(
        () => undefined,
      );
    }
    throw error;
  }
  const download = async (url: string): Promise<VideoPayload> =>
    url.startsWith('data:') ? { dataUrl: url } : downloadRemoteVideo(url, abortSignal);

  sendProgress?.(shouldPersistGeneratedOutputs ? '正在下载并保存视频...' : '正在下载视频...');
  let videoPayload: VideoPayload;
  try {
    videoPayload = await download(videoUrl);
  } catch (error) {
    abortSignal?.throwIfAborted();
    if (!(error instanceof ProviderError) || error.code !== 'VIDEO_DOWNLOAD_FAILED') throw error;
    const status = Number(asRecord(error.details).upstreamStatus);
    const expired = [401, 403, 404, 410].includes(status);
    // 网络类失败已由 downloadRemoteVideo 内部重试过；这里只处理 HTTP 状态类重试，
    // 免得多层重试把一次失败放大成四次请求。
    const transientStatus = status === 408 || status === 429 || status >= 500;
    if (!(transientStatus || (expired && pollRequest))) throw error;
    sendProgress?.('视频已生成，正在重试取回结果...');
    let retryUrl = videoUrl;
    try {
      if (pollRequest && expired) retryUrl = await refreshVideoResultUrl(pollRequest);
      videoPayload = await download(retryUrl);
    } catch (retryError) {
      abortSignal?.throwIfAborted();
      if (pollRequest) {
        const { taskId, endpoint } = pollRequest;
        runtimeConfig.onDownloadFailed?.({ taskId, endpoint, baseUrl });
      }
      throw retryError;
    }
  }
  return {
    video: shouldPersistGeneratedOutputs
      ? saveVideoPayload(videoPayload, runtimeConfig.scope)
      : videoPayloadToDataUrl(videoPayload),
  };
}
