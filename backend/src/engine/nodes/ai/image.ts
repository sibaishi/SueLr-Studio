import { runImageGeneration } from '../../../platform/ai/image-service.ts';
import type { resolveRuntimeApiConfig } from '../../helpers/apiConfig.ts';
import { normalizeImageResolution } from '../../helpers/imageGeneration.ts';
import type { DynamicValue, ProgressCallback, RuntimeApiConfig } from '../types.ts';
import { recordGenerationResult } from './generation-record.ts';
import { dedupePreferUrl } from './helpers.ts';

export async function executeImageMode(
  prompt: string,
  images: DynamicValue[],
  nodeData: Record<string, unknown>,
  runtimeConfig: ReturnType<typeof resolveRuntimeApiConfig>,
  apiConfig: RuntimeApiConfig,
  sendProgress: ProgressCallback,
  numberImages = false,
) {
  const request = {
    model: runtimeConfig.model || nodeData.model || 'gpt-image-2',
    prompt,
    ratio: nodeData.ratio || 'auto',
    width: nodeData.width,
    height: nodeData.height,
    quality: nodeData.quality,
    resolution: nodeData.imageResolution ?? normalizeImageResolution(nodeData.resolution),
    n: nodeData.n,
    output_format: nodeData.output_format,
    image: images.length > 0 ? images : undefined,
    mask: nodeData.mask,
  };

  const imgConfig = {
    ...runtimeConfig,
    numberImages,
    abortSignal: apiConfig?.abortSignal,
    persistGeneratedOutputs: false,
  };
  const result = (await runImageGeneration(request, imgConfig, sendProgress)) as {
    images: DynamicValue[];
    request?: Record<string, unknown>;
  };

  const deduped = dedupePreferUrl(result.images);
  const effective = { ...request, ...result.request };
  return recordGenerationResult(
    { result: deduped, meta: { model: result.request?.model || request.model, count: deduped.length } },
    { ...effective, mode: 'image', imageResolution: effective.resolution },
    [
      ...images.map((url) => ({ url: String(url), kind: 'image' as const })),
      ...(typeof effective.mask === 'string' && effective.mask
        ? [{ url: effective.mask, kind: 'image' as const, role: 'mask' as const }]
        : []),
    ],
    nodeData,
    apiConfig,
  );
}
