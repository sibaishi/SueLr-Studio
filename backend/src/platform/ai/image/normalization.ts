import { DEFAULT_IMAGE_TIMEOUT_MS } from '../../../../../src/shared/workflow/image-timeouts.ts';
import { ValidationError } from '../../../app/errors/index.ts';
import type { ProjectModel } from '../project-models.ts';
import { findProjectModel, normalizeProjectModels } from '../project-models.ts';
import type { LooseRecord } from './shared.ts';

export type ImageTaskMode =
  | 'generate'
  | 'inpaint'
  | 'erase'
  | 'outpaint'
  | 'upscale'
  | 'decompose'
  | 'remove-bg'
  | 'relight'
  | 'multi-view'
  | 'scene-swap'
  | 'face-edit';
export type ImageBackground = 'auto' | 'opaque' | 'transparent';
export type ImageUpscaleMode = 'faithful' | 'creative';
export type ImageUpscaleScale = '2x' | '4x';
export type ImageMultiViewPreset = 'three-view' | 'turnaround' | 'multi-angle';
export type ImageSceneSwapMode = 'replace-bg' | 'ecommerce-studio' | 'virtual-tryon';
export type ImageFaceEditMode = 'face-swap' | 'expression';
export interface ImageRelightConfig {
  azimuth?: number;
  elevation?: number;
  colorTemp?: number;
  intensity?: number;
  preset?: string;
}

export type ImageGenerationRequest = LooseRecord;
export type ImageRuntimeConfig = LooseRecord;
export type ImagePayload = LooseRecord & {
  image: string[];
  mask: string;
  model: string;
  n: number;
  prompt: string;
  ratio?: string;
  width?: number;
  height?: number;
  size?: string;
  aspect_ratio?: string;
  sizeSource?: string;
  quality?: string;
  resolution?: string;
  output_format?: string;
  imageTaskMode?: ImageTaskMode;
  background?: ImageBackground;
  upscaleMode?: ImageUpscaleMode;
  upscaleScale?: ImageUpscaleScale;
  layerCount?: number;
  multiViewPreset?: ImageMultiViewPreset;
  sceneSwapMode?: ImageSceneSwapMode;
  faceEditMode?: ImageFaceEditMode;
  expressionPreset?: string;
  relightConfig?: ImageRelightConfig;
};
export type PromptImageSizing = {
  prompt: string;
  ratio?: string;
  width?: number;
  height?: number;
};

export const SIZE_BY_RATIO = {
  '1:1': '1024x1024',
  '16:9': '1792x1024',
  '9:16': '1024x1792',
  '4:3': '1536x1024',
  '3:4': '1024x1536',
  '3:2': '1536x1024',
  '2:3': '1024x1536',
};

export const SUPPORTED_RATIOS = new Set(Object.keys(SIZE_BY_RATIO));
const PROMPT_RATIO_REGEX = /(^|[^\d])((?:1:1|16:9|9:16|4:3|3:4|3:2|2:3))(?![\d])/;
export const PROMPT_DIMENSIONS_REGEX =
  /(^|[\s,，;；:：([{（【])(?:图片尺寸|画布尺寸|输出尺寸|分辨率|尺寸|大小|画布|宽高)?\s*(\d{2,5})\s*(?:px)?\s*(?:x|X|×|\*|by)\s*(\d{2,5})\s*(?:px)?(?=$|[\s,，.;；:：。！？!?、)\]}）】])/i;
const PROMPT_VERTICAL_REGEX = /(竖版|竖图|纵向|手机壁纸|手机海报|portrait|vertical|story|reels?|shorts?)/i;
const PROMPT_HORIZONTAL_REGEX = /(横版|横图|横向|宽屏|横幅|banner|landscape|widescreen|wide)/i;
const PROMPT_SQUARE_REGEX = /(方图|方形|头像|正方形|square|avatar)/i;

