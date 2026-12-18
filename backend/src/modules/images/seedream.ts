import { openAsBlob } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { ProviderError, ValidationError } from '../../app/errors/index.ts';
import { successEnvelope } from '../../app/http/envelope.ts';
import { createRequestAbortSignal } from '../../app/http/request-abort.ts';
import { zodValidator } from '../../app/middleware/zod-validator.ts';
import { persistImageBuffer } from '../../engine/helpers/downloadRemoteImageFile.ts';
import { findProjectModel } from '../../engine/helpers/projectModels.ts';
import {
  buildSeedreamBody,
  buildSeedreamRequest,
  maxImageBytes,
  maxImageCount,
  seedreamModel as modelId,
  seedreamRatio as ratio,
  seedreamPrompt,
  seedreamRatioFromPixels,
  seedreamSize,
} from '../../platform/ai/image/seedream.ts';
import { requestImageApi } from '../../platform/ai/image/shared.ts';
import { createDefaultRequestScope, type RequestScope } from '../../platform/runtime/request-scope.ts';
import { settingsService } from '../settings/settings.service.ts';

const inputSchema = z
  .strictObject({
    model: z.literal(modelId, 'model 必须为 seedream-5.5'),
    prompt: seedreamPrompt,
    n: z.union([z.literal(1), z.literal('1')], 'n 只能为 1').optional(),
    size: z
      .union([
        seedreamSize,
        z
          .string()
          .trim()
          .max(64)
          .regex(/^[1-9]\d*x[1-9]\d*$/i),
      ])
      .optional(),
    ratio: ratio.optional(),
    aspect_ratio: ratio.optional(),
    quality: z.enum(['auto', 'standard', 'low', 'medium', 'high']).optional(),
    response_format: z.enum(['b64_json', 'url']).default('b64_json'),
    configId: z.string().trim().min(1).max(120).optional(),
  })
  .refine((input) => [input.size?.match(/x/i), input.ratio, input.aspect_ratio].filter(Boolean).length <= 1, {
    message: '像素尺寸、ratio、aspect_ratio 最多传一个',
  });
const validateInput = zodValidator(inputSchema);
const responseSchema = z.object({
  data: z.tuple([z.object({ b64_json: z.string().min(1) })]).rest(z.unknown()),
});
type Input = z.infer<typeof inputSchema>;
type UploadedImage = { fieldname: string; path: string };
type ScopedRequest = Request & { scope?: RequestScope };

const imageMimes = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const;
const upload = multer({
  dest: tmpdir(),
  // Multer reports a limit at the boundary, so permit the inclusive maximum.
  limits: { fileSize: maxImageBytes + 1, files: maxImageCount, fields: 9, fieldSize: 16 * 1024 },
  fileFilter(_req: Request, file: Express.Multer.File, callback: multer.FileFilterCallback) {
    if (file.fieldname === 'image' || file.fieldname === 'image[]') {
      callback(null, true);
    } else {
      callback(new ValidationError('SEEDREAM_UPLOAD_INVALID', '参考图文件字段仅支持 image 或 image[]'));
    }
  },
}).any();

function readUpload(req: Request, res: Response, next: NextFunction) {
  if (!req.is('multipart/form-data')) {
    next();
    return;
  }
  upload(req, res, (error?: unknown) => {
    if (!error) {
      next();
      return;
    }
    const detail = typeof error === 'object' ? (error as { code?: string; message?: string }) : {};
    const message =
      detail.code === 'LIMIT_FILE_SIZE'
        ? '每张参考图最多 20 MiB'
        : detail.code === 'LIMIT_FILE_COUNT'
          ? '最多上传 10 张参考图'
          : detail.message || '参考图上传失败';
    next(new ValidationError('SEEDREAM_UPLOAD_INVALID', message));
  });
}

function imageMime(format?: string): string | undefined {
  return Object.entries(imageMimes).find(([key]) => key === format)?.[1];
}

async function readReferences(files: UploadedImage[]) {
  const images: Blob[] = [];
  for (const [index, file] of files.entries()) {
    let mime: string | undefined;
    try {
      const image = sharp(file.path, { failOn: 'warning' });
      mime = imageMime((await image.metadata()).format);
      if (mime) await image.stats();
    } catch {
      mime = undefined;
    }
    if (!mime) {
      throw new ValidationError('SEEDREAM_UPLOAD_INVALID', `第 ${index + 1} 张参考图必须是可解码的 PNG、JPEG 或 WebP`);
    }
    const blob = await openAsBlob(file.path, { type: mime });
    images.push(blob);
  }
  return images;
}

