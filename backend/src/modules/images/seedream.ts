import { openAsBlob } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
// @ts-expect-error Multer does not ship local type declarations in this backend package yet.
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { ProviderError, ValidationError } from '../../app/errors/index.ts';
import { successEnvelope } from '../../app/http/envelope.ts';
import { createRequestAbortSignal } from '../../app/http/request-abort.ts';
import { zodValidator } from '../../app/middleware/zod-validator.ts';
import { persistImageBuffer } from '../../engine/helpers/downloadRemoteImageFile.ts';
import { fetchWithImageTimeout, parseApiError, parseImageApiResponse } from '../../engine/helpers/imageGenShared.ts';
import { findProjectModel } from '../../engine/helpers/projectModels.ts';
import { getProviderAdapter } from '../../platform/providers/index.ts';
import { settingsService } from '../settings/settings.service.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';

const modelId = 'seedream-5.5';
const ratio = z.enum(['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3']);
const inputSchema = z
  .strictObject({
    model: z.literal(modelId, 'model 必须为 seedream-5.5'),
    prompt: z
      .string()
      .trim()
      .min(1, 'prompt 不能为空')
      .refine((value) => [...value].length <= 4000, 'prompt 最多 4000 个字符'),
    n: z.union([z.literal(1), z.literal('1')], 'n 只能为 1').optional(),
    size: z
      .string()
      .trim()
      .max(64)
      .regex(/^[1-9]\d*x[1-9]\d*$/i, 'size 必须是类似 2048x1152 的尺寸字符串')
      .optional(),
    ratio: ratio.optional(),
    aspect_ratio: ratio.optional(),
    quality: z.enum(['auto', 'standard', 'low', 'medium', 'high']).optional(),
    response_format: z.enum(['b64_json', 'url']).default('b64_json'),
    configId: z.string().trim().min(1).max(120).optional(),
  })
  .refine((input) => [input.size, input.ratio, input.aspect_ratio].filter(Boolean).length <= 1, {
    message: 'size、ratio、aspect_ratio 最多传一个',
  });
const validateInput = zodValidator(inputSchema);
const responseSchema = z.object({
  data: z.tuple([z.object({ b64_json: z.string().min(1) })]).rest(z.unknown()),
});
type Input = z.infer<typeof inputSchema>;
type UploadedImage = { fieldname: string; path: string };

const imageMimes = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const;
const maxImageBytes = 20 * 1024 * 1024;
const upload = multer({
  dest: tmpdir(),
  // Multer reports a limit at the boundary, so permit the inclusive maximum.
  limits: { fileSize: maxImageBytes + 1, files: 10, fields: 9, fieldSize: 16 * 1024 },
  fileFilter(_req: RequestLike, file: UploadedImage, callback: (error: Error | null, accept?: boolean) => void) {
    if (file.fieldname === 'image' || file.fieldname === 'image[]') {
      callback(null, true);
    } else {
      callback(new ValidationError('SEEDREAM_UPLOAD_INVALID', '参考图文件字段仅支持 image 或 image[]'));
    }
  },
}).any();

function readUpload(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
  if (!req.is('multipart/form-data')) {
    next();
    return;
  }
  upload(req, res, (error?: { code?: string; message?: string }) => {
    if (!error) {
      next();
      return;
    }
    const message =
      error.code === 'LIMIT_FILE_SIZE'
        ? '每张参考图最多 20 MiB'
        : error.code === 'LIMIT_FILE_COUNT'
          ? '最多上传 10 张参考图'
          : error.message || '参考图上传失败';
    next(new ValidationError('SEEDREAM_UPLOAD_INVALID', message));
  });
}

function resolveRatio(input: Input) {
  if (!input.size) return input.ratio ?? input.aspect_ratio ?? '1:1';
  const [width, height] = input.size.toLowerCase().split('x').map(BigInt);
  let divisor = width;
  let remainder = height;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  const parsed = ratio.safeParse(`${width / divisor}:${height / divisor}`);
  if (!parsed.success) throw new ValidationError('VALIDATION_ERROR', 'size 换算出的比例不受 Seedream 5.5 支持');
  return parsed.data;
}

function imageMime(format?: string): string | undefined {
  return Object.entries(imageMimes).find(([key]) => key === format)?.[1];
}

async function buildMultipart(body: Record<string, string>, files: UploadedImage[]) {
  const form = new FormData();
  for (const [key, value] of Object.entries(body)) form.set(key, value);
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
    form.append('image', blob, `reference-${index + 1}.${mime.split('/')[1]}`);
  }
  return form;
}

async function generate(input: Input, files: UploadedImage[], req: RequestLike, signal: AbortSignal) {
  const body = {
    model: input.model,
    prompt: input.prompt,
    ratio: resolveRatio(input),
    n: '1',
    response_format: 'b64_json',
  };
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
  const adapter = getProviderAdapter();
  const options = { apiKey, baseUrl, providerConfig, endpoint, method: 'POST' };
  const upstream = files.length
    ? adapter.buildRawRequest({ ...options, body: await buildMultipart(body, files) })
    : adapter.buildJsonRequest({ ...options, body: { ...body, n: 1 } });
  const headers = new Headers(upstream.options.headers);
  if (files.length) headers.delete('Content-Type'); // FormData supplies the multipart boundary.

  let data: unknown;
  try {
    const response = await fetchWithImageTimeout(
      upstream.url,
      { ...upstream.options, headers },
      providerConfig.imageTimeoutMs,
      signal,
      undefined,
    );
    if (!response.ok) throw new Error(`HTTP ${response.status} ${await parseApiError(response)}`);
    data = await parseImageApiResponse(response, 'Seedream 5.5', undefined);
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
  const url = persistImageBuffer(buffer, mime, req.scope);
  return input.response_format === 'url' ? { images: [url] } : { images: [url], b64_json: base64 };
}

export const seedreamImageRoute = [
  readUpload,
  async (req: RequestLike, res: ResponseLike) => {
    const files: UploadedImage[] = req.files ?? [];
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
