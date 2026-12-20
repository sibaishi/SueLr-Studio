import { z } from 'zod';
import { zodValidator } from '../../app/middleware/zod-validator.ts';

type MediaDataPrefix = `${string}/`;

const plainObjectSchema = z.record(z.string(), z.unknown(), { message: '请求体必须为对象' });

const apiConfigSchema = z
  .unknown()
  .optional()
  .transform(
    (value): Record<string, unknown> =>
      value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {},
  );

function optionalTrimmedString(maxLength = 5000) {
  return z
    .unknown()
    .optional()
    .transform((value) => (value === undefined || value === null ? '' : String(value).trim().slice(0, maxLength)));
}

function requiredTrimmedString(fieldName: string, maxLength = 5000) {
  return optionalTrimmedString(maxLength).refine((value) => value.length > 0, `${fieldName} 不能为空`);
}

function formatRange(min?: number, max?: number): string {
  if (min !== undefined && max !== undefined) return `${min} 到 ${max}`;
  if (min !== undefined) return `大于等于 ${min}`;
  if (max !== undefined) return `小于等于 ${max}`;
  return '允许范围内';
}

function boundedNumberSchema(
  fieldName: string,
  { min, max, integer = false }: { min?: number; max?: number; integer?: boolean } = {},
) {
  return z
    .unknown()
    .optional()
    .superRefine((value, ctx) => {
      if (value === undefined || value === null || value === '') return;
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 必须为数字` });
        return;
      }
      if (integer && !Number.isInteger(parsed)) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 必须为整数` });
        return;
      }
      if ((min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 必须在 ${formatRange(min, max)} 之间` });
      }
    })
    .transform((value): number | undefined => {
      if (value === undefined || value === null || value === '') return undefined;
      return Number(value);
    });
}

function optionalEnumSchema<TValue extends string>(
  fieldName: string,
  allowedValues: readonly TValue[],
  lowercase = false,
) {
  return z
    .unknown()
    .optional()
    .transform((value) => {
      if (value === undefined || value === null) return '';
      const trimmed = String(value).trim().slice(0, 80);
      return lowercase ? trimmed.toLowerCase() : trimmed;
    })
    .superRefine((value, ctx) => {
      if (value && !allowedValues.includes(value as TValue)) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 不在允许范围内` });
      }
    })
    .transform((value): TValue | undefined => (value ? (value as TValue) : undefined));
}

function getUrlLabel(allowedDataTypes: readonly MediaDataPrefix[]): string {
  if (allowedDataTypes.includes('image/')) return '图片链接格式';
  if (allowedDataTypes.includes('video/')) return '视频链接格式';
  if (allowedDataTypes.includes('audio/')) return '音频链接格式';
  return '链接格式';
}

function isValidMediaUrl(
  normalized: string,
  allowedDataTypes: readonly MediaDataPrefix[],
): { ok: boolean; tooLong?: boolean } {
  const isHttp = /^https?:\/\//i.test(normalized);
  const isApiPath = normalized.startsWith('/api/');
  const dataMatch = normalized.match(/^data:([^;]+);base64,[a-zA-Z0-9+/=\s]+$/);
  const isAllowedDataUrl = Boolean(
    dataMatch && allowedDataTypes.some((prefix) => dataMatch[1]?.toLowerCase().startsWith(prefix)),
  );
  if (!isHttp && !isApiPath && !isAllowedDataUrl) return { ok: false };
  if ((isHttp || isApiPath) && normalized.length > 2000) return { ok: false, tooLong: true };
  return { ok: true };
}

function urlOrEmptySchema(fieldName: string, allowedDataTypes: readonly MediaDataPrefix[] = []) {
  return z
    .unknown()
    .optional()
    .transform((value) => (value === undefined || value === null ? '' : String(value).trim()))
    .superRefine((normalized, ctx) => {
      if (!normalized) return;
      const check = isValidMediaUrl(normalized, allowedDataTypes);
      if (!check.ok) {
        ctx.addIssue({
          code: 'custom',
          message: check.tooLong ? `${fieldName} 过长` : `${fieldName} 不是允许的${getUrlLabel(allowedDataTypes)}`,
        });
      }
    });
}

