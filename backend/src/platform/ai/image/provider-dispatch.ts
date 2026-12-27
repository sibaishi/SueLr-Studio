import sharp from 'sharp';
import type { getProviderAdapter } from '../../providers/index.ts';
import type { EndpointCategory } from '../project-models.ts';
import {
  callImageEditApiWithAdapter as callDalleImageEditApiWithAdapter,
  imageSourceToBlob as dalleImageSourceToBlob,
} from './dalle.ts';
import {
  buildGeminiImageGenerationConfig as buildGeminiConfig,
  buildGeminiImageParts as buildGeminiParts,
  callGeminiGenerateContentApi as callGeminiApi,
} from './gemini.ts';
import {
  buildChatImageRequestBody,
  buildGenericImageRequestBody,
  callImageGenerationApiWithAdapter as callGenericImageGenerationApiWithAdapter,
  callImageGenerationViaChatApiWithAdapter as callGenericImageGenerationViaChatApiWithAdapter,
} from './generic.ts';
import {
  type ImagePayload,
  type ImageRuntimeConfig,
  isVolcengineArkRuntime,
  SUPPORTED_RATIOS,
} from './normalization.ts';
import { type buildSeedreamBody, buildSeedreamRequest } from './seedream.ts';
import type { LooseRecord, ProgressCallback } from './shared.ts';

export async function toMultipartEditMask(blob: Blob): Promise<Blob> {
  const input = Buffer.from(await blob.arrayBuffer());
  const image = sharp(input, { limitInputPixels: 34_000_000 });
  const { data, info } = await image.ensureAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  for (let offset = 0; offset < data.length; offset += 4) {
    const value = data[offset];
    if (
      data[offset + 3] !== 255 ||
      (value !== 0 && value !== 255) ||
      data[offset + 1] !== value ||
      data[offset + 2] !== value
    ) {
      return blob;
    }
  }
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset + 3] = 255 - data[offset];
  }
  const mask = await sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
  return new Blob([new Uint8Array(mask)], { type: 'image/png' });
}

export function isChatCompletionsEndpoint(endpoint: unknown): boolean {
  return String(endpoint || '')
    .toLowerCase()
    .includes('/chat/completions');
}

export function isGeminiGenerateContentEndpoint(endpoint: unknown): boolean {
  return String(endpoint || '')
    .toLowerCase()
    .includes(':generatecontent');
}

function shouldRetryWithoutResponseFormat(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message || error || '');
  return (
    /API 调用失败 \([45]\d\d\)/.test(message) &&
    /response_format/i.test(message) &&
    /(unsupported|not supported|rejected|unknown|unrecognized|invalid|extra|cannot unmarshal|type|require[ds]?|不支持|未知|无效)/i.test(
      message,
    )
  );
}

function shouldRetryWithoutOutputFormat(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message || error || '');
  return (
    /API 调用失败 \([45]\d\d\)/.test(message) &&
    /output_format/i.test(message) &&
    /(unsupported|not supported|rejected|unknown|unrecognized|invalid|extra|cannot unmarshal|type|require[ds]?|不支持|未知|无效)/i.test(
      message,
    )
  );
}

function shouldRetryWithoutBackground(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message || error || '');
  return (
    /API 调用失败 \([45]\d\d\)/.test(message) &&
    /\bbackground\b/i.test(message) &&
    /(unsupported|not supported|rejected|unknown|unrecognized|invalid|extra|cannot unmarshal|type|require[ds]?|不支持|未知|无效)/i.test(
      message,
    )
  );
}

function shouldRetryWithBaseImageModel(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message || error || '');
  return /(无可用渠道|distributor|model unavailable|service unavailable|\b503\b|\(503\))/i.test(message);
}

export interface ImageAttemptDispatchContext {
  adapter: ReturnType<typeof getProviderAdapter>;
  apiKey: string;
  baseUrl: string;
  providerConfig?: LooseRecord;
  runtimeConfig: ImageRuntimeConfig;
  payload: ImagePayload;
  seedream?: ReturnType<typeof buildSeedreamBody>;
  seedreamImages: Blob[];
  seedreamEndpoint: string;
  includeResolutionInBody: boolean;
  timeoutMs: number;
  abortSignal?: AbortSignal;
  sendProgress?: ProgressCallback;
  resolveImageEndpoint: (model: string, purpose?: EndpointCategory) => string;
}