const ALLOWED_QUALITY = new Set(['low', 'medium', 'high', 'auto']);
const ALLOWED_FORMAT = new Set(['png', 'jpeg', 'webp']);
const ALLOWED_IMAGE_RESOLUTION = new Set(['auto', '512px', '1k', '2k', '4k', '8k']);
const ALLOWED_IMAGE_TASK_MODE = new Set<ImageTaskMode>([
  'generate',
  'inpaint',
  'erase',
  'outpaint',
  'upscale',
  'decompose',
  'remove-bg',
  'relight',
  'multi-view',
  'scene-swap',
  'face-edit',
]);
const ALLOWED_BACKGROUND = new Set<ImageBackground>(['auto', 'opaque', 'transparent']);
const ALLOWED_UPSCALE_MODE = new Set<ImageUpscaleMode>(['faithful', 'creative']);
const ALLOWED_UPSCALE_SCALE = new Set<ImageUpscaleScale>(['2x', '4x']);
const ALLOWED_MULTI_VIEW_PRESET = new Set<ImageMultiViewPreset>(['three-view', 'turnaround', 'multi-angle']);
const ALLOWED_SCENE_SWAP_MODE = new Set<ImageSceneSwapMode>(['replace-bg', 'ecommerce-studio', 'virtual-tryon']);
const ALLOWED_FACE_EDIT_MODE = new Set<ImageFaceEditMode>(['face-swap', 'expression']);

export function cleanText(value: unknown): string {
  return String(value || '').trim();
}

function roundToNearest16(value: unknown): number | null {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return Math.max(16, Math.round(numeric / 16) * 16);
}

function ceilToMultiple(value: unknown, multiple = 16): number | null {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return Math.max(multiple, Math.ceil(numeric / multiple) * multiple);
}

export function normalizeTextInput(value: unknown): string {
  if (Array.isArray(value)) {
    return value.filter((item) => item !== undefined && item !== null && item !== '').join('\n');
  }
  return cleanText(value);
}

export function isVolcengineArkRuntime(baseUrl: unknown): boolean {
  const normalized = cleanText(baseUrl).toLowerCase();
  return normalized.includes('ark.cn-beijing.volces.com/api/v3');
}

function getArkSeedreamMinimumPixels(modelId: unknown): number | null {
  const normalized = cleanText(modelId).toLowerCase();
  if (!normalized.includes('seedream')) return null;
  if (/seedream-3-0|seedream-3\.0/.test(normalized)) return 512 * 512;
  if (/seedream-4-0|seedream-4\.0/.test(normalized)) return 1280 * 720;
  if (/seedream-(?:4-5|4\.5|5-0|5\.0)/.test(normalized)) return 2560 * 1440;
  return null;
}

function parsePixelSize(size: unknown): { width: number; height: number; pixels: number } | null {
  const match = cleanText(size)
    .toLowerCase()
    .match(/^(\d+)x(\d+)$/);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { width, height, pixels: width * height };
}

function upscaleSizeToMinimumPixels(size: unknown, minimumPixels: number): string | null {
  const parsed = parsePixelSize(size);
  if (!parsed || !minimumPixels || parsed.pixels >= minimumPixels) return null;
  const scale = Math.sqrt(minimumPixels / parsed.pixels);
  const width = ceilToMultiple(parsed.width * scale);
  const height = ceilToMultiple(parsed.height * scale);
  if (!width || !height) return null;
  return `${width}x${height}`;
}

export function normalizeProviderImageSizing(payload: ImagePayload, runtimeConfig: ImageRuntimeConfig): ImagePayload {
  if (!isVolcengineArkRuntime(runtimeConfig?.baseUrl)) return payload;
  const minimumPixels = getArkSeedreamMinimumPixels(payload.model);
  if (!minimumPixels || !payload.size) return payload;
  const nextSize = upscaleSizeToMinimumPixels(payload.size, minimumPixels);
  if (!nextSize) return payload;
  const [width, height] = nextSize.split('x').map((item) => Number(item));
  return {
    ...payload,
    size: nextSize,
    width,
    height,
    sizeSource: `${payload.sizeSource || 'auto'}:provider-minimum`,
  };
}

