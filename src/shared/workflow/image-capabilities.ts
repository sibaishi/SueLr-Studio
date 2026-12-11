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

/** Nano Banana 3 / Gemini 3 图像模型支持 8K 输出。 */
export function supportsImage8k(modelId: unknown): boolean {
  const id = normalizeImageModelId(modelId);
  return (
    /nano[-_.]?banana[-_.]?3/.test(id) ||
    /nano[-_.]?banana3/.test(id) ||
    /gemini[-_.]?3.*image/.test(id) ||
    /gemini[-_.]?3[-_.]?pro[-_.]?image/.test(id)
  );
}

export function resolveImageModelCapabilities(modelId: unknown): ImageModelCapabilities {
  return {
    resolutions: supportsImage8k(modelId) ? [...BASE_RESOLUTIONS, '8k'] : [...BASE_RESOLUTIONS],
  };
}

export function supportsImageResolution(modelId: unknown, resolution: unknown): boolean {
  return resolveImageModelCapabilities(modelId).resolutions.includes(String(resolution ?? ''));
}
