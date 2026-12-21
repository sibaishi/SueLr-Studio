import sharp from 'sharp';
import type { WorkflowProgressHandler } from '../../../../../src/shared/workflow/execution-progress.ts';
import { describeFetchError } from '../../http/fetch-error.ts';
import { fetchImageRequest } from '../../http/image-request-timing.ts';
import { createImageTimeout } from '../../http/image-timeout.ts';

export type LooseRecord = Record<string, unknown>;
export type ProgressCallback = WorkflowProgressHandler | undefined;

export function asRecord(value: unknown): LooseRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as LooseRecord) : {};
}

function getErrorName(value: unknown): unknown {
  return value instanceof Error ? value.name : asRecord(value).name;
}

export const REMOTE_IMAGE_DOWNLOAD_TIMEOUT_MS = 30_000;
export const REMOTE_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const DATA_URL_PREFIX = /^data:([\w.+-]+\/[\w.+-]+)?(?:;charset=[^;,]+)?;base64,/i;
const DATA_URL_LOG_PREVIEW_LENGTH = 48;
const IMAGE_REQUEST_RETRY_DELAYS_MS = [1_000, 2_000];
type ImageResponseReadResult = {
  bytesRead: number;
  error?: unknown;
  text: string;
};

export function cleanText(value: unknown): string {
  return String(value || '').trim();
}

function stringifyForLog(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function summarizeInlineDataUrl(value: string): unknown {
  const match = value.match(DATA_URL_PREFIX);
  if (!match) return value;

  return {
    kind: 'inline-data-url',
    mimeType: match[1] || 'application/octet-stream',
    encoding: 'base64',
    length: value.length,
    preview: `${value.slice(0, DATA_URL_LOG_PREVIEW_LENGTH)}...`,
  };
}

function sanitizeRequestDetailsForLog(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.startsWith('data:') ? summarizeInlineDataUrl(value) : value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeRequestDetailsForLog(item));
  }

  if (!value || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, nestedValue]) => {
      if (
        (key === 'inlineData' || key === 'inline_data') &&
        nestedValue &&
        typeof nestedValue === 'object' &&
        !Array.isArray(nestedValue) &&
        'data' in nestedValue &&
        typeof (nestedValue as LooseRecord).data === 'string'
      ) {
        const { data, ...metadata } = nestedValue as LooseRecord & { data: string };
        return [key, { ...metadata, data: { encoding: 'base64', length: data.length } }];
      }
      return [key, sanitizeRequestDetailsForLog(nestedValue)];
    }),
  );
}

export function summarizeFormData(form: FormData): LooseRecord[] {
  const summary: LooseRecord[] = [];
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') {
      summary.push({ key, value });
      continue;
    }

    summary.push({
      key,
      filename: value?.name || 'blob',
      type: value?.type || 'application/octet-stream',
      size: typeof value?.size === 'number' ? value.size : null,
    });
  }
  return summary;
}