export function getImageTimeoutMs(providerConfig: LooseRecord | undefined): number {
  const timeout = Number(providerConfig?.imageTimeoutMs);
  return Number.isFinite(timeout) && timeout > 0 ? Math.round(timeout) : DEFAULT_IMAGE_TIMEOUT_MS;
}

export function getSizeFromRatio(ratio: unknown): string | undefined {
  return SIZE_BY_RATIO[ratio as keyof typeof SIZE_BY_RATIO] || undefined;
}

export function normalizeImageResolution(value: unknown): string {
  const normalized = cleanText(value).toLowerCase();
  return ALLOWED_IMAGE_RESOLUTION.has(normalized) ? normalized : '';
}

function resolveImageResolutionModel(modelId: unknown, _resolution: unknown, _projectModels: unknown = []): string {
  return cleanText(modelId);
}

export function shouldSendResolutionInBody(_modelId: unknown, resolution: unknown): boolean {
  const requestedResolution = normalizeImageResolution(resolution);
  return Boolean(requestedResolution && requestedResolution !== 'auto');
}

function parseInteger(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
}

function parseBoundedRelightNumber(value: unknown, fieldName: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`relightConfig.${fieldName} 必须在 ${min} 到 ${max} 之间`);
  }
  return parsed;
}

function normalizeRelightConfig(value: unknown): ImageRelightConfig | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('relightConfig 必须为对象');
  }
  const raw = value as Record<string, unknown>;
  const azimuth = parseBoundedRelightNumber(raw.azimuth, 'azimuth', -360, 360);
  const elevation = parseBoundedRelightNumber(raw.elevation, 'elevation', -90, 90);
  const colorTemp = parseBoundedRelightNumber(raw.colorTemp, 'colorTemp', 1500, 12000);
  const intensity = parseBoundedRelightNumber(raw.intensity, 'intensity', 0, 100);
  const preset = cleanText(raw.preset).slice(0, 64).toLowerCase() || undefined;

  const config: ImageRelightConfig = {
    ...(azimuth !== undefined ? { azimuth } : {}),
    ...(elevation !== undefined ? { elevation } : {}),
    ...(colorTemp !== undefined ? { colorTemp } : {}),
    ...(intensity !== undefined ? { intensity } : {}),
    ...(preset ? { preset } : {}),
  };

  return Object.keys(config).length > 0 ? config : undefined;
}

function normalizePromptAfterRemovingSizing(text: string): string {
  return text
    .replace(PROMPT_DIMENSIONS_REGEX, '$1')
    .replace(PROMPT_RATIO_REGEX, '$1')
    .replace(/(?:图片尺寸|画布尺寸|输出尺寸|分辨率|尺寸|大小|画布|宽高)\s*[:：]\s*([。！？!?、,，.;；])?/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s*([,，;；])\s*/g, '$1')
    .replace(/\s*([。！？!?、])\s*/g, '$1')
    .replace(/([,，;；])([。！？!?、])/g, '$2')
    .replace(/^[,，;；。！？!?、\s]+|[,，;；。！？!?、\s]+$/g, '')
    .trim();
}

