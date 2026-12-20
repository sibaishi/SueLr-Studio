import type { BaseProviderAdapter } from '../../providers/base-adapter.ts';
import { cleanText, type LooseRecord, logOutgoingRequest, type ProgressCallback, requestImageApi } from './shared.ts';

type GeminiImagePart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { fileData: { mimeType: string; fileUri: string } };

const GEMINI_IMAGE_SIZE_BY_RESOLUTION = {
  '1k': '1K',
  '2k': '2K',
  '4k': '4K',
  '8k': '8K',
};

function buildGeminiImagePromptText(prompt: unknown): string {
  return cleanText(prompt);
}

function dataUrlToGeminiInlineData(dataUrl: unknown): { mimeType: string; data: string } | null {
  const match = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return {
    mimeType: match[1] || 'application/octet-stream',
    data: match[2],
  };
}

export function buildGeminiImageParts(prompt: unknown, images: unknown, payload: LooseRecord = {}): GeminiImagePart[] {
  const parts: GeminiImagePart[] = [];
  const promptText = buildGeminiImagePromptText(prompt);
  if (promptText) parts.push({ text: promptText });
  let imageNumber = 0;
  const imageList = Array.isArray(images) ? images : [];
  for (const image of imageList) {
    if (!image) continue;
    if (payload.numberImages) parts.push({ text: `第${++imageNumber}张参考图` });
    const inlineData = dataUrlToGeminiInlineData(image);
    const imageText = String(image);
    if (inlineData) {
      parts.push({ inlineData });
    } else if (imageText.startsWith('http://') || imageText.startsWith('https://')) {
      parts.push({ fileData: { mimeType: 'image/png', fileUri: imageText } });
    } else if (payload.numberImages) {
      throw new Error('无法识别参考图，请重新选择图片。');
    }
  }
  const maskSource = cleanText(payload.mask);
  if (maskSource) {
    const maskInlineData = dataUrlToGeminiInlineData(maskSource);
    const maskInstruction =
      '以下图片为编辑蒙版（Mask）：白色/高亮/不透明区域表示需要编辑、重绘、擦除或延展的目标区域，黑色/透明区域表示必须严格保持原样的区域。';
    if (maskInlineData) {
      parts.push({ text: maskInstruction });
      parts.push({ inlineData: maskInlineData });
    } else if (maskSource.startsWith('http://') || maskSource.startsWith('https://')) {
      parts.push({ text: maskInstruction });
      parts.push({ fileData: { mimeType: 'image/png', fileUri: maskSource } });
    }
  }
  return parts;
}

export function buildGeminiImageGenerationConfig(payload: LooseRecord = {}, supportedRatios: Set<string>) {
  const imageConfig: LooseRecord = {};
  const outputFormat = cleanText(payload.output_format || payload.outputFormat).toLowerCase();
  const background = cleanText(payload.background).toLowerCase();
  const rawAspectRatio = payload.ratio && payload.ratio !== 'auto' ? payload.ratio : payload.aspect_ratio;
  const aspectRatio = typeof rawAspectRatio === 'string' ? rawAspectRatio : '';
  const resolution = typeof payload.resolution === 'string' ? payload.resolution : '';
  const imageSize = GEMINI_IMAGE_SIZE_BY_RESOLUTION[resolution as keyof typeof GEMINI_IMAGE_SIZE_BY_RESOLUTION];

  if (aspectRatio && supportedRatios.has(aspectRatio)) {
    imageConfig.aspectRatio = aspectRatio;
  }
  if (imageSize) {
    imageConfig.imageSize = imageSize;
  }
  if (background === 'transparent') {
    imageConfig.background = 'TRANSPARENT';
  }

  return {
    responseModalities: ['TEXT', 'IMAGE'],
    ...(Object.keys(imageConfig).length > 0 ? { imageConfig } : {}),
    ...(outputFormat === 'jpeg'
      ? {
          responseFormat: {
            image: {
              mimeType: 'IMAGE_JPEG',
            },
          },
        }
      : {}),
  };
}

function buildGeminiGenerateContentUrl(
  adapter: Pick<BaseProviderAdapter, 'buildEndpoint'>,
  baseUrl: string,
  endpoint: string,
  apiKey: unknown,
): string {
  const rawUrl = adapter.buildEndpoint(baseUrl, endpoint);
  const key = String(apiKey || '')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
  if (!key) return rawUrl;

  try {
    const url = new URL(rawUrl);
    if (!url.searchParams.has('key')) {
      url.searchParams.set('key', key);
    }
    return url.toString();
  } catch {
    const separator = String(rawUrl).includes('?') ? '&' : '?';
    return String(rawUrl).includes('key=') ? rawUrl : `${rawUrl}${separator}key=${encodeURIComponent(key)}`;
  }
}

export async function callGeminiGenerateContentApi(
  adapter: Pick<BaseProviderAdapter, 'buildEndpoint'>,
  baseUrl: string,
  endpoint: string,
  apiKey: unknown,
  payload: LooseRecord,
  timeoutMs: number,
  sendProgress: ProgressCallback,
  externalSignal: AbortSignal | undefined,
) {
  const url = buildGeminiGenerateContentUrl(adapter, baseUrl, endpoint, apiKey);
  const safeUrl = url.replace(/([?&]key=)[^&]+/i, '$1***');
  sendProgress?.(`正在通过 Gemini generateContent 接口生成图片: ${safeUrl}`);
  logOutgoingRequest(sendProgress, {
    type: 'gemini-generate-content',
    url: safeUrl,
    method: 'POST',
    body: payload,
  });

  return requestImageApi(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    timeoutMs,
    externalSignal,
    sendProgress,
    'Gemini 生图',
  );
}
