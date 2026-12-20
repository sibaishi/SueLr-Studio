import { ProviderError } from '../../app/errors/index.ts';
import { runImageGeneration } from '../../platform/ai/image-service.ts';
import { createLogger } from '../../platform/logging/logger.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import { settingsService } from '../settings/settings.service.ts';
import type { PlainObject } from '../types.ts';
import {
  type ExtractControlInput,
  extractControlMap,
  type SplitGridInput,
  type StitchInput,
  splitGridImage,
  stitchImages,
} from './image-ops.ts';

const logger = createLogger({ module: 'images-service' });

interface ImagesSettingsServiceLike {
  buildRuntimeConfig(apiConfig?: PlainObject, scope?: RequestScope): PlainObject;
}

interface ImagesServiceDependencies {
  settingsService?: ImagesSettingsServiceLike;
  runImageGeneration?: typeof runImageGeneration;
}

export interface ImagesGenerateOptions {
  signal?: AbortSignal;
  scope?: RequestScope;
}

function asPlainObject(value: unknown): PlainObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as PlainObject) : {};
}

function getErrorInfo(error: unknown): { code?: unknown; message?: unknown; status?: unknown } {
  return error && typeof error === 'object' ? (error as { code?: unknown; message?: unknown; status?: unknown }) : {};
}

export class ImagesService {
  settingsService: ImagesSettingsServiceLike;
  runImageGeneration: typeof runImageGeneration;

  constructor(dependencies: ImagesServiceDependencies = {}) {
    this.settingsService = dependencies.settingsService || settingsService;
    this.runImageGeneration = dependencies.runImageGeneration || runImageGeneration;
  }

  async generate(body: unknown, options: ImagesGenerateOptions = {}) {
    try {
      const payload = asPlainObject(body);
      const apiConfig = asPlainObject(payload.apiConfig);
      const runtimeConfig = this.settingsService.buildRuntimeConfig(apiConfig, options.scope);
      const bodySignal = payload.signal instanceof AbortSignal ? payload.signal : undefined;
      return await this.runImageGeneration(payload, {
        ...runtimeConfig,
        abortSignal: options.signal || bodySignal,
        scope: options.scope,
      });
    } catch (error: unknown) {
      const errorInfo = getErrorInfo(error);
      logger.error('image generation failed', { code: errorInfo.code, message: errorInfo.message });
      throw errorInfo.status
        ? error
        : new ProviderError('IMAGE_GENERATION_FAILED', error instanceof Error ? error.message : '图片生成失败');
    }
  }

  async splitGrid(body: SplitGridInput, options: ImagesGenerateOptions = {}) {
    return splitGridImage(body, { scope: options.scope });
  }

  async stitch(body: StitchInput, options: ImagesGenerateOptions = {}) {
    return stitchImages(body, { scope: options.scope });
  }

  async extractControl(body: ExtractControlInput, options: ImagesGenerateOptions = {}) {
    return extractControlMap(body, { scope: options.scope });
  }
}

export const imagesService = new ImagesService();
