import type { ProviderRequestResult } from '../../providers/base-adapter.ts';
import { cleanText, type LooseRecord, logOutgoingRequest, type ProgressCallback, requestImageApi } from './shared.ts';

type ChatImageContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

const URL_RESPONSE_FORMAT = 'url';
const CHAT_URL_RESPONSE_FORMAT = { type: 'url' };

function buildChatImagePromptText(prompt: unknown, payload: LooseRecord): string {
  const lines: string[] = [];

  if (cleanText(prompt)) {
    lines.push('请以以下提示词帮我生成图片：');
    lines.push(cleanText(prompt));
  }

  if (payload.size) {
    lines.push(`尺寸：${payload.size}`);
  } else if (payload.aspect_ratio) {
    lines.push(`宽高比：${payload.aspect_ratio}`);
  }

  if (payload.quality) {
    lines.push(`质量：${payload.quality}`);
  }

  if (payload.resolution) {
    lines.push(`输出档位：${payload.resolution}`);
  }

  if (payload.output_format) {
    lines.push(`输出格式：${payload.output_format}`);
  }

  return lines.join('\n');
}

function buildChatImageContent(
  prompt: unknown,
  images: unknown,
  payload: LooseRecord = {},
): string | ChatImageContentPart[] {
  const parts: ChatImageContentPart[] = [];
  const promptText = buildChatImagePromptText(prompt, payload);
  if (promptText) parts.push({ type: 'text', text: promptText });
  let imageNumber = 0;
  const imageList = Array.isArray(images) ? images : [];
  for (const image of imageList) {
    if (!image) continue;
    if (payload.numberImages) parts.push({ type: 'text', text: `第${++imageNumber}张参考图` });
    parts.push({ type: 'image_url', image_url: { url: String(image) } });
  }
  return parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts;
}

export async function callImageGenerationApiWithAdapter(
  request: ProviderRequestResult,
  payload: LooseRecord,
  timeoutMs: number,
  sendProgress: ProgressCallback,
  externalSignal: AbortSignal | undefined,
) {
  sendProgress?.(`正在调用图像生成接口: ${request.url}`);
  logOutgoingRequest(sendProgress, {
    type: 'json',
    url: request.url,
    method: 'POST',
    body: payload,
  });

  return requestImageApi(
    request.url,
    request.options,
    timeoutMs,
    externalSignal,
    sendProgress,
    '图像生成',
    typeof payload.model === 'string' ? payload.model : undefined,
  );
}

export async function callImageGenerationViaChatApiWithAdapter(
  request: ProviderRequestResult,
  payload: LooseRecord,
  timeoutMs: number,
  sendProgress: ProgressCallback,
  externalSignal: AbortSignal | undefined,
) {
  sendProgress?.(`正在通过对话接口生成图片: ${request.url}`);
  logOutgoingRequest(sendProgress, {
    type: 'json',
    url: request.url,
    method: 'POST',
    body: typeof request.options.body === 'string' ? JSON.parse(request.options.body) : request.options.body,
  });

  return requestImageApi(
    request.url,
    request.options,
    timeoutMs,
    externalSignal,
    sendProgress,
    '对话生图',
    typeof payload.model === 'string' ? payload.model : undefined,
  );
}

export function buildGenericImageRequestBody(
  payload: LooseRecord,
  usesArkImageGenerationPayload: boolean,
  includeResponseFormat = true,
  includeOutputFormat = true,
  options: LooseRecord = {},
) {
  const includeBackground = options.includeBackground !== false;
  const background = cleanText(payload.background).toLowerCase();
  return {
    model: options.model || payload.model,
    prompt: payload.prompt,
    ...(includeResponseFormat ? { response_format: URL_RESPONSE_FORMAT } : {}),
    ...(payload.size ? { size: payload.size } : {}),
    ...(payload.aspect_ratio ? { aspect_ratio: payload.aspect_ratio } : {}),
    ...(payload.quality ? { quality: payload.quality } : {}),
    ...(options.includeResolution && payload.resolution ? { resolution: payload.resolution } : {}),
    ...(includeOutputFormat && payload.output_format ? { output_format: payload.output_format } : {}),
    ...(includeBackground && background && background !== 'auto' ? { background } : {}),
    ...(usesArkImageGenerationPayload && Array.isArray(payload.image) && payload.image.length > 0
      ? { image: payload.image }
      : {}),
    n: 1,
  };
}

export function buildChatImageRequestBody(
  payload: LooseRecord,
  includeResponseFormat = true,
  includeOutputFormat = true,
  options: LooseRecord = {},
) {
  return {
    model: options.model || payload.model,
    stream: false,
    ...(includeResponseFormat ? { response_format: CHAT_URL_RESPONSE_FORMAT } : {}),
    ...(payload.size ? { size: payload.size } : {}),
    ...(payload.aspect_ratio ? { aspect_ratio: payload.aspect_ratio } : {}),
    ...(payload.quality ? { quality: payload.quality } : {}),
    ...(options.includeResolution && payload.resolution ? { resolution: payload.resolution } : {}),
    ...(includeOutputFormat && payload.output_format ? { output_format: payload.output_format } : {}),
    n: 1,
    messages: [
      {
        role: 'user',
        content: buildChatImageContent(payload.prompt, payload.image, payload),
      },
    ],
  };
}
