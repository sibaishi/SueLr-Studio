import { ValidationError } from '../../../app/errors/index.ts';
import { mediaSourceToDataUrl } from '../../media/media-resolver.ts';
import { getProviderAdapter } from '../../providers/index.ts';
import {
  type ConcurrentSettledResult,
  mapConcurrentSettled,
  normalizeConcurrencyConfig,
} from '../../runtime/concurrency.ts';
import type { RequestScope } from '../../runtime/request-scope.ts';
import { getScopedStoragePaths } from '../../storage/index.ts';
import type { EndpointCategory } from '../project-models.ts';
import { resolveModelRuntime } from '../runtime-config.ts';
import { imageSourceToBlob as dalleImageSourceToBlob } from './dalle.ts';
import {
  getImageTimeoutMs,
  getSizeFromRatio,
  type ImageGenerationRequest,
  type ImageRuntimeConfig,
  isVolcengineArkRuntime,
  normalizeImageGenerationRequest,
  normalizeImageResolution,
  normalizeProviderImageSizing,
  normalizeTextInput,
  PROMPT_DIMENSIONS_REGEX,
  parsePromptImageSizing,
  resolveImageGenerationModel,
  SIZE_BY_RATIO,
  shouldSendResolutionInBody,
} from './normalization.ts';
import { type PersistedGeneratedImage, processGeneratedImageOutput } from './persistence.ts';
import {
  executeImageGenerationAttempt,
  isChatCompletionsEndpoint,
  isGeminiGenerateContentEndpoint,
} from './provider-dispatch.ts';
import { optimizeImageReferences } from './reference-optimization.ts';
import { buildSeedreamBody, maxImageCount, seedreamModel, seedreamRatioFromPixels } from './seedream.ts';
import { extractImagesFromResponse, type LooseRecord, type ProgressCallback } from './shared.ts';

type RejectedResult = { status: 'rejected'; reason: unknown };

function isRejectedResult<T>(result: ConcurrentSettledResult<T>): result is RejectedResult {
  return result.status === 'rejected';
}

function isFulfilledResult<T>(result: ConcurrentSettledResult<T>): result is { status: 'fulfilled'; value: T } {
  return result.status === 'fulfilled';
}

function formatFailureSummary(failed: Array<{ result: RejectedResult; index: number }>): string {
  return failed
    .map(({ result, index }) => {
      const reason = result.reason as { message?: string } | null;
      return `#${index + 1}: ${reason?.message || result.reason}`;
    })
    .join('; ');
}