export function parsePromptImageSizing(prompt: unknown): PromptImageSizing {
  const normalizedPrompt = normalizeTextInput(prompt);
  if (!normalizedPrompt) {
    return {
      prompt: '',
      ratio: undefined,
      width: undefined,
      height: undefined,
    };
  }

  const dimensionsMatch = normalizedPrompt.match(PROMPT_DIMENSIONS_REGEX);
  if (dimensionsMatch) {
    const width = roundToNearest16(dimensionsMatch[2]);
    const height = roundToNearest16(dimensionsMatch[3]);
    if (width && height) {
      const promptWithoutSizing = normalizePromptAfterRemovingSizing(normalizedPrompt);
      return {
        prompt: promptWithoutSizing || normalizedPrompt,
        ratio: undefined,
        width,
        height,
      };
    }
  }

  const ratioMatch = normalizedPrompt.match(PROMPT_RATIO_REGEX);
  if (ratioMatch && SUPPORTED_RATIOS.has(ratioMatch[2])) {
    const promptWithoutSizing = normalizePromptAfterRemovingSizing(normalizedPrompt);
    return {
      prompt: promptWithoutSizing || normalizedPrompt,
      ratio: ratioMatch[2],
      width: undefined,
      height: undefined,
    };
  }

  let ratio: string | undefined;
  if (PROMPT_SQUARE_REGEX.test(normalizedPrompt)) {
    ratio = '1:1';
  } else if (PROMPT_VERTICAL_REGEX.test(normalizedPrompt) && !PROMPT_HORIZONTAL_REGEX.test(normalizedPrompt)) {
    ratio = '9:16';
  } else if (PROMPT_HORIZONTAL_REGEX.test(normalizedPrompt) && !PROMPT_VERTICAL_REGEX.test(normalizedPrompt)) {
    ratio = '16:9';
  }

  return {
    prompt: normalizedPrompt,
    ratio,
    width: undefined,
    height: undefined,
  };
}

function validateSize(size: string | undefined): void {
  if (!size) return;
  if (!/^\d+x\d+$/i.test(size)) {
    throw new Error('size 必须是类似 1024x1024 的宽高字符串');
  }
  const [width, height] = size
    .toLowerCase()
    .split('x')
    .map((item: string) => Number(item));
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error('size width and height must be numbers');
  }
  if (width % 16 !== 0 || height % 16 !== 0) {
    throw new Error('size 的宽和高都必须是 16 的倍数');
  }
  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  const totalPixels = width * height;
  if (longEdge / shortEdge > 3) {
    throw new Error('size 长短边比例不能超过 3:1');
  }
  if (totalPixels < 655360) {
    throw new Error('size 总像素数不能低于允许范围');
  }
}

function normalizeImageArray(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((item) => cleanText(item)).filter(Boolean);
  }
  return [cleanText(value)].filter(Boolean);
}

function getSizing({
  ratio,
  roundedWidth,
  roundedHeight,
}: {
  ratio: string;
  roundedWidth?: number | null;
  roundedHeight?: number | null;
}) {
  const hasExplicitWidth = Number.isFinite(roundedWidth) && (roundedWidth || 0) > 0;
  const hasExplicitHeight = Number.isFinite(roundedHeight) && (roundedHeight || 0) > 0;
  const hasExplicitSize = hasExplicitWidth && hasExplicitHeight;
  const aspectRatio = ratio && ratio !== 'auto' ? ratio : undefined;

  if (hasExplicitSize) {
    const width = roundedWidth || 0;
    const height = roundedHeight || 0;
    return {
      size: `${width}x${height}`,
      aspect_ratio: undefined,
      sizeSource: 'dimensions',
    };
  }

  const size = getSizeFromRatio(ratio);
  return {
    size,
    aspect_ratio: size ? undefined : aspectRatio,
    sizeSource: aspectRatio ? 'ratio' : 'auto',
  };
}