async function generate(input: Input, files: UploadedImage[], req: ScopedRequest, signal: AbortSignal) {
  const pixels = input.size && /x/i.test(input.size) ? input.size : undefined;
  const body = buildSeedreamBody(
    input.prompt,
    pixels ? seedreamRatioFromPixels(pixels) : (input.ratio ?? input.aspect_ratio ?? '1:1'),
    pixels ? undefined : input.size,
  );
  const { apiKey, baseUrl, configId, configs, projectModels, providerConfig } = settingsService.buildRuntimeConfig(
    { configId: input.configId },
    req.scope,
  );
  const model = findProjectModel(projectModels, modelId);
  if (
    !apiKey ||
    !model?.configured ||
    !model.enabled ||
    model.type !== 'image' ||
    !configs.some((config: { id: string }) => config.id === configId) ||
    (input.configId && configId !== input.configId)
  ) {
    throw new ValidationError('SEEDREAM_MODEL_UNAVAILABLE', '请在已启用的连接中配置 Seedream 5.5 图片模型');
  }
  const endpoint =
    model.endpointMode === 'custom'
      ? model.customEndpoint
      : files.length
        ? providerConfig.imageEditEndpoint
        : providerConfig.imageEndpoint;
  const upstream = buildSeedreamRequest(
    { apiKey, baseUrl, providerConfig, endpoint },
    body,
    await readReferences(files),
  );

  let data: unknown;
  try {
    data = await requestImageApi(
      upstream.url,
      upstream.options,
      providerConfig.imageTimeoutMs,
      signal,
      undefined,
      'Seedream 5.5',
    );
  } catch (error) {
    throw new ProviderError(
      'SEEDREAM_REQUEST_FAILED',
      error instanceof Error ? error.message : 'Seedream 5.5 请求失败',
    );
  }
  const recovered = z
    .object({
      recoveredFromPartialResponse: z.literal(true),
      outputs: z.array(z.string()),
    })
    .safeParse(data);
  const recoveredImage = recovered.success
    ? recovered.data.outputs.find((image) => image.startsWith('data:image/'))
    : undefined;
  const parsed = responseSchema.safeParse(
    recoveredImage ? { data: [{ b64_json: recoveredImage.split(',')[1] }] } : data,
  );
  if (!parsed.success) throw new ProviderError('SEEDREAM_INVALID_RESPONSE', '上游未返回 data[0].b64_json');
  const base64 = parsed.data.data[0].b64_json;
  const buffer = Buffer.from(base64, 'base64');
  const metadata = await sharp(buffer)
    .metadata()
    .catch(() => null);
  const mime = imageMime(metadata?.format);
  if (!mime)
    throw new ProviderError('SEEDREAM_INVALID_RESPONSE', '上游返回的 Base64 不是有效的 PNG、JPEG 或 WebP 图片');
  signal.throwIfAborted();
  const url = persistImageBuffer(buffer, mime, req.scope ?? createDefaultRequestScope());
  return input.response_format === 'url' ? { images: [url] } : { images: [url], b64_json: base64 };
}

export const seedreamImageRoute: RequestHandler[] = [
  readUpload,
  async (req: ScopedRequest, res: Response) => {
    const files: UploadedImage[] = Array.isArray(req.files) ? req.files : [];
    try {
      const multipart = req.is('multipart/form-data');
      if (!multipart && !req.is('application/json')) {
        throw new ValidationError('VALIDATION_ERROR', '文生图使用 JSON，图生图使用 multipart/form-data');
      }
      if (multipart && files.length === 0) {
        throw new ValidationError('SEEDREAM_UPLOAD_INVALID', '图生图需要至少 1 张参考图');
      }
      const input = validateInput(req.body);
      const signal = createRequestAbortSignal(req, res);
      const result = await generate(input, files, req, signal);
      if (!signal.aborted) res.json(successEnvelope(result));
    } finally {
      await Promise.allSettled(files.map((file) => unlink(file.path)));
    }
  },
];