export async function generateImages(
  request: ImageGenerationRequest,
  runtimeConfig: ImageRuntimeConfig,
  sendProgress?: ProgressCallback,
) {
  const apiKey = typeof runtimeConfig.apiKey === 'string' ? runtimeConfig.apiKey : '';
  const baseUrl = typeof runtimeConfig.baseUrl === 'string' ? runtimeConfig.baseUrl : '';
  const providerConfig =
    runtimeConfig.providerConfig &&
    typeof runtimeConfig.providerConfig === 'object' &&
    !Array.isArray(runtimeConfig.providerConfig)
      ? (runtimeConfig.providerConfig as LooseRecord)
      : undefined;
  const abortSignal = runtimeConfig.abortSignal instanceof AbortSignal ? runtimeConfig.abortSignal : undefined;
  const scope = runtimeConfig.scope as RequestScope | undefined;
  const workflowExecution =
    runtimeConfig.workflowExecution && typeof runtimeConfig.workflowExecution === 'object'
      ? (runtimeConfig.workflowExecution as { enabled?: unknown; maxConcurrency?: unknown })
      : undefined;
  const workflowConcurrency = normalizeConcurrencyConfig(workflowExecution);
  const adapter = getProviderAdapter();
  if (!apiKey) {
    throw new Error('Missing API key for image generation');
  }

  const normalized = normalizeImageGenerationRequest(request);
  normalized.model = resolveImageGenerationModel(normalized, runtimeConfig);
  const timeoutMs = getImageTimeoutMs(providerConfig);

  const resolveImageEndpoint = (model: string, purpose: EndpointCategory = 'image') => {
    const { endpoint } = resolveModelRuntime(
      { endpoint: runtimeConfig.endpoint, projectModels: runtimeConfig.projectModels },
      model,
      {
        expectedType: 'image',
        purpose,
      },
    );
    return endpoint;
  };

  const candidate = normalized.model.toLowerCase() === seedreamModel && !isVolcengineArkRuntime(baseUrl);
  const endpoint = candidate ? resolveImageEndpoint(normalized.model) : '';
  const usesSeedream = candidate && !isChatCompletionsEndpoint(endpoint) && !isGeminiGenerateContentEndpoint(endpoint);
  let seedream: ReturnType<typeof buildSeedreamBody> | undefined;
  if (usesSeedream) {
    if (normalized.mask) throw new ValidationError('SEEDREAM_UPLOAD_INVALID', 'Seedream 5.5 不支持蒙版');
    if (normalized.image.length > maxImageCount) {
      throw new ValidationError('SEEDREAM_UPLOAD_INVALID', '最多上传 10 张参考图');
    }
    let ratio = normalized.ratio || 'auto';
    if (normalized.sizeSource === 'dimensions') {
      // Use the original dimensions before generic 16-pixel alignment changes their ratio.
      const match = normalizeTextInput(request.prompt).match(PROMPT_DIMENSIONS_REGEX);
      const pixels =
        Number(request.width) > 0 && Number(request.height) > 0
          ? `${Number(request.width)}x${Number(request.height)}`
          : match
            ? `${Number(match[2])}x${Number(match[3])}`
            : normalized.size || '';
      ratio = seedreamRatioFromPixels(pixels);
    }
    seedream = buildSeedreamBody(normalized.prompt, ratio, normalized.resolution);
    Object.assign(normalized, {
      size: seedream.size,
      ratio: seedream.ratio,
      width: undefined,
      height: undefined,
      sizeSource: 'tier',
      quality: undefined,
      output_format: undefined,
    });
  }

  const referenceImages: string[] = [];
  for (const image of normalized.image) {
    abortSignal?.throwIfAborted();
    const encodedImage = await mediaSourceToDataUrl(image, { scope });
    if (!encodedImage && seedream) throw new ValidationError('SEEDREAM_UPLOAD_INVALID', '无法读取 Seedream 5.5 参考图');
    if (!encodedImage && runtimeConfig.numberImages) throw new Error('参考图读取失败，请重新选择图片。');
    if (encodedImage) referenceImages.push(encodedImage);
  }
  const mask = normalized.mask ? (await mediaSourceToDataUrl(normalized.mask, { scope })) || '' : '';
  // Masked edits require matching source pixels and dimensions.
  const outboundImages =
    !normalized.mask && providerConfig?.optimizeImageReferences !== false
      ? await optimizeImageReferences(referenceImages, sendProgress, abortSignal)
      : referenceImages;

  const seedreamImages: Blob[] = [];
  if (seedream) {
    for (const image of outboundImages) {
      const blob = await dalleImageSourceToBlob(image);
      if (!blob) throw new ValidationError('SEEDREAM_UPLOAD_INVALID', '无法读取 Seedream 5.5 参考图');
      seedreamImages.push(blob);
    }
  }

  const payload = normalizeProviderImageSizing({ ...normalized, image: outboundImages, mask }, runtimeConfig);
  const includeResolutionInBody = shouldSendResolutionInBody(payload.model, payload.resolution);
  const requestCount = payload.n || 1;

  const sizeSummary = seedream
    ? `${seedream.size} · ${seedream.ratio}`
    : payload.size
      ? `${payload.size}${payload.sizeSource === 'dimensions' ? ' (宽高优先)' : ''}`
      : payload.aspect_ratio
        ? `${payload.aspect_ratio} (比例映射)`
        : 'auto';
  sendProgress?.(`开始生成图片: model=${payload.model}; size=${sizeSummary}; n=${requestCount}`, {
    nodeProgress: { phase: 'generating' },
  });

  const attemptResults = await mapConcurrentSettled(
    Array.from({ length: requestCount }, (_item, index) => index),
    (index) => {
      sendProgress?.(`正在生成第 ${index + 1}/${requestCount} 张图片...`);
      return executeImageGenerationAttempt({
        adapter,
        apiKey,
        baseUrl,
        providerConfig,
        runtimeConfig,
        payload,
        seedream,
        seedreamImages,
        seedreamEndpoint: endpoint,
        includeResolutionInBody,
        timeoutMs,
        abortSignal,
        sendProgress,
        resolveImageEndpoint,
      });
    },
    workflowConcurrency.maxConcurrency,
  );
  abortSignal?.throwIfAborted();

  const failedAttempts = attemptResults
    .map((result, index) => ({ result, index }))
    .filter((item): item is { result: RejectedResult; index: number } => isRejectedResult(item.result));
  if (failedAttempts.length > 0) {
    sendProgress?.(
      `部分图片生成失败: ${failedAttempts.length}/${requestCount}; ${formatFailureSummary(failedAttempts)}`,
    );
  }

  const rawData = attemptResults.filter(isFulfilledResult).map((result) => result.value);
  const rawImages = rawData.flatMap((attemptData) => extractImagesFromResponse(attemptData));
  if (rawImages.length === 0) {
    throw new Error(formatFailureSummary(failedAttempts) || 'Image API did not return any images');
  }

  const shouldPersistGeneratedOutputs = runtimeConfig.persistGeneratedOutputs !== false;
  const persistedFiles: PersistedGeneratedImage[] = [];
  const scopedStoragePaths = getScopedStoragePaths(scope);

  sendProgress?.('正在整理生成的图片…', { nodeProgress: { phase: 'retrieving' } });
  const outputImageResults = await mapConcurrentSettled(
    rawImages,
    (image) =>
      processGeneratedImageOutput({
        image,
        runtimeConfig,
        shouldPersistGeneratedOutputs,
        seedream,
        sendProgress,
        abortSignal,
        persistedFiles,
      }),
    workflowConcurrency.maxConcurrency,
  );
  abortSignal?.throwIfAborted();

  const failedOutputImages = outputImageResults
    .map((result, index) => ({ result, index }))
    .filter((item): item is { result: RejectedResult; index: number } => isRejectedResult(item.result));
  if (failedOutputImages.length > 0) {
    sendProgress?.(
      `部分图片结果处理失败: ${failedOutputImages.length}/${rawImages.length}; ${formatFailureSummary(failedOutputImages)}`,
    );
  }

  const outputImages = outputImageResults
    .filter(isFulfilledResult)
    .map((result) => result.value)
    .filter((image): image is string => image !== undefined);

  if (outputImages.length === 0) {
    throw new Error(formatFailureSummary(failedOutputImages) || 'Image API did not return any usable images');
  }

  return {
    images: outputImages,
    rawImages,
    request: payload,
    rawData,
    persistedFiles,
    debug: {
      persistGeneratedOutputs: shouldPersistGeneratedOutputs,
      storage: {
        root: scopedStoragePaths.root,
        generatedDir: scopedStoragePaths.generatedDir,
        scopeNamespace: scopedStoragePaths.scopeNamespace,
      },
    },
  };
}

export type {
  ImageBackground,
  ImageGenerationRequest,
  ImagePayload,
  ImageRuntimeConfig,
  ImageTaskMode,
  ImageUpscaleMode,
  ImageUpscaleScale,
} from './normalization.ts';
export {
  getSizeFromRatio,
  normalizeImageGenerationRequest,
  normalizeImageResolution,
  parsePromptImageSizing,
  resolveImageGenerationModel,
  SIZE_BY_RATIO,
};