function optionalUrlArraySchema(fieldName: string, allowedDataTypes: readonly MediaDataPrefix[]) {
  return z
    .unknown()
    .optional()
    .superRefine((value, ctx) => {
      if (value === undefined) return;
      if (!Array.isArray(value)) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 必须为数组` });
        return;
      }
      for (let index = 0; index < value.length; index += 1) {
        const item = value[index];
        const normalized = item === undefined || item === null ? '' : String(item).trim();
        if (!normalized) continue;
        const check = isValidMediaUrl(normalized, allowedDataTypes);
        if (!check.ok) {
          ctx.addIssue({
            code: 'custom',
            message: check.tooLong
              ? `${fieldName}[${index}] 过长`
              : `${fieldName}[${index}] 不是允许的${getUrlLabel(allowedDataTypes)}`,
          });
          return;
        }
      }
    })
    .transform((value): string[] | undefined => {
      if (value === undefined || !Array.isArray(value)) return undefined;
      return value.map((item) => (item === undefined || item === null ? '' : String(item).trim())).filter(Boolean);
    });
}

function optionalArraySchema(fieldName: string) {
  return z
    .unknown()
    .optional()
    .superRefine((value, ctx) => {
      if (value !== undefined && !Array.isArray(value)) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 必须为数组` });
      }
    })
    .transform((value): unknown[] | undefined => (Array.isArray(value) ? value : undefined));
}

const videoDurationSchema = boundedNumberSchema('duration', { integer: true }).superRefine((parsed, ctx) => {
  if (parsed === undefined) return;
  if (parsed !== -1 && (parsed < 4 || parsed > 30)) {
    ctx.addIssue({ code: 'custom', message: 'duration 必须为 -1 或 4 到 30 的整数' });
  }
});

const chatBodySchema = plainObjectSchema.pipe(
  z.object({
    apiConfig: apiConfigSchema,
    model: requiredTrimmedString('model', 200),
    messages: optionalArraySchema('messages').transform((value) => value ?? []),
    tools: optionalArraySchema('tools'),
    stream: z
      .unknown()
      .optional()
      .transform((value) => value === true),
  }),
);

const relightConfigObjectSchema = z
  .object({
    azimuth: boundedNumberSchema('relightConfig.azimuth', { min: -360, max: 360 }),
    elevation: boundedNumberSchema('relightConfig.elevation', { min: -90, max: 90 }),
    colorTemp: boundedNumberSchema('relightConfig.colorTemp', { min: 1500, max: 12000 }),
    intensity: boundedNumberSchema('relightConfig.intensity', { min: 0, max: 100 }),
    preset: optionalTrimmedString(64).transform((value) => (value ? value.toLowerCase() : undefined)),
  })
  .transform((config) => {
    const cleaned = Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined));
    return Object.keys(cleaned).length > 0 ? cleaned : undefined;
  });

const relightConfigSchema = z
  .unknown()
  .optional()
  .superRefine((value, ctx) => {
    if (value === undefined || value === null) return;
    if (typeof value !== 'object' || Array.isArray(value)) {
      ctx.addIssue({ code: 'custom', message: 'relightConfig 必须为对象' });
    }
  })
  .transform((value) => (value === null ? undefined : value))
  .pipe(relightConfigObjectSchema.optional());

