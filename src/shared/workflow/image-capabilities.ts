/**
 * 图像模型能力表。
 *
 * 目前只描述分辨率档位：大多数图像模型最高 4K，Nano Banana 3（Gemini 3 图像）
 * 支持 8K 输出，因此参数面板需要按模型收敛「分辨率」选项。
 * 后端仍接受 8K 档位，由供应商决定是否支持，避免中转自定义模型被前端误拦。
 */

export const IMAGE_RESOLUTION_VALUES = ['auto', '512px', '1k', '2k', '4k', '8k'] as const;

export interface ImageModelCapabilities {
  /** 允许的分辨率档位，首项 auto 表示自动。 */
  resolutions: string[];
}

const BASE_RESOLUTIONS = ['auto', '512px', '1k', '2k', '4k'];

export function normalizeImageModelId(modelId: unknown): string {
  return String(modelId ?? '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .trim();
}

/** 目前只有 Nano Banana 3（Gemini 侧的 8K 图像模型）支持 8K 输出。 */
export function supportsImage8k(modelId: unknown): boolean {
  const id = normalizeImageModelId(modelId);
  return /(?:^|[^a-z])nano[-_.]?banana[-_.]?3/.test(id) || /gemini[-_.]?nano[-_.]?banana[-_.]?3/.test(id);
}

export function isSeedream55(modelId: unknown): boolean {
  return normalizeImageModelId(modelId).split('::').at(-1) === 'seedream-5.5';
}

export function resolveImageModelCapabilities(modelId: unknown): ImageModelCapabilities {
  if (isSeedream55(modelId)) return { resolutions: ['auto', '2k', '4k'] };
  return {
    resolutions: supportsImage8k(modelId) ? [...BASE_RESOLUTIONS, '8k'] : [...BASE_RESOLUTIONS],
  };
}

export function supportsImageResolution(modelId: unknown, resolution: unknown): boolean {
  return resolveImageModelCapabilities(modelId).resolutions.includes(String(resolution ?? ''));
}
