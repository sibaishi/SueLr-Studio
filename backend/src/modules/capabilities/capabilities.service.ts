import { ProviderError, ValidationError } from '../../app/errors/index.ts';
import { cleanModelText } from '../../engine/nodes/cleanModelText.ts';
import { transcribeMedia } from '../../platform/ai/audio-transcription.ts';
import { runChatCompletion } from '../../platform/ai/chat-service.ts';
import { findProjectModel, normalizeProjectModels } from '../../platform/ai/project-models.ts';
import { resolveRuntimeApiConfig } from '../../platform/ai/runtime-config.ts';
import { buildVideoGenerationPayload } from '../../platform/ai/video/payload.ts';
import type { VideoMessage, VideoProviderConfig } from '../../platform/ai/video/types.ts';
import { executeVideoGeneration, pollVideoTask, submitVideoGeneration } from '../../platform/ai/video-service.ts';
import { createLogger } from '../../platform/logging/logger.ts';
import { getRuntimeCapabilities } from '../../platform/runtime/index.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import { parseUploadedDocument } from '../../platform/web/document-parser.ts';
import { fetchReadableUrl } from '../../platform/web/url-reader.ts';
import { webSearchClient } from '../../platform/web/web-search.ts';
import { type ImagesGenerateOptions, imagesService } from '../images/images.service.ts';
import { settingsService } from '../settings/settings.service.ts';
import type { PlainObject } from '../types.ts';
import type { PromptOptimizeAction, PromptOptimizeTargetMode, PromptVariationDimension } from './text-tools.schema.ts';

const logger = createLogger({ module: 'capabilities-service' });

interface CapabilitiesRuntimeConfig {
  apiKey?: string;
  baseUrl: string;
  providerConfig?: PlainObject;
  projectModels?: unknown[];
  [key: string]: unknown;
}

interface CapabilitiesSettingsServiceLike {
  buildRuntimeConfig(apiConfig?: PlainObject, scope?: RequestScope): CapabilitiesRuntimeConfig;
}

interface CapabilitiesImagesServiceLike {
  generate(body: unknown, options?: ImagesGenerateOptions): Promise<unknown>;
}

interface CapabilitiesServiceDependencies {
  settingsService?: CapabilitiesSettingsServiceLike;
  imagesService?: CapabilitiesImagesServiceLike;
}

export interface CapabilitiesOptions {
  scope?: RequestScope;
  signal?: AbortSignal;
}

function asPlainObject(value: unknown): PlainObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as PlainObject) : {};
}

function getOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function getOptionalArray(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

function getErrorInfo(error: unknown): { code?: unknown; message?: unknown; status?: unknown } {
  return error && typeof error === 'object' ? (error as { code?: unknown; message?: unknown; status?: unknown }) : {};
}

function getTargetModelHint(targetModel: string): string {
  const normalized = targetModel.trim().toLowerCase();
  if (!normalized) return '';
  if (normalized.includes('seedance')) {
    return '目标模型为 Seedance 视频模型：注重连贯的时间轴叙事、清晰的主体动作与自然镜头调度，描述具体且画面感强。';
  }
  if (normalized.includes('kling') || normalized.includes('可灵')) {
    return '目标模型为 Kling（可灵）视频模型：突出主体运动轨迹、运镜方式、物理真实感与光影氛围。';
  }
  if (normalized.includes('wan') || normalized.includes('通义万相')) {
    return '目标模型为 Wan（通义万相）：强调场景空间细节、镜头语言、风格统一与顺滑动态衔接。';
  }
  if (normalized.includes('veo') || normalized.includes('sora') || normalized.includes('runway')) {
    return `目标模型为 ${targetModel}：强调整体电影质感、自然光影变化、镜头运动节奏与环境氛围。`;
  }
  if (normalized.includes('midjourney') || normalized === 'mj' || normalized.includes('mj-')) {
    return '目标模型为 Midjourney：使用凝练、高信息密度的视觉短语描述主体、构图、光线、材质与艺术风格，避免冗长说明性句子。';
  }
  if (normalized.includes('flux')) {
    return '目标模型为 Flux：使用清晰准确的自然语言描述主体姿态、构图景深、材质细节、光线方向及画面中的文字（如有）。';
  }
  if (
    normalized.includes('nano') ||
    normalized.includes('banana') ||
    normalized.includes('gemini') ||
    normalized.includes('gpt') ||
    normalized.includes('seedream')
  ) {
    return `目标模型为 ${targetModel}：使用自然、结构清晰的画面描述语言，精准交代主体特征、环境构图、光线色调与风格质感。`;
  }
  return `目标模型为 ${targetModel}：请结合该模型特点，使提示词表达清晰、准确、易于遵循。`;
}

export function buildPromptOptimizationSystemPrompt(
  targetMode: PromptOptimizeTargetMode,
  action: PromptOptimizeAction,
  targetModel = '',
): string {
  const modeGuidance: Record<PromptOptimizeTargetMode, string> = {
    image: '这是一条用于 AI 图像生成的提示词。请重点打磨画面主体、细节特征、构图视角、光影氛围、色彩风格与渲染质感。',
    video:
      '这是一条用于 AI 视频生成的提示词。请重点打磨动态主体动作、镜头运镜（推/拉/摇/移/跟拍）、场景连续变化、光影氛围与节奏感。',
    chat: '这是一条用于 AI 文本对话的提示词。请重点打磨任务目标、背景角色、关键要求与期望输出格式，使指令清晰无歧义。',
  };

  const actionGuidance: Record<PromptOptimizeAction, string> = {
    enhance:
      '执行「润色扩写」：忠实保留用户原有核心意图，补充专业且具体的细节表达；保持与用户原输入相同的主要语言（中文输入输出中文，英文输入输出英文）。',
    'translate-en': '执行「优化并翻译为英文」：将原提示词转化为地道、专业、自然流畅的英文提示词，补足必要的表达细节。',
    'translate-zh':
      '执行「优化并翻译为中文」：将原提示词转化为自然、精准、富有画面感与专业度的中文提示词，补足必要的表达细节。',
    cinematic:
      '执行「电影感强化」：注入专业电影摄影与导演语言（景别、机位、运镜、布光、色彩分级、景深与氛围情绪）；保持与用户原输入相同的主要语言。',
    concise:
      '执行「精简提炼」：删除冗余修饰与重复表达，仅保留最核心、最有效的主体、动作与风格指令，使提示词短小精悍；保持与用户原输入相同的主要语言。',
  };

  const modelHint = getTargetModelHint(targetModel);
  const parts = [
    '你是专业的多模态 AI 提示词优化专家。',
    modeGuidance[targetMode],
    actionGuidance[action],
    ...(modelHint ? [modelHint] : []),
    '严格要求：只直接输出优化后的最终提示词正文。不要添加引号、标题、说明、分析或任何前后引导语。',
  ];
  return parts.join('\n');
}

export interface PromptVariationItem {
  title: string;
  prompt: string;
}

const MAX_DOCUMENT_DECODED_BYTES = 15 * 1024 * 1024;

function buildPromptVariationsSystemPrompt(
  targetMode: PromptOptimizeTargetMode,
  count: number,
  dimension: PromptVariationDimension,
): string {
  const modeGuidance: Record<PromptOptimizeTargetMode, string> = {
    image: '目标用途为 AI 图像生成，每条变体都应是画面感强、细节完整、可直接出图的提示词。',
    video: '目标用途为 AI 视频生成，每条变体都应包含清晰的主体动作、镜头运镜与场景动态。',
    chat: '目标用途为 AI 文本/创意生成，每条变体都应给出切入角度不同、可直接执行的完整指令。',
  };

  const dimensionGuidance: Record<PromptVariationDimension, string> = {
    mixed:
      '变化维度为「综合多维变体」：分别从机位视角、光影情绪、景别运镜与视觉风格四个方向拉开差异，确保每条变体鲜明互补。',
    angle:
      '变化维度为「机位与视角」：围绕同一核心主体，变换不同拍摄视角（如低角度仰拍、高角度俯拍、极广角、过肩/侧面构图、微距特写等）。',
    mood: '变化维度为「光影与情绪氛围」：围绕同一核心主体，变换不同光线色调与情绪基调（如黄金时刻暖光、雨夜冷色霓虹、柔和晨雾、戏剧性高对比明暗等）。',
    shot: '变化维度为「景别与运镜」：围绕同一核心主体，变换景别与镜头调度（如大远景建立镜头、中景跟拍、人物特写慢推、环绕航拍等）。',
    style:
      '变化维度为「艺术与视觉风格」：围绕同一核心主体，变换不同的艺术媒介或电影风格（如写实电影胶片、概念原画、东方国风、动画剧场版、极简商业棚拍等）。',
  };

  return [
    '你是资深的多模态 AI 提示词变体策划专家。',
    modeGuidance[targetMode],
    dimensionGuidance[dimension],
    `请严格基于用户的原始提示词，生成 ${count} 个差异明显、高质量、可直接使用的提示词变体，保持核心主体意图并与用户输入的主要语言一致。`,
    '严格输出纯 JSON 数组，不要输出任何额外说明或前后缀，结构如下：',
    '[{"title":"简短中文变体标题（4-10字）","prompt":"完整可直接使用的提示词正文"}]',
  ].join('\n');
}

function normalizeVariationEntries(rawList: unknown[], expectedCount: number): PromptVariationItem[] {
  const variations: PromptVariationItem[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (variations.length >= expectedCount) break;

    let title = '';
    let prompt = '';

    if (typeof item === 'string') {
      prompt = item.trim();
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const record = item as Record<string, unknown>;
      title = String(record.title ?? record.name ?? record.label ?? '').trim();
      prompt = String(record.prompt ?? record.text ?? record.content ?? '').trim();
    }

    if (!prompt || seen.has(prompt)) continue;
    seen.add(prompt);
    variations.push({
      title: title || `变体 ${variations.length + 1}`,
      prompt,
    });
  }

  return variations;
}

function tryParseVariationsJson(candidate: string, expectedCount: number): PromptVariationItem[] | null {
  try {
    const parsed: unknown = JSON.parse(candidate);
    if (Array.isArray(parsed)) {
      const normalized = normalizeVariationEntries(parsed, expectedCount);
      return normalized.length > 0 ? normalized : null;
    }
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      const list = record.variations ?? record.items ?? record.prompts;
      if (Array.isArray(list)) {
        const normalized = normalizeVariationEntries(list, expectedCount);
        return normalized.length > 0 ? normalized : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function parsePromptVariationsOutput(rawText: string, expectedCount: number): PromptVariationItem[] {
  const cleaned = cleanModelText(rawText, { stripCodeFences: false }).trim();
  if (!cleaned) return [];

  const unfenced = cleaned
    .replace(/^```(?:json)?\s*\r?\n?/i, '')
    .replace(/\r?\n?```\s*$/, '')
    .trim();

  const direct = tryParseVariationsJson(unfenced, expectedCount);
  if (direct) return direct;

  const firstBracket = unfenced.indexOf('[');
  const lastBracket = unfenced.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    const sliced = tryParseVariationsJson(unfenced.slice(firstBracket, lastBracket + 1), expectedCount);
    if (sliced) return sliced;
  }

  // Fallback parser for numbered or bulleted list responses
  const blocks = unfenced
    .replace(/\r\n?/g, '\n')
    .split(/(?:^|\n)\s*(?:\d+[.)、]|[-*•])\s+/)
    .map((block) => block.trim())
    .filter(Boolean);

  const candidates =
    blocks.length >= 2
      ? blocks
      : unfenced
          .replace(/\r\n?/g, '\n')
          .split(/\n{2,}/)
          .map((block) => block.trim())
          .filter(Boolean);

  const variations: PromptVariationItem[] = [];
  const seen = new Set<string>();

  for (const rawBlock of candidates) {
    if (variations.length >= expectedCount) break;
    const block = rawBlock.replace(/^\*{1,2}([^*\n]+)\*{1,2}/, '$1').trim();
    if (!block) continue;

    let title = '';
    let prompt = block;

    const colonMatch = block.match(/^([^：:\n]{2,24})[：:]\s*([\s\S]+)$/);
    if (colonMatch) {
      title = colonMatch[1].replace(/^["'「【\s]+|["'」】\s]+$/g, '').trim();
      prompt = colonMatch[2].trim();
    }

    if (!prompt || seen.has(prompt)) continue;
    seen.add(prompt);
    variations.push({
      title: title || `变体 ${variations.length + 1}`,
      prompt,
    });
  }

  return variations;
}

function extractRuntimeOverrides(payload: PlainObject): PlainObject {
  const overrides: PlainObject = {
    ...asPlainObject(payload.config),
    ...asPlainObject(payload.apiConfig),
  };
  const configId = getOptionalString(payload.configId);
  const apiKey = getOptionalString(payload.apiKey);
  const baseUrl = getOptionalString(payload.baseUrl);
  if (configId) overrides.configId = configId;
  if (apiKey) overrides.apiKey = apiKey;
  if (baseUrl) overrides.baseUrl = baseUrl;
  if (payload.providerConfig && typeof payload.providerConfig === 'object' && !Array.isArray(payload.providerConfig)) {
    overrides.providerConfig = payload.providerConfig;
  }
  return overrides;
}

function selectOptimizationChatTarget(
  baseRuntime: CapabilitiesRuntimeConfig,
  requestedModel: string,
): ReturnType<typeof resolveRuntimeApiConfig> {
  const configs = Array.isArray(baseRuntime.configs) ? (baseRuntime.configs as PlainObject[]) : [];
  const trimmedRequested = requestedModel.trim();

  if (trimmedRequested) {
    if (trimmedRequested.includes('::')) {
      return resolveRuntimeApiConfig({}, baseRuntime, trimmedRequested);
    }
    const activeMatch = findProjectModel(baseRuntime.projectModels, trimmedRequested);
    if (activeMatch?.configured) {
      return resolveRuntimeApiConfig({}, baseRuntime, trimmedRequested);
    }
    for (const cfg of configs) {
      const cfgId = getOptionalString(cfg.id);
      if (!cfgId) continue;
      const cfgMatch = findProjectModel(cfg.projectModels, trimmedRequested);
      if (cfgMatch?.configured) {
        return resolveRuntimeApiConfig({}, baseRuntime, `${cfgId}::${cfgMatch.modelId}`);
      }
    }
    return resolveRuntimeApiConfig({}, baseRuntime, trimmedRequested);
  }

  const activeChatModel = normalizeProjectModels(baseRuntime.projectModels).find(
    (item) => item.configured && item.type === 'chat',
  );
  if (activeChatModel) {
    return resolveRuntimeApiConfig({}, baseRuntime, activeChatModel.modelId);
  }

  for (const cfg of configs) {
    const cfgId = getOptionalString(cfg.id);
    if (!cfgId || cfg.enabled === false) continue;
    const chatModel = normalizeProjectModels(cfg.projectModels).find((item) => item.configured && item.type === 'chat');
    if (chatModel && getOptionalString(cfg.apiKey)) {
      return resolveRuntimeApiConfig({}, baseRuntime, `${cfgId}::${chatModel.modelId}`);
    }
  }

  for (const cfg of configs) {
    const cfgId = getOptionalString(cfg.id);
    if (!cfgId || cfg.enabled === false) continue;
    const chatModel = normalizeProjectModels(cfg.projectModels).find((item) => item.configured && item.type === 'chat');
    if (chatModel) {
      return resolveRuntimeApiConfig({}, baseRuntime, `${cfgId}::${chatModel.modelId}`);
    }
  }

  throw new ValidationError(
    'CHAT_MODEL_NOT_CONFIGURED',
    '未找到可用的对话模型，请在工作室设置的「模型库」中启用至少一个对话模型',
  );
}

function extractChatResponseText(payload: unknown): string {
  const record = asPlainObject(payload);
  const choices = Array.isArray(record.choices) ? record.choices : [];
  const firstChoice = asPlainObject(choices[0]);
  const message = asPlainObject(firstChoice.message);
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .map((part) => {
        const partRecord = asPlainObject(part);
        return typeof partRecord.text === 'string' ? partRecord.text : '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

export class CapabilitiesService {
  settingsService: CapabilitiesSettingsServiceLike;
  imagesService: CapabilitiesImagesServiceLike;

  constructor(dependencies: CapabilitiesServiceDependencies = {}) {
    this.settingsService = dependencies.settingsService || settingsService;
    this.imagesService = dependencies.imagesService || imagesService;
  }

  buildRuntimeConfig(apiConfig: PlainObject = {}, scope?: RequestScope): CapabilitiesRuntimeConfig {
    return this.settingsService.buildRuntimeConfig(apiConfig || {}, scope);
  }

  getRuntimeCapabilities(_options: PlainObject = {}) {
    void _options;
    return getRuntimeCapabilities();
  }

  async chat(body: unknown, options: CapabilitiesOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const runtimeConfig = this.buildRuntimeConfig(asPlainObject(payload.apiConfig), options.scope);
      const response = await runChatCompletion({
        apiKey: runtimeConfig.apiKey,
        baseUrl: runtimeConfig.baseUrl,
        providerConfig: runtimeConfig.providerConfig,
        projectModels: runtimeConfig.projectModels,
        model: getOptionalString(payload.model),
        messages: payload.messages || [],
        tools: getOptionalArray(payload.tools),
        stream: false,
        signal: options.signal,
        scope: options.scope,
      });
      return response.json();
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      logger.error('chat capability failed', { code: errorInfo.code, message: errorInfo.message });
      throw errorInfo.status
        ? error
        : new ProviderError('CHAT_FAILED', error instanceof Error ? error.message : 'Chat failed');
    }
  }

  async chatStream(body: unknown, options: CapabilitiesOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const runtimeConfig = this.buildRuntimeConfig(asPlainObject(payload.apiConfig), options.scope);
      return await runChatCompletion({
        apiKey: runtimeConfig.apiKey,
        baseUrl: runtimeConfig.baseUrl,
        providerConfig: runtimeConfig.providerConfig,
        projectModels: runtimeConfig.projectModels,
        model: getOptionalString(payload.model),
        messages: payload.messages || [],
        tools: getOptionalArray(payload.tools),
        stream: true,
        signal: options.signal,
        scope: options.scope,
      });
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      logger.error('chat stream capability failed', { code: errorInfo.code, message: errorInfo.message });
      throw errorInfo.status
        ? error
        : new ProviderError('CHAT_STREAM_FAILED', error instanceof Error ? error.message : 'Chat stream failed');
    }
  }

  async image(body: unknown, options: ImagesGenerateOptions = {}) {
    return this.imagesService.generate(body, options);
  }

  async submitVideo(body: unknown, options: CapabilitiesOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const runtimeConfig = this.buildRuntimeConfig(asPlainObject(payload.apiConfig), options.scope);
      const imageUrls = getOptionalArray(payload.image_urls);
      const videoUrls = getOptionalArray(payload.video_urls);
      const inputAudios = getOptionalArray(payload.input_audios);
      const prompt = getOptionalString(payload.prompt) || '';
      const prepared = await buildVideoGenerationPayload(
        prompt,
        {
          prompt,
          first_frame: payload.first_frame,
          last_frame: payload.last_frame,
          image_url: payload.image_url,
          image_urls: imageUrls,
          video_url: payload.video_url,
          video_urls: videoUrls,
          input_audio: payload.input_audio,
          input_audios: inputAudios,
        },
        options.scope,
      );
      return await submitVideoGeneration({
        apiKey: runtimeConfig.apiKey,
        baseUrl: runtimeConfig.baseUrl,
        providerConfig: runtimeConfig.providerConfig as VideoProviderConfig | undefined,
        projectModels: runtimeConfig.projectModels,
        scope: options.scope,
        model: getOptionalString(payload.model),
        prompt,
        duration: payload.duration,
        aspect_ratio: getOptionalString(payload.aspect_ratio),
        resolution: getOptionalString(payload.resolution),
        watermark: typeof payload.watermark === 'boolean' ? payload.watermark : undefined,
        generate_audio: typeof payload.generate_audio === 'boolean' ? payload.generate_audio : undefined,
        first_frame: prepared.firstFrame || null,
        last_frame: prepared.lastFrame || null,
        image_url: prepared.images[0] || null,
        image_urls: prepared.images,
        video_url: prepared.videos[0] || null,
        video_urls: prepared.videos,
        input_audio: prepared.audios[0] || null,
        input_audios: prepared.audios,
        messages: getOptionalArray(payload.messages) as VideoMessage[] | undefined,
        signal: undefined,
      });
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      throw errorInfo.status
        ? error
        : new ProviderError('VIDEO_SUBMIT_FAILED', error instanceof Error ? error.message : 'Video submit failed');
    }
  }

  async video(body: unknown, options: CapabilitiesOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const runtimeConfig = this.buildRuntimeConfig(asPlainObject(payload.apiConfig), options.scope);
      const imageUrls = getOptionalArray(payload.image_urls);
      const videoUrls = getOptionalArray(payload.video_urls);
      const inputAudios = getOptionalArray(payload.input_audios);
      const bodySignal = payload.signal instanceof AbortSignal ? payload.signal : undefined;
      return await executeVideoGeneration(
        {
          model: getOptionalString(payload.model),
          prompt: payload.prompt,
          duration: payload.duration,
          aspect_ratio: getOptionalString(payload.aspect_ratio),
          resolution: getOptionalString(payload.resolution),
          watermark: typeof payload.watermark === 'boolean' ? payload.watermark : undefined,
          generate_audio: typeof payload.generate_audio === 'boolean' ? payload.generate_audio : undefined,
          first_frame: payload.first_frame,
          last_frame: payload.last_frame,
          reference: imageUrls?.length ? imageUrls : payload.image_url,
          video: videoUrls?.length ? videoUrls : payload.video_url,
          audio: inputAudios?.length ? inputAudios : payload.input_audio,
        },
        {
          ...runtimeConfig,
          providerConfig: runtimeConfig.providerConfig as VideoProviderConfig | undefined,
          scope: options.scope,
          abortSignal: bodySignal,
        },
      );
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      throw errorInfo.status
        ? error
        : new ProviderError(
            'VIDEO_GENERATE_FAILED',
            error instanceof Error ? error.message : 'Video generation failed',
          );
    }
  }

  async getVideoStatus(taskId: string, apiConfig: PlainObject = {}, options: CapabilitiesOptions = {}) {
    if (!taskId) throw new ValidationError('VALIDATION_ERROR', 'taskId 不能为空');
    try {
      const runtimeConfig = this.buildRuntimeConfig(apiConfig || {}, options.scope);
      return await pollVideoTask({
        baseUrl: runtimeConfig.baseUrl,
        apiKey: runtimeConfig.apiKey,
        providerConfig: runtimeConfig.providerConfig as VideoProviderConfig | undefined,
        taskId,
        signal: undefined,
      });
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      throw errorInfo.status
        ? error
        : new ProviderError('VIDEO_STATUS_FAILED', error instanceof Error ? error.message : 'Video status failed');
    }
  }

  async fetchUrl(body: unknown, options: CapabilitiesOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const url = getOptionalString(payload.url) || '';
      const maxChars = typeof payload.maxChars === 'number' ? payload.maxChars : undefined;
      return await fetchReadableUrl(url, {
        maxChars,
        signal: options.signal,
      });
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      logger.error('fetch url capability failed', { code: errorInfo.code, message: errorInfo.message });
      throw errorInfo.status
        ? error
        : new ProviderError('URL_FETCH_FAILED', error instanceof Error ? error.message : '网页读取失败');
    }
  }

  async webSearch(body: unknown, options: CapabilitiesOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const query = getOptionalString(payload.query) || '';
      const maxResults = typeof payload.maxResults === 'number' ? payload.maxResults : undefined;
      return await webSearchClient.search(query, {
        maxResults,
        signal: options.signal,
      });
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      logger.error('web search capability failed', { code: errorInfo.code, message: errorInfo.message });
      throw errorInfo.status
        ? error
        : new ProviderError('WEB_SEARCH_FAILED', error instanceof Error ? error.message : '在线联网检索失败');
    }
  }

  async optimizePrompt(body: unknown, options: CapabilitiesOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const originalPrompt = getOptionalString(payload.prompt) || '';
      const targetMode = (getOptionalString(payload.targetMode) || 'image') as PromptOptimizeTargetMode;
      const action = (getOptionalString(payload.action) || 'enhance') as PromptOptimizeAction;
      const targetModel = getOptionalString(payload.targetModel) || '';
      const requestedModel = getOptionalString(payload.model) || '';

      const overrides = extractRuntimeOverrides(payload);
      const baseRuntime = this.buildRuntimeConfig(overrides, options.scope);
      const resolved = selectOptimizationChatTarget(baseRuntime, requestedModel);
      const model = String(resolved.model || '').trim();
      if (!model) {
        throw new ValidationError('CHAT_MODEL_NOT_CONFIGURED', '未找到可用的对话模型');
      }
      if (!resolved.apiKey) {
        throw new ValidationError('API_KEY_REQUIRED', '未配置 API Key，请在工作室设置的「连接」中填写');
      }

      const systemPrompt = buildPromptOptimizationSystemPrompt(targetMode, action, targetModel);
      const response = await runChatCompletion({
        apiKey: resolved.apiKey,
        baseUrl: String(resolved.baseUrl || ''),
        providerConfig: resolved.providerConfig,
        projectModels: resolved.projectModels,
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: originalPrompt },
        ],
        stream: false,
        webSearch: false,
        signal: options.signal,
        scope: options.scope,
      });

      const responseJson = await response.json();
      const optimized = cleanModelText(extractChatResponseText(responseJson));
      if (!optimized) {
        throw new ProviderError('PROMPT_OPTIMIZE_FAILED', '提示词优化返回了空内容');
      }

      return {
        prompt: optimized,
        originalPrompt,
        action,
        model,
      };
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      logger.error('optimize prompt capability failed', { code: errorInfo.code, message: errorInfo.message });
      throw errorInfo.status
        ? error
        : new ProviderError('PROMPT_OPTIMIZE_FAILED', error instanceof Error ? error.message : '提示词优化失败');
    }
  }

  parseDocument(body: unknown) {
    try {
      const payload = asPlainObject(body);
      const fileName = getOptionalString(payload.fileName) || '';
      const dataBase64 = getOptionalString(payload.dataBase64) || '';
      const buffer = Buffer.from(dataBase64, 'base64');
      if (buffer.length === 0) {
        throw new ValidationError('EMPTY_DOCUMENT', '文档内容不能为空');
      }
      if (buffer.length > MAX_DOCUMENT_DECODED_BYTES) {
        throw new ValidationError('DOCUMENT_TOO_LARGE', '文档大小超过 15MB 限制');
      }
      return parseUploadedDocument({ fileName, buffer });
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      logger.error('parse document capability failed', { code: errorInfo.code, message: errorInfo.message });
      throw errorInfo.status
        ? error
        : new ProviderError('DOCUMENT_PARSE_FAILED', error instanceof Error ? error.message : '文档解析失败');
    }
  }

  async transcribeAudio(body: unknown, options: CapabilitiesOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const mediaUrl = getOptionalString(payload.mediaUrl) || '';
      const model = getOptionalString(payload.model) || undefined;
      const language = getOptionalString(payload.language) || undefined;
      const prompt = getOptionalString(payload.prompt) || undefined;

      const overrides = extractRuntimeOverrides(payload);
      const runtimeConfig = this.buildRuntimeConfig(overrides, options.scope);

      return await transcribeMedia({
        mediaUrl,
        model,
        language,
        prompt,
        config: runtimeConfig,
        scope: options.scope,
        signal: options.signal,
      });
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      logger.error('transcribe audio capability failed', { code: errorInfo.code, message: errorInfo.message });
      throw errorInfo.status
        ? error
        : new ProviderError('AUDIO_TRANSCRIPTION_FAILED', error instanceof Error ? error.message : '音视频转写失败');
    }
  }

  async promptVariations(body: unknown, options: CapabilitiesOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const originalPrompt = getOptionalString(payload.prompt) || '';
      const targetMode = (getOptionalString(payload.targetMode) || 'image') as PromptOptimizeTargetMode;
      const count = typeof payload.count === 'number' && Number.isFinite(payload.count) ? payload.count : 4;
      const dimension = (getOptionalString(payload.dimension) || 'mixed') as PromptVariationDimension;
      const requestedModel = getOptionalString(payload.model) || '';

      const overrides = extractRuntimeOverrides(payload);
      const baseRuntime = this.buildRuntimeConfig(overrides, options.scope);
      const resolved = selectOptimizationChatTarget(baseRuntime, requestedModel);
      const model = String(resolved.model || '').trim();
      if (!model) {
        throw new ValidationError('CHAT_MODEL_NOT_CONFIGURED', '未找到可用的对话模型');
      }
      if (!resolved.apiKey) {
        throw new ValidationError('API_KEY_REQUIRED', '未配置 API Key，请在工作室设置的「连接」中填写');
      }

      const systemPrompt = buildPromptVariationsSystemPrompt(targetMode, count, dimension);
      const response = await runChatCompletion({
        apiKey: resolved.apiKey,
        baseUrl: String(resolved.baseUrl || ''),
        providerConfig: resolved.providerConfig,
        projectModels: resolved.projectModels,
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: originalPrompt },
        ],
        stream: false,
        webSearch: false,
        signal: options.signal,
        scope: options.scope,
      });

      const responseJson = await response.json();
      const rawContent = extractChatResponseText(responseJson);
      const variations = parsePromptVariationsOutput(rawContent, count);
      if (variations.length === 0) {
        throw new ProviderError('PROMPT_VARIATIONS_FAILED', '提示词变体生成返回了空内容');
      }

      return {
        variations,
        model,
      };
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      logger.error('prompt variations capability failed', { code: errorInfo.code, message: errorInfo.message });
      throw errorInfo.status
        ? error
        : new ProviderError('PROMPT_VARIATIONS_FAILED', error instanceof Error ? error.message : '提示词变体生成失败');
    }
  }
}

export const capabilitiesService = new CapabilitiesService();