const imageBodySchema = plainObjectSchema
  .transform(
    (body): Record<string, unknown> => ({
      ...body,
      resolution: body.resolution || body.outputResolution || body.output_resolution,
      output_format: body.output_format || body.outputFormat,
    }),
  )
  .pipe(
    z.object({
      apiConfig: apiConfigSchema,
      model: optionalTrimmedString(200),
      prompt: requiredTrimmedString('prompt', 12000),
      imageMode: optionalEnumSchema('imageMode', ['standalone', 'chat'] as const),
      ratio: optionalEnumSchema('ratio', ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'] as const),
      width: boundedNumberSchema('width', { min: 16, max: 4096, integer: true }),
      height: boundedNumberSchema('height', { min: 16, max: 4096, integer: true }),
      quality: optionalEnumSchema('quality', ['low', 'medium', 'high', 'auto'] as const),
      resolution: optionalEnumSchema('resolution', ['auto', '512px', '1k', '2k', '4k'] as const, true),
      n: boundedNumberSchema('n', { min: 1, max: 10, integer: true }),
      output_format: optionalEnumSchema('output_format', ['png', 'jpeg', 'webp'] as const),
      imageTaskMode: optionalEnumSchema(
        'imageTaskMode',
        [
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
        ] as const,
        true,
      ),
      background: optionalEnumSchema('background', ['auto', 'opaque', 'transparent'] as const, true),
      upscaleMode: optionalEnumSchema('upscaleMode', ['faithful', 'creative'] as const, true),
      upscaleScale: optionalEnumSchema('upscaleScale', ['2x', '4x'] as const, true),
      layerCount: boundedNumberSchema('layerCount', { min: 2, max: 6, integer: true }),
      multiViewPreset: optionalEnumSchema(
        'multiViewPreset',
        ['three-view', 'turnaround', 'multi-angle'] as const,
        true,
      ),
      sceneSwapMode: optionalEnumSchema(
        'sceneSwapMode',
        ['replace-bg', 'ecommerce-studio', 'virtual-tryon'] as const,
        true,
      ),
      faceEditMode: optionalEnumSchema('faceEditMode', ['face-swap', 'expression'] as const, true),
      expressionPreset: optionalTrimmedString(120).transform((value) => value || undefined),
      relightConfig: relightConfigSchema,
      image: optionalUrlArraySchema('image', ['image/']),
      mask: urlOrEmptySchema('mask', ['image/']),
    }),
  );

const videoBodySchema = plainObjectSchema
  .pipe(
    z.object({
      apiConfig: apiConfigSchema,
      model: requiredTrimmedString('model', 200),
      prompt: optionalTrimmedString(12000),
      duration: videoDurationSchema,
      aspect_ratio: optionalTrimmedString(40),
      resolution: optionalEnumSchema('resolution', ['auto', '480p', '720p', '1080p', '4k'] as const, true),
      watermark: z.boolean().optional(),
      generate_audio: z.boolean().optional(),
      first_frame: urlOrEmptySchema('first_frame', ['image/']),
      last_frame: urlOrEmptySchema('last_frame', ['image/']),
      image_url: urlOrEmptySchema('image_url', ['image/']),
      image_urls: optionalUrlArraySchema('image_urls', ['image/']),
      video_url: urlOrEmptySchema('video_url', ['video/']),
      video_urls: optionalUrlArraySchema('video_urls', ['video/']),
      input_audio: urlOrEmptySchema('input_audio', ['audio/']),
      input_audios: optionalUrlArraySchema('input_audios', ['audio/']),
      messages: optionalArraySchema('messages'),
    }),
  )
  .refine(
    (normalized) =>
      Boolean(
        normalized.prompt ||
          normalized.first_frame ||
          normalized.last_frame ||
          normalized.image_url ||
          normalized.image_urls?.length ||
          normalized.video_url ||
          normalized.video_urls?.length ||
          normalized.input_audio ||
          normalized.input_audios?.length ||
          normalized.messages?.length,
      ),
    '视频生成输入不能为空',
  );

const taskIdSchema = requiredTrimmedString('taskId', 200);

const videoStatusBodySchema = z
  .unknown()
  .optional()
  .transform((value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {},
  )
  .pipe(
    z.object({
      apiConfig: apiConfigSchema,
    }),
  );

export const validateChatBody = zodValidator(chatBodySchema);
export const validateImageBody = zodValidator(imageBodySchema);
export const validateVideoBody = zodValidator(videoBodySchema);
export const validateTaskId = zodValidator(taskIdSchema);
export const validateVideoStatusBody = zodValidator(videoStatusBodySchema);