export function normalizeImageGenerationRequest(request: ImageGenerationRequest = {}): ImagePayload {
  const rawPrompt = normalizeTextInput(request.prompt);
  const model = cleanText(request.model);
  const requestedRatio = cleanText(request.ratio || 'auto') || 'auto';
  const requestedWidth = roundToNearest16(request.width);
  const requestedHeight = roundToNearest16(request.height);
  const hasRequestedSize = Boolean(requestedWidth && requestedHeight);
  const canUsePromptSizing = !hasRequestedSize && requestedRatio === 'auto';
  const promptSizing: PromptImageSizing = canUsePromptSizing
    ? parsePromptImageSizing(rawPrompt)
    : { prompt: rawPrompt };
  const prompt = promptSizing.prompt || rawPrompt;
  const ratio = canUsePromptSizing && promptSizing.ratio ? promptSizing.ratio : requestedRatio;
  const roundedWidth = hasRequestedSize ? requestedWidth : promptSizing.width;
  const roundedHeight = hasRequestedSize ? requestedHeight : promptSizing.height;
  const sizing = getSizing({ ratio, roundedWidth, roundedHeight });
  const size = sizing.size;
  const quality = cleanText(request.quality);
  const resolution = normalizeImageResolution(
    request.resolution || request.outputResolution || request.output_resolution,
  );
  const outputFormat = cleanText(request.output_format || request.outputFormat);
  const n = request.n === undefined || request.n === null || request.n === '' ? 1 : parseInteger(request.n);
  const imageTaskMode = cleanText(request.imageTaskMode).toLowerCase();
  const background = cleanText(request.background).toLowerCase();
  const upscaleMode = cleanText(request.upscaleMode).toLowerCase();
  const upscaleScale = cleanText(request.upscaleScale).toLowerCase();
  const hasLayerCount = request.layerCount !== undefined && request.layerCount !== null && request.layerCount !== '';
  const layerCount = hasLayerCount ? parseInteger(request.layerCount) : undefined;
  const multiViewPreset = cleanText(request.multiViewPreset).toLowerCase();
  const sceneSwapMode = cleanText(request.sceneSwapMode).toLowerCase();
  const faceEditMode = cleanText(request.faceEditMode).toLowerCase();
  const expressionPreset = cleanText(request.expressionPreset).slice(0, 120);
  const relightConfig = normalizeRelightConfig(request.relightConfig);

  if (!prompt) throw new Error('缺少提示词 prompt');
  if (quality && !ALLOWED_QUALITY.has(quality)) throw new Error('quality 仅支持 low、medium、high、auto');
  if ((request.resolution || request.outputResolution || request.output_resolution) && !resolution) {
    throw new Error('resolution 仅支持 auto、512px、1k、2k、4k、8k');
  }
  if (outputFormat && !ALLOWED_FORMAT.has(outputFormat)) throw new Error('output_format 仅支持 png、jpeg、webp');
  if (n === null || n <= 0) throw new Error('n 必须是正整数');
  if (imageTaskMode && !ALLOWED_IMAGE_TASK_MODE.has(imageTaskMode as ImageTaskMode)) {
    throw new Error('imageTaskMode 不在允许范围内');
  }
  if (background && !ALLOWED_BACKGROUND.has(background as ImageBackground)) {
    throw new Error('background 仅支持 auto、opaque、transparent');
  }
  if (upscaleMode && !ALLOWED_UPSCALE_MODE.has(upscaleMode as ImageUpscaleMode)) {
    throw new Error('upscaleMode 仅支持 faithful、creative');
  }
  if (upscaleScale && !ALLOWED_UPSCALE_SCALE.has(upscaleScale as ImageUpscaleScale)) {
    throw new Error('upscaleScale 仅支持 2x、4x');
  }
  if (hasLayerCount && (layerCount === null || layerCount === undefined || layerCount < 2 || layerCount > 6)) {
    throw new Error('layerCount 必须是 2 到 6 之间的整数');
  }
  if (multiViewPreset && !ALLOWED_MULTI_VIEW_PRESET.has(multiViewPreset as ImageMultiViewPreset)) {
    throw new Error('multiViewPreset 仅支持 three-view、turnaround、multi-angle');
  }
  if (sceneSwapMode && !ALLOWED_SCENE_SWAP_MODE.has(sceneSwapMode as ImageSceneSwapMode)) {
    throw new Error('sceneSwapMode 仅支持 replace-bg、ecommerce-studio、virtual-tryon');
  }
  if (faceEditMode && !ALLOWED_FACE_EDIT_MODE.has(faceEditMode as ImageFaceEditMode)) {
    throw new Error('faceEditMode 仅支持 face-swap、expression');
  }
  validateSize(size);

  return {
    model,
    prompt,
    ratio,
    width: roundedWidth || undefined,
    height: roundedHeight || undefined,
    size,
    aspect_ratio: sizing.aspect_ratio,
    sizeSource: sizing.sizeSource,
    quality: quality || undefined,
    resolution: resolution && resolution !== 'auto' ? resolution : undefined,
    n,
    output_format: outputFormat || undefined,
    ...(imageTaskMode ? { imageTaskMode: imageTaskMode as ImageTaskMode } : {}),
    ...(background ? { background: background as ImageBackground } : {}),
    ...(upscaleMode ? { upscaleMode: upscaleMode as ImageUpscaleMode } : {}),
    ...(upscaleScale ? { upscaleScale: upscaleScale as ImageUpscaleScale } : {}),
    ...(layerCount !== undefined && layerCount !== null ? { layerCount } : {}),
    ...(multiViewPreset ? { multiViewPreset: multiViewPreset as ImageMultiViewPreset } : {}),
    ...(sceneSwapMode ? { sceneSwapMode: sceneSwapMode as ImageSceneSwapMode } : {}),
    ...(faceEditMode ? { faceEditMode: faceEditMode as ImageFaceEditMode } : {}),
    ...(expressionPreset ? { expressionPreset } : {}),
    ...(relightConfig ? { relightConfig } : {}),
    image: normalizeImageArray(request.image || request.referenceImages || request.reference),
    mask: cleanText(request.mask),
  };
}

