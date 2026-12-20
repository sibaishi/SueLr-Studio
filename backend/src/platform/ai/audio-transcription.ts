import fs from 'node:fs';
import path from 'node:path';
import { ProviderError, ValidationError } from '../../app/errors/index.ts';
import { proxyAwareFetch } from '../http/proxy-aware-fetch.ts';
import { getLocalApiPath, getMimeType, localUrlToFilePath } from '../media/media-resolver.ts';
import { getProviderAdapter } from '../providers/index.ts';
import { toProviderError } from '../providers/provider-http.ts';
import type { RequestScope } from '../runtime/request-scope.ts';
import { ensureResourceOwnership } from '../runtime/resource-ownership.ts';
import { getScopedStoragePaths, safeResolveWithin } from '../storage/index.ts';
import { type RuntimeApiConfig, resolveRuntimeApiConfig } from './runtime-config.ts';

const MAX_TRANSCRIBE_MEDIA_BYTES = 25 * 1024 * 1024;
const DATA_MEDIA_URL_RE = /^data:((?:audio|video)\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/i;

const EXT_BY_MIME: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'audio/aac': '.aac',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'video/avi': '.avi',
};

export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
}

export interface TranscribeMediaResult {
  text: string;
  segments?: TranscriptionSegment[];
  language?: string;
  model: string;
}

export interface TranscribeMediaRequest {
  mediaUrl: string;
  model?: string;
  language?: string;
  prompt?: string;
  config?: Record<string, unknown>;
  scope?: RequestScope;
  signal?: AbortSignal;
  fetchImpl?: typeof proxyAwareFetch;
}

interface ResolvedMediaPayload {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function resolveLocalMediaPayload(mediaUrl: string, scope?: RequestScope): ResolvedMediaPayload {
  const apiPath = getLocalApiPath(mediaUrl);
  if (!apiPath || (!apiPath.startsWith('/api/files/') && !apiPath.startsWith('/api/outputs/'))) {
    throw new ValidationError(
      'INVALID_MEDIA_URL',
      '仅支持本地已上传或生成的音视频文件（/api/files/、/api/outputs/）或音视频 Data URL',
    );
  }

  const storagePaths = getScopedStoragePaths(scope);
  const isUpload = apiPath.startsWith('/api/files/');
  const baseDir = isUpload ? storagePaths.uploadsDir : storagePaths.generatedDir;
  const relativeSegments = apiPath
    .slice(isUpload ? '/api/files/'.length : '/api/outputs/'.length)
    .split('/')
    .map(decodePathSegment)
    .join(path.sep);

  const guardedPath = safeResolveWithin(baseDir, relativeSegments);
  const resolvedPath = guardedPath ? localUrlToFilePath(mediaUrl, { scope }) : null;
  if (!guardedPath || !resolvedPath || path.resolve(guardedPath) !== path.resolve(resolvedPath)) {
    throw new ValidationError('INVALID_MEDIA_PATH', '非法的本地媒体路径或文件不存在');
  }

  const owned = ensureResourceOwnership({ filePath: resolvedPath, apiPath }, scope);
  const stat = fs.statSync(owned.filePath);
  if (!stat.isFile()) {
    throw new ValidationError('INVALID_MEDIA_PATH', '目标路径不是有效的媒体文件');
  }
  if (stat.size <= 0) {
    throw new ValidationError('EMPTY_MEDIA_FILE', '音视频文件内容为空');
  }
  if (stat.size > MAX_TRANSCRIBE_MEDIA_BYTES) {
    throw new ValidationError('MEDIA_TOO_LARGE', '音视频文件大小超过 25MB 转写限制');
  }

  const buffer = fs.readFileSync(owned.filePath);
  const detectedMime = getMimeType(owned.filePath);
  const mimeType =
    detectedMime !== 'application/octet-stream'
      ? detectedMime
      : path.extname(owned.filePath).toLowerCase() === '.mpga'
        ? 'audio/mpeg'
        : 'application/octet-stream';

  return {
    buffer,
    mimeType,
    fileName: path.basename(owned.filePath) || 'audio.mp3',
  };
}

function resolveDataUrlMediaPayload(mediaUrl: string): ResolvedMediaPayload {
  const match = mediaUrl.match(DATA_MEDIA_URL_RE);
  if (!match) {
    throw new ValidationError('INVALID_MEDIA_URL', '仅支持 audio/* 或 video/* 的 Base64 Data URL');
  }

  const mimeType = match[1].toLowerCase();
  const base64Body = match[2].replace(/\s+/g, '');
  const estimatedBytes = Math.floor((base64Body.length * 3) / 4);
  if (estimatedBytes > MAX_TRANSCRIBE_MEDIA_BYTES) {
    throw new ValidationError('MEDIA_TOO_LARGE', '音视频文件大小超过 25MB 转写限制');
  }

  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.length <= 0) {
    throw new ValidationError('EMPTY_MEDIA_FILE', '音视频文件内容为空');
  }
  if (buffer.length > MAX_TRANSCRIBE_MEDIA_BYTES) {
    throw new ValidationError('MEDIA_TOO_LARGE', '音视频文件大小超过 25MB 转写限制');
  }