export async function executeImageGenerationAttempt(ctx: ImageAttemptDispatchContext) {
  const {
    adapter,
    apiKey,
    baseUrl,
    providerConfig,
    runtimeConfig,
    payload,
    seedream,
    seedreamImages,
    seedreamEndpoint,
    includeResolutionInBody,
    timeoutMs,
    abortSignal,
    sendProgress,
    resolveImageEndpoint,
  } = ctx;

  if (seedream) {
    const edit = seedreamImages.length > 0;
    const requestConfig = buildSeedreamRequest(
      {
        apiKey,
        baseUrl,
        providerConfig,
        endpoint: edit ? resolveImageEndpoint(payload.model, 'image-edit') : seedreamEndpoint,
      },
      seedream,
      seedreamImages,
    );
    const call = edit ? callDalleImageEditApiWithAdapter : callGenericImageGenerationApiWithAdapter;
    return call(requestConfig, seedream, timeoutMs, sendProgress, abortSignal);
  }

  const executeForModel = async (activeModel: string) => {
    const imageEndpoint = resolveImageEndpoint(activeModel);
    const usesGeminiGenerateContent = isGeminiGenerateContentEndpoint(imageEndpoint);
    const usesChatPayload = isChatCompletionsEndpoint(imageEndpoint);
    const usesArkImageGenerationPayload =
      isVolcengineArkRuntime(baseUrl) && !usesChatPayload && !usesGeminiGenerateContent;
    const shouldUseEditEndpoint =
      (payload.image.length > 0 || payload.mask) &&
      !usesArkImageGenerationPayload &&
      !usesChatPayload &&
      !usesGeminiGenerateContent;

    if (shouldUseEditEndpoint) {
      const requestBody = {
        ...payload,
        model: activeModel,
        n: 1,
        resolution: includeResolutionInBody ? payload.resolution : undefined,
      } as ImagePayload;
      const endpoint = resolveImageEndpoint(requestBody.model, 'image-edit');
      const imageBlobs: Array<{ blob: Blob; extension: string }> = [];
      for (let imageIndex = 0; imageIndex < requestBody.image.length; imageIndex += 1) {
        const blob = await dalleImageSourceToBlob(requestBody.image[imageIndex]);
        if (!blob && runtimeConfig.numberImages) throw new Error('参考图转换失败，请重新选择图片。');
        if (blob) {
          const extension = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png';
          imageBlobs.push({ blob, extension });
        }
      }
      const sourceMask = requestBody.mask ? await dalleImageSourceToBlob(requestBody.mask) : null;
      if (requestBody.mask && !sourceMask) throw new Error('蒙版转换失败，请重新选择图片。');
      const maskBlob = sourceMask ? await toMultipartEditMask(sourceMask) : null;
      const hasCustomBackground = Boolean(requestBody.background && requestBody.background !== 'auto');

      const sendEditRequest = (includeBackground: boolean) => {
        const form = new FormData();
        form.append('model', requestBody.model);
        form.append('prompt', requestBody.prompt);
        if (requestBody.size) form.append('size', requestBody.size);
        if (requestBody.quality) form.append('quality', requestBody.quality);
        if (requestBody.resolution) form.append('resolution', requestBody.resolution);
        if (requestBody.output_format) form.append('output_format', requestBody.output_format);
        if (includeBackground && requestBody.background && requestBody.background !== 'auto') {
          form.append('background', requestBody.background);
        }
        if (requestBody.n) form.append('n', String(requestBody.n));
        for (let imageIndex = 0; imageIndex < imageBlobs.length; imageIndex += 1) {
          const { blob, extension } = imageBlobs[imageIndex];
          form.append('image', blob, `image_${imageIndex}.${extension}`);
        }
        if (maskBlob) form.append('mask', maskBlob, 'mask.png');
        const requestConfig = adapter.buildRawRequest({
          apiKey,
          providerConfig,
          baseUrl,
          endpoint,
          method: 'POST',
          headers: {},
          body: form,
        });
        delete (requestConfig.options.headers as Record<string, string | undefined>)['Content-Type'];
        const effectiveBody = includeBackground ? requestBody : { ...requestBody, background: undefined };
        return callDalleImageEditApiWithAdapter(requestConfig, effectiveBody, timeoutMs, sendProgress, abortSignal);
      };

      try {
        return await sendEditRequest(hasCustomBackground);
      } catch (error) {
        if (hasCustomBackground && shouldRetryWithoutBackground(error)) {
          sendProgress?.('上游图像编辑接口不支持 background 参数，已忽略该参数重试一次');
          return sendEditRequest(false);
        }
        throw error;
      }
    }

    if (usesGeminiGenerateContent) {
      const requestBody = {
        contents: [
          {
            role: 'user',
            parts: buildGeminiParts(payload.prompt, payload.image, {
              numberImages: runtimeConfig.numberImages,
              mask: payload.mask,
              imageTaskMode: payload.imageTaskMode,
            }),
          },
        ],
        generationConfig: buildGeminiConfig({ ...payload, model: activeModel }, SUPPORTED_RATIOS),
      };
      return callGeminiApi(
        adapter,
        baseUrl,
        resolveImageEndpoint(activeModel),
        apiKey,
        requestBody,
        timeoutMs,
        sendProgress,
        abortSignal,
      );
    }

    if (usesChatPayload) {
      const chatPayload = { ...payload, model: activeModel, numberImages: runtimeConfig.numberImages };
      const callWithRequestBody = (requestBody: LooseRecord) => {
        const requestConfig = adapter.buildJsonRequest({
          apiKey,
          providerConfig,
          baseUrl,
          endpoint: resolveImageEndpoint(String(requestBody.model || activeModel)),
          method: 'POST',
          body: requestBody,
        });
        return callGenericImageGenerationViaChatApiWithAdapter(
          requestConfig,
          {
            model: activeModel,
            prompt: payload.prompt,
            image: payload.image,
            size: payload.size,
            aspect_ratio: payload.aspect_ratio,
            quality: payload.quality,
            output_format: payload.output_format,
            response_format: requestBody.response_format,
          },
          timeoutMs,
          sendProgress,
          abortSignal,
        );
      };

      try {
        return await callWithRequestBody(
          buildChatImageRequestBody(chatPayload, true, true, { includeResolution: includeResolutionInBody }),
        );
      } catch (error) {
        if (shouldRetryWithoutOutputFormat(error)) {
          sendProgress?.('上游不支持 output_format，已忽略输出格式重试一次');
          return callWithRequestBody(
            buildChatImageRequestBody(chatPayload, true, false, { includeResolution: includeResolutionInBody }),
          );
        }
        if (shouldRetryWithoutResponseFormat(error)) {
          sendProgress?.('上游不支持 response_format=url，已降级为默认返回格式重试一次');
          return callWithRequestBody(
            buildChatImageRequestBody(chatPayload, false, true, { includeResolution: includeResolutionInBody }),
          );
        }
        throw error;
      }
    }

    const callWithRequestBody = (requestBody: LooseRecord) => {
      const requestConfig = adapter.buildJsonRequest({
        apiKey,
        providerConfig,
        baseUrl,
        endpoint: resolveImageEndpoint(String(requestBody.model || activeModel)),
        method: 'POST',
        body: requestBody,
      });
      return callGenericImageGenerationApiWithAdapter(requestConfig, requestBody, timeoutMs, sendProgress, abortSignal);
    };

    let includeResponseFormat = true;
    let includeOutputFormat = true;
    let includeBackground = Boolean(payload.background && payload.background !== 'auto');

    while (true) {
      try {
        return await callWithRequestBody(
          buildGenericImageRequestBody(
            { ...payload, model: activeModel },
            usesArkImageGenerationPayload,
            includeResponseFormat,
            includeOutputFormat,
            { includeResolution: includeResolutionInBody, includeBackground },
          ),
        );
      } catch (error) {
        if (includeBackground && shouldRetryWithoutBackground(error)) {
          includeBackground = false;
          sendProgress?.('上游生图接口不支持 background 参数，已忽略该参数重试一次');
          continue;
        }
        if (includeOutputFormat && payload.output_format && shouldRetryWithoutOutputFormat(error)) {
          includeOutputFormat = false;
          sendProgress?.('Image endpoint retry: drop output_format after first failure');
          continue;
        }
        if (includeResponseFormat && shouldRetryWithoutResponseFormat(error)) {
          includeResponseFormat = false;
          sendProgress?.('Image endpoint retry: drop response_format after first failure');
          continue;
        }
        throw error;
      }
    }
  };

  try {
    return await executeForModel(payload.model);
  } catch (error) {
    const fallbackModel = '';
    if (fallbackModel && fallbackModel !== payload.model && shouldRetryWithBaseImageModel(error)) {
      sendProgress?.(`当前模型 ${payload.model} 不可用，已回退到基础模型 ${fallbackModel} 重试一次`);
      return executeForModel(fallbackModel);
    }
    throw error;
  }
}
