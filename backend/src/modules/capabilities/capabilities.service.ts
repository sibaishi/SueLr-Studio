import { ProviderError, ValidationError } from '../../app/errors/index.ts';
import { runChatCompletion } from '../../platform/ai/chat-service.ts';
import { buildVideoGenerationPayload } from '../../platform/ai/video/payload.ts';
import type { VideoMessage, VideoProviderConfig } from '../../platform/ai/video/types.ts';
import { executeVideoGeneration, pollVideoTask, submitVideoGeneration } from '../../platform/ai/video-service.ts';
import { createLogger } from '../../platform/logging/logger.ts';
import { getRuntimeCapabilities } from '../../platform/runtime/index.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import { type ImagesGenerateOptions, imagesService } from '../images/images.service.ts';
import { settingsService } from '../settings/settings.service.ts';
import type { PlainObject } from '../types.ts';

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
}

export const capabilitiesService = new CapabilitiesService();