  const ext = EXT_BY_MIME[mimeType] || (mimeType.startsWith('video/') ? '.mp4' : '.mp3');
  return {
    buffer,
    mimeType,
    fileName: `media${ext}`,
  };
}

function resolveMediaPayload(mediaUrl: string, scope?: RequestScope): ResolvedMediaPayload {
  const trimmed = String(mediaUrl || '').trim();
  if (!trimmed) {
    throw new ValidationError('INVALID_MEDIA_URL', 'mediaUrl 不能为空');
  }

  if (trimmed.startsWith('data:')) {
    return resolveDataUrlMediaPayload(trimmed);
  }

  return resolveLocalMediaPayload(trimmed, scope);
}

function buildTranscriptionFormData(
  media: ResolvedMediaPayload,
  options: {
    model: string;
    language?: string;
    prompt?: string;
    responseFormat: 'verbose_json' | 'json';
  },
): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(media.buffer)], { type: media.mimeType }), media.fileName);
  form.append('model', options.model);
  if (options.language) {
    form.append('language', options.language);
  }
  if (options.prompt) {
    form.append('prompt', options.prompt);
  }
  form.append('response_format', options.responseFormat);
  return form;
}

function parseTranscriptionPayload(payload: unknown, model: string): TranscribeMediaResult {
  const record =
    payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
  const text = String(record.text ?? '').trim();
  const language = typeof record.language === 'string' && record.language.trim() ? record.language.trim() : undefined;

  let segments: TranscriptionSegment[] | undefined;
  if (Array.isArray(record.segments)) {
    const parsedSegments = record.segments
      .map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
        const entry = item as Record<string, unknown>;
        const segText = String(entry.text ?? '').trim();
        if (!segText) return null;
        const start = Number(entry.start);
        const end = Number(entry.end);
        return {
          start: Number.isFinite(start) ? start : 0,
          end: Number.isFinite(end) ? end : 0,
          text: segText,
        };
      })
      .filter((item): item is TranscriptionSegment => item !== null);
    if (parsedSegments.length > 0) {
      segments = parsedSegments;
    }
  }

  return {
    text,
    ...(segments ? { segments } : {}),
    ...(language ? { language } : {}),
    model,
  };
}

export async function transcribeMedia({
  mediaUrl,
  model,
  language,
  prompt,
  config,
  scope,
  signal,
  fetchImpl = proxyAwareFetch,
}: TranscribeMediaRequest): Promise<TranscribeMediaResult> {
  const media = resolveMediaPayload(mediaUrl, scope);
  const runtime = resolveRuntimeApiConfig({}, (config || {}) as RuntimeApiConfig, model || '');

  const effectiveModel =
    String(runtime.model || model || (config?.model as string | undefined) || 'whisper-1').trim() || 'whisper-1';
  const baseUrl = String(runtime.baseUrl || '').trim();
  const apiKey = String(runtime.apiKey || '').trim();

  if (!apiKey) {
    throw new ValidationError('API_KEY_REQUIRED', '未配置 API Key，请在工作室设置的「连接」中填写');
  }
  if (!baseUrl) {
    throw new ValidationError('BASE_URL_REQUIRED', '未配置上游服务 Base URL，请在工作室设置的「连接」中填写');
  }

  const adapter = getProviderAdapter();
  const targetUrl = adapter.buildEndpoint(baseUrl, '/v1/audio/transcriptions');
  const headers = adapter.buildHeaders(apiKey, runtime.providerConfig);
  delete headers['Content-Type'];

  const cleanLanguage = typeof language === 'string' ? language.trim() : '';
  const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';

  const sendAttempt = async (responseFormat: 'verbose_json' | 'json'): Promise<Response> => {
    const formData = buildTranscriptionFormData(media, {
      model: effectiveModel,
      language: cleanLanguage || undefined,
      prompt: cleanPrompt || undefined,
      responseFormat,
    });
    try {
      return await fetchImpl(targetUrl, {
        method: 'POST',
        headers,
        body: formData,
        ...(signal ? { signal } : {}),
      });
    } catch (error: unknown) {
      if (signal?.aborted) throw error;
      throw toProviderError(error, 'AUDIO_TRANSCRIPTION_FAILED', targetUrl);
    }
  };

  let response = await sendAttempt('verbose_json');
  if (!response.ok && (response.status === 400 || response.status === 422)) {
    await response.text().catch(() => '');
    response = await sendAttempt('json');
  }

  if (!response.ok) {
    await response.text().catch(() => '');
    throw new ProviderError('AUDIO_TRANSCRIPTION_FAILED', `音频转写请求失败（上游 HTTP ${response.status}）`);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new ProviderError('AUDIO_TRANSCRIPTION_FAILED', '上游返回的音频转写结果不是有效的 JSON');
  }

  return parseTranscriptionPayload(data, effectiveModel);
}