function getImageOperation(request: ImagePayload): 'edit' | 'generate' {
  return request.image?.length || request.mask ? 'edit' : 'generate';
}

function endpointSupportsImageOperation(model: ProjectModel, operation: 'edit' | 'generate'): boolean {
  if (operation === 'generate') return true;
  if (model.endpointMode === 'custom') {
    const endpoint = cleanText(model.customEndpoint).toLowerCase();
    return (
      endpoint.includes('/chat/completions') ||
      endpoint.includes('/images/edits') ||
      endpoint.includes(':generatecontent')
    );
  }
  return (
    model.endpointCategory === 'image' ||
    model.endpointCategory === 'image-edit' ||
    model.endpointCategory === 'chat' ||
    model.endpointCategory === 'gemini-generate-content'
  );
}

export function resolveImageGenerationModel(request: ImagePayload, runtimeConfig: ImageRuntimeConfig = {}): string {
  const requestedModel = cleanText(request.model);
  if (requestedModel) {
    const configuredModel = findProjectModel(runtimeConfig.projectModels || [], requestedModel);
    if (configuredModel?.configured && configuredModel.type === 'image') {
      return resolveImageResolutionModel(
        configuredModel.modelId,
        request.resolution,
        runtimeConfig.projectModels || [],
      );
    }
    return resolveImageResolutionModel(requestedModel, request.resolution, runtimeConfig.projectModels || []);
  }

  const operation = getImageOperation(request);
  const candidates = normalizeProjectModels(runtimeConfig.projectModels || [])
    .filter((model) => model.configured && model.enabled !== false && model.type === 'image')
    .filter((model) => endpointSupportsImageOperation(model, operation));

  if (candidates.length === 1) {
    return candidates[0].modelId;
  }

  if (candidates.length === 0) {
    throw new ValidationError(
      'IMAGE_MODEL_UNAVAILABLE',
      `No configured image model is available for ${operation === 'edit' ? 'image editing' : 'image generation'}.`,
      { operation, candidates: [] },
    );
  }

  const candidateSummary = candidates.map((model) => model.modelId).join(', ');
  throw new ValidationError(
    'IMAGE_MODEL_AMBIGUOUS',
    `Multiple image models are available for ${operation === 'edit' ? 'image editing' : 'image generation'}; please specify one: ${candidateSummary}`,
    {
      operation,
      candidates: candidates.map((model) => ({
        model: model.modelId,
        endpointMode: model.endpointMode,
        endpointCategory: model.endpointCategory,
        customEndpoint: model.customEndpoint,
      })),
    },
  );
}