export function logOutgoingRequest(sendProgress: ProgressCallback, details: LooseRecord): void {
  sendProgress?.(`[ImageRequest] ${stringifyForLog(sanitizeRequestDetailsForLog(details))}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getFetchErrorCode(error: unknown): string {
  const record = asRecord(error);
  const cause = asRecord(record.cause);
  if (typeof cause.code === 'string' && cause.code) return cause.code;
  if (typeof record.code === 'string' && record.code) return record.code;
  return '';
}

function isRetryableImageRequestError(error: unknown): boolean {
  const code = getFetchErrorCode(error);
  // A socket reset or generic timeout can happen after the upstream accepted the POST.
  return code === 'UND_ERR_CONNECT_TIMEOUT';
}

type ImageTimeout = ReturnType<typeof createImageTimeout>;

async function readImageResponseText(response: Response, timeout?: ImageTimeout): Promise<ImageResponseReadResult> {
  const body = response.body;
  if (!body) {
    const text = await response.text();
    return { text, bytesRead: Buffer.byteLength(text) };
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let bytesRead = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        chunks.push(decoder.decode());
        return { text: chunks.join(''), bytesRead };
      }
      if (value?.byteLength) {
        timeout?.onChunk();
        bytesRead += value.byteLength;
        chunks.push(decoder.decode(value, { stream: true }));
      }
    }
  } catch (error) {
    chunks.push(decoder.decode());
    return { text: chunks.join(''), bytesRead, error: timeout?.signal.reason ?? error };
  } finally {
    reader.releaseLock();
  }
}

function unescapeJsonString(value: string): string {
  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return value.replace(/\\\//g, '/').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
}

// A readable header is insufficient: a truncated PNG can still report correct dimensions.
async function recoverCompleteImage(value: string): Promise<string | undefined> {
  const base64 = unescapeJsonString(value).replace(/\s+/g, '');
  if (!base64 || base64.length % 4 === 1) return;
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length < 12) return;
  try {
    const image = sharp(buffer, { failOn: 'warning' });
    const { format } = await image.metadata();
    if (format === 'png') {
      if (buffer.toString('hex', buffer.length - 12) !== '0000000049454e44ae426082') return;
    } else if (format === 'jpeg') {
      if (buffer.readUInt16BE(buffer.length - 2) !== 0xffd9) return;
    } else if (format === 'webp') {
      if (buffer.readUInt32LE(4) + 8 !== buffer.length) return;
    } else {
      return;
    }
    await image.stats();
    return `data:image/${format};base64,${base64}`;
  } catch {
    return;
  }
}

async function recoverImagesFromPartialText(text: string): Promise<string[]> {
  const images = new Set<string>();
  for (const match of text.matchAll(
    /"(?:url|image_url|imageUrl|output_url|outputUrl)"\s*:\s*"(https?:\/\/(?:\\.|[^"\\])+)"/g,
  )) {
    images.add(unescapeJsonString(match[1]));
  }
  // A socket can close after the last image byte but before the closing quote or JSON suffix.
  for (const pattern of [
    /"(?:b64_json|base64|image_base64|imageBase64)"\s*:\s*"([A-Za-z0-9+/=\\\s]+)(?:"|$)/g,
    /"(?:inlineData|inline_data)"\s*:\s*\{[^{}]{0,8000}?"data"\s*:\s*"([A-Za-z0-9+/=\\\s]+)(?:"|$)/g,
    /data:image\/[\w.+-]+(?:;charset=[^;,]+)?;base64,([A-Za-z0-9+/=\\\s]+)/g,
  ]) {
    for (const match of text.matchAll(pattern)) {
      const image = await recoverCompleteImage(match[1]);
      if (image) images.add(image);
    }
  }
  return [...images];
}

function hasPotentialIncompleteBase64(text: string): boolean {
  return /"(?:data|b64_json|base64|image_base64|imageBase64)"\s*:\s*"[A-Za-z0-9+/=\s]*$/i.test(text);
}

function buildRecoveredImageResponse(images: string[]): LooseRecord {
  return {
    recoveredFromPartialResponse: true,
    outputs: images,
  };
}

export async function requestImageApi(
  url: string,
  options: RequestInit,
  timeoutMs: number,
  externalSignal: AbortSignal | undefined,
  sendProgress: ProgressCallback,
  context: string,
  model?: string,
): Promise<unknown> {
  const timeout = createImageTimeout(timeoutMs, externalSignal);
  const label = model ? `${context}（${model}）` : context;
  try {
    const response = await fetchImageHeaders(url, options, timeoutMs, timeout.signal, sendProgress, label);
    timeout.startReceiving();
    if (!response.ok) {
      const { text, error } = await readImageResponseText(response, timeout);
      if (error) throw new Error(`${context} HTTP ${response.status} 错误响应读取失败：${describeFetchError(error)}`);
      throw new Error(`${context} API 调用失败 (${response.status}): ${parseApiError(text)}`);
    }
    return await parseImageApiResponse(response, context, sendProgress, timeout);
  } finally {
    timeout.dispose();
  }
}

async function fetchImageHeaders(
  url: string,
  options: RequestInit,
  timeoutMs: number,
  signal: AbortSignal,
  sendProgress: ProgressCallback,
  context: string,
): Promise<Response> {
  const startedAt = Date.now();
  let lastError: unknown;
  const attempts = IMAGE_REQUEST_RETRY_DELAYS_MS.length + 1;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fetchImageRequest(url, { ...options, signal }, sendProgress);
    } catch (error) {
      lastError = error;
      const shouldRetry =
        !signal.aborted && isRetryableImageRequestError(error) && attempt < IMAGE_REQUEST_RETRY_DELAYS_MS.length;
      if (!shouldRetry) {
        if (signal.aborted && getErrorName(signal.reason) !== 'TimeoutError') throw signal.reason;
        const code = getFetchErrorCode(error);
        const uncertain =
          signal.aborted ||
          (error instanceof Error && error.name === 'TimeoutError') ||
          [
            'UND_ERR_SOCKET',
            'UND_ERR_INFO',
            'UND_ERR_HEADERS_TIMEOUT',
            'ECONNRESET',
            'ETIMEDOUT',
            'EPIPE',
            'ERR_HTTP2_STREAM_ERROR',
            'ERR_HTTP2_SESSION_ERROR',
          ].includes(code);
        const message = uncertain
          ? '未收到 HTTP 响应，上游可能已完成并扣费。未自动重新生成，请先核对上游记录。'
          : '请求失败。';
        throw new Error(
          `${context}${message}已等待 ${((Date.now() - startedAt) / 1000).toFixed(1)} 秒，超时设置 ${timeoutMs / 1000} 秒。底层错误：${describeFetchError(error)}`,
          { cause: error },
        );
      }

      const retryDelayMs = IMAGE_REQUEST_RETRY_DELAYS_MS[attempt];
      sendProgress?.(
        `图像请求连接异常，${retryDelayMs}ms 后重试第 ${attempt + 2}/${attempts} 次: ${describeFetchError(error)}`,
      );
      await sleep(retryDelayMs);
    }
  }

  throw lastError;
}

function parseApiError(errorText: string): string {
  try {
    const payload = asRecord(JSON.parse(errorText));
    const errorRecord = asRecord(payload.error);
    return String(errorRecord.message || payload.message || '上游服务返回错误')
      .replace(/\s+/g, ' ')
      .slice(0, 120);
  } catch {
    return String(errorText || '上游服务返回错误')
      .replace(/\s+/g, ' ')
      .slice(0, 120);
  }
}

export function extractImagesFromResponse(data: unknown): string[] {
  const images: string[] = [];
  const dataRecord = asRecord(data);
  const payload = dataRecord.data && !Array.isArray(dataRecord.data) ? asRecord(dataRecord.data) : dataRecord;
  const pushImage = (value: unknown, mimeType = 'image/png', allowBareBase64 = false) => {
    const source = cleanText(value);
    if (!source) return;
    if (/^data:image\//i.test(source) || /^https?:\/\//i.test(source)) {
      images.push(source);
      return;
    }
    if (allowBareBase64 && /^[A-Za-z0-9+/=\s]+$/.test(source)) {
      images.push(`data:${mimeType || 'image/png'};base64,${source.replace(/\s+/g, '')}`);
    }
  };
  const collectNestedImages = (value: unknown, key = ''): void => {
    if (value === undefined || value === null) return;
    const normalizedKey = cleanText(key).toLowerCase();
    const isImageKey =
      /^(url|image|images|image_url|imageurl|output|outputs|output_url|outputurl|artifact|artifacts)$/.test(
        normalizedKey,
      );
    const isBase64Key = /^(b64_json|base64|image_base64|imagebase64)$/.test(normalizedKey);

    if (typeof value === 'string') {
      if (/^data:image\//i.test(value) || isImageKey) pushImage(value);
      if (isBase64Key) pushImage(value, 'image/png', true);
      return;
    }

    if (Array.isArray(value)) {
      value.forEach((item) => {
        collectNestedImages(item, key);
      });
      return;
    }

    if (typeof value !== 'object') return;

    const record = value as LooseRecord;
    const inlineData = asRecord(record.inlineData || record.inline_data);
    const inlineMime = cleanText(inlineData.mimeType || inlineData.mime_type);
    const inlineBase64 = cleanText(inlineData.data);
    if (inlineMime.toLowerCase().startsWith('image/') && inlineBase64) {
      pushImage(inlineBase64, inlineMime.toLowerCase(), true);
    }

    for (const [nestedKey, nestedValue] of Object.entries(record)) {
      // When url is present in the same object, b64_json is a mirror — skip it
      if (nestedKey === 'b64_json' && typeof record.url === 'string' && record.url) {
        continue;
      }
      collectNestedImages(nestedValue, nestedKey);
    }
  };

  if (Array.isArray(dataRecord.data)) {
    for (const item of dataRecord.data) {
      const itemRecord = asRecord(item);
      // Prefer url over b64_json to avoid counting the same image twice
      if (itemRecord.url) {
        pushImage(itemRecord.url);
      } else if (itemRecord.b64_json) {
        pushImage(itemRecord.b64_json, 'image/png', true);
      }
    }
  }

  if (Array.isArray(payload.outputs)) {
    for (const output of payload.outputs) {
      if (typeof output === 'string') {
        pushImage(output);
      } else {
        const outputRecord = asRecord(output);
        if (outputRecord.url) {
          pushImage(outputRecord.url);
        } else if (outputRecord.b64_json) {
          pushImage(outputRecord.b64_json, 'image/png', true);
        }
      }
    }
  }

  const candidates = Array.isArray(dataRecord.candidates)
    ? dataRecord.candidates
    : Array.isArray(payload.candidates)
      ? payload.candidates
      : [];
  if (candidates.length > 0) {
    for (const candidate of candidates) {
      const contentRecord = asRecord(asRecord(candidate).content);
      const parts = Array.isArray(contentRecord.parts) ? contentRecord.parts : [];
      for (const part of parts) {
        const partRecord = asRecord(part);
        const inlineData = asRecord(partRecord.inlineData);
        const mimeType = cleanText(inlineData.mimeType || inlineData.mime_type);
        const base64 = cleanText(inlineData.data);
        if (mimeType.toLowerCase().startsWith('image/') && base64) {
          pushImage(base64, mimeType.toLowerCase(), true);
        }
        const snakeInlineData = asRecord(partRecord.inline_data);
        const snakeMimeType = cleanText(snakeInlineData.mime_type || snakeInlineData.mimeType);
        const snakeBase64 = cleanText(snakeInlineData.data);
        if (snakeMimeType.toLowerCase().startsWith('image/') && snakeBase64) {
          pushImage(snakeBase64, snakeMimeType.toLowerCase(), true);
        }
      }
    }
  }

  const firstChoice = Array.isArray(dataRecord.choices) ? asRecord(dataRecord.choices[0]) : {};
  const content = asRecord(firstChoice.message).content;
  if (typeof content === 'string') {
    const markdownImageRegex = /!\[.*?\]\((data:image\/[^)]+|https?:\/\/[^)]+)\)/g;
    let match = markdownImageRegex.exec(content);
    while (match !== null) {
      pushImage(match[1]);
      match = markdownImageRegex.exec(content);
    }

    const base64Regex = /(data:image\/[^;]+;base64,[A-Za-z0-9+/=]+)/g;
    match = base64Regex.exec(content);
    while (match !== null) {
      if (!images.includes(match[1])) {
        pushImage(match[1]);
      }
      match = base64Regex.exec(content);
    }
  } else if (Array.isArray(content)) {
    for (const part of content) {
      const partRecord = asRecord(part);
      const imageUrl = asRecord(partRecord.image_url);
      if (partRecord.type === 'image_url' && imageUrl.url) {
        pushImage(imageUrl.url);
      }
    }
  }

  collectNestedImages(data);

  return [...new Set(images)];
}

export async function parseImageApiResponse(
  response: Response,
  context: string,
  sendProgress: ProgressCallback,
  timeout?: ImageTimeout,
): Promise<unknown> {
  const contentType = response.headers.get('content-type') || 'unknown';
  const contentLength = response.headers.get('content-length') || 'unknown';
  const readStart = Date.now();
  let responseText = '';

  const limits = timeout ? `，接收空闲上限 ${timeout.idleMs / 1000} 秒，总时限 ${timeout.totalMs / 1000} 秒` : '';
  sendProgress?.(
    `${context}响应头已收到: status=${response.status}; contentType=${contentType}; contentLength=${contentLength}${limits}`,
  );

  let readResult: ImageResponseReadResult;
  try {
    readResult = await readImageResponseText(response, timeout);
    responseText = readResult.text;
  } catch (error) {
    sendProgress?.(`${context}响应体读取失败: elapsedMs=${Date.now() - readStart}; ${describeFetchError(error)}`);
    throw new Error(`${context}响应读取失败: contentType=${contentType}; ${describeFetchError(error)}`);
  }

  if (readResult.error) {
    if (timeout?.signal.aborted && getErrorName(timeout.signal.reason) !== 'TimeoutError') throw timeout.signal.reason;
    const recoveredImages = await recoverImagesFromPartialText(responseText);
    sendProgress?.(
      `${context}响应体读取失败: elapsedMs=${Date.now() - readStart}; bytesRead=${readResult.bytesRead}; recoveredImages=${recoveredImages.length}; ${describeFetchError(readResult.error)}`,
    );
    if (recoveredImages.length > 0) {
      sendProgress?.(`${context}已从中断响应中恢复 ${recoveredImages.length} 个完整图片结果`);
      return buildRecoveredImageResponse(recoveredImages);
    }
    const incompleteHint = hasPotentialIncompleteBase64(responseText) ? '; incomplete base64 image data' : '';
    throw new Error(
      `${context}响应读取失败: contentType=${contentType}; bytesRead=${readResult.bytesRead}${incompleteHint}; ${describeFetchError(readResult.error)}`,
    );
  }

  sendProgress?.(
    `${context}响应体读取完成: bytes=${readResult.bytesRead}; chars=${responseText.length}; elapsedMs=${Date.now() - readStart}`,
  );

  if (!responseText.trim()) {
    throw new Error(`${context}响应为空: contentType=${contentType}`);
  }

  try {
    const parsed = JSON.parse(responseText);
    const extractedImages = extractImagesFromResponse(parsed);
    const remoteUrls = extractedImages.filter((image) => /^https?:\/\//i.test(String(image)));
    if (remoteUrls.length > 0) {
      remoteUrls.forEach((url, index) => {
        sendProgress?.(`${context}返回图片URL[${index + 1}]: ${url}`);
      });
    } else if (extractedImages.some((image) => String(image).startsWith('data:'))) {
      sendProgress?.(`${context}返回了内联图片数据(data URL)，未展开完整内容到日志`);
    }
    return parsed;
  } catch {
    // HTTP/2 can also end the stream cleanly with an incomplete JSON envelope.
    if (/^\s*[[{]/.test(responseText) && /"(?:data|candidates|outputs)"\s*:\s*\[/.test(responseText)) {
      const images = await recoverImagesFromPartialText(responseText);
      if (images.length) {
        sendProgress?.(`${context}已从不完整 JSON 中恢复 ${images.length} 个完整图片结果`);
        return buildRecoveredImageResponse(images);
      }
    }
    throw new Error(`${context}响应解析失败: contentType=${contentType}; bytesRead=${readResult.bytesRead}`);
  }
}
