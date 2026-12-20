import { z } from 'zod';
import { zodValidator } from '../../app/middleware/zod-validator.ts';

export const PROMPT_OPTIMIZE_TARGET_MODES = ['image', 'video', 'chat'] as const;
export type PromptOptimizeTargetMode = (typeof PROMPT_OPTIMIZE_TARGET_MODES)[number];

export const PROMPT_OPTIMIZE_ACTIONS = ['enhance', 'translate-en', 'translate-zh', 'cinematic', 'concise'] as const;
export type PromptOptimizeAction = (typeof PROMPT_OPTIMIZE_ACTIONS)[number];

export const PROMPT_VARIATION_DIMENSIONS = ['mixed', 'angle', 'mood', 'shot', 'style'] as const;
export type PromptVariationDimension = (typeof PROMPT_VARIATION_DIMENSIONS)[number];

const MAX_DOCUMENT_DECODED_BYTES = 15 * 1024 * 1024;
const DATA_URL_BASE64_PREFIX_RE = /^data:[^;,]+(?:;[^,]+)*;base64,/i;
const BASE64_BODY_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const plainObjectSchema = z.record(z.string(), z.unknown(), { message: '请求体必须为对象' });

const optionalPlainObjectSchema = z
  .unknown()
  .optional()
  .superRefine((value, ctx) => {
    if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) {
      ctx.addIssue({ code: 'custom', message: '配置对象格式不正确' });
    }
  })
  .transform((value): Record<string, unknown> | undefined =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined,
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

function boundedIntegerSchema(fieldName: string, min: number, max: number) {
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
      if (!Number.isInteger(parsed)) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 必须为整数` });
        return;
      }
      if (parsed < min || parsed > max) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 必须在 ${min} 到 ${max} 之间` });
      }
    })
    .transform((value): number | undefined => {
      if (value === undefined || value === null || value === '') return undefined;
      return Number(value);
    });
}

function requiredEnumSchema<TValue extends string>(fieldName: string, allowedValues: readonly TValue[]) {
  return z
    .unknown()
    .transform((value) => (value === undefined || value === null ? '' : String(value).trim()))
    .superRefine((value, ctx) => {
      if (!allowedValues.includes(value as TValue)) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 必须为 ${allowedValues.join(' / ')}` });
      }
    })
    .transform((value) => value as TValue);
}

function optionalEnumSchema<TValue extends string>(
  fieldName: string,
  allowedValues: readonly TValue[],
  defaultValue: TValue,
) {
  return z
    .unknown()
    .optional()
    .transform((value) => (value === undefined || value === null || value === '' ? defaultValue : String(value).trim()))
    .superRefine((value, ctx) => {
      if (!allowedValues.includes(value as TValue)) {
        ctx.addIssue({ code: 'custom', message: `${fieldName} 必须为 ${allowedValues.join(' / ')}` });
      }
    })
    .transform((value) => value as TValue);
}

const documentBase64Schema = z
  .unknown()
  .transform((value) => (value === undefined || value === null ? '' : String(value).trim()))
  .superRefine((value, ctx) => {
    if (!value) {
      ctx.addIssue({ code: 'custom', message: 'dataBase64 不能为空' });
      return;
    }
    const cleaned = value.replace(DATA_URL_BASE64_PREFIX_RE, '').replace(/\s+/g, '');
    if (!cleaned || cleaned.length % 4 !== 0 || !BASE64_BODY_RE.test(cleaned)) {
      ctx.addIssue({ code: 'custom', message: 'dataBase64 不是有效的 Base64 编码' });
      return;
    }
    const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
    const decodedBytes = Math.floor((cleaned.length * 3) / 4) - padding;
    if (decodedBytes <= 0) {
      ctx.addIssue({ code: 'custom', message: '文档内容不能为空' });
      return;
    }
    if (decodedBytes > MAX_DOCUMENT_DECODED_BYTES) {
      ctx.addIssue({ code: 'custom', message: '文档大小超过 15MB 限制' });
    }
  })
  .transform((value) => value.replace(DATA_URL_BASE64_PREFIX_RE, '').replace(/\s+/g, ''));

const fetchUrlBodySchema = plainObjectSchema.pipe(
  z.object({
    url: requiredTrimmedString('url', 2048),
    maxChars: boundedIntegerSchema('maxChars', 200, 40_000),
  }),
);

const webSearchBodySchema = plainObjectSchema.pipe(
  z.object({
    query: requiredTrimmedString('query', 500),
    maxResults: boundedIntegerSchema('maxResults', 1, 10),
  }),
);

const optimizePromptBodySchema = plainObjectSchema.pipe(
  z.object({
    prompt: requiredTrimmedString('prompt', 12_000),
    targetMode: requiredEnumSchema('targetMode', PROMPT_OPTIMIZE_TARGET_MODES),
    action: requiredEnumSchema('action', PROMPT_OPTIMIZE_ACTIONS),
    targetModel: optionalTrimmedString(200),
    model: optionalTrimmedString(200),
    configId: optionalTrimmedString(120),
    apiKey: optionalTrimmedString(4000),
    baseUrl: optionalTrimmedString(2000),
    providerConfig: optionalPlainObjectSchema,
    apiConfig: optionalPlainObjectSchema,
  }),
);

const parseDocumentBodySchema = plainObjectSchema.pipe(
  z.object({
    fileName: requiredTrimmedString('fileName', 255),
    dataBase64: documentBase64Schema,
  }),
);

const transcribeAudioBodySchema = plainObjectSchema.pipe(
  z.object({
    mediaUrl: requiredTrimmedString('mediaUrl', 36 * 1024 * 1024),
    model: optionalTrimmedString(200),
    language: optionalTrimmedString(32),
    prompt: optionalTrimmedString(2000),
    config: optionalPlainObjectSchema,
    configId: optionalTrimmedString(120),
    apiKey: optionalTrimmedString(4000),
    baseUrl: optionalTrimmedString(2000),
    providerConfig: optionalPlainObjectSchema,
    apiConfig: optionalPlainObjectSchema,
  }),
);

const promptVariationsBodySchema = plainObjectSchema.pipe(
  z.object({
    prompt: requiredTrimmedString('prompt', 12_000),
    targetMode: optionalEnumSchema('targetMode', PROMPT_OPTIMIZE_TARGET_MODES, 'image'),
    count: boundedIntegerSchema('count', 2, 8).transform((value) => value ?? 4),
    dimension: optionalEnumSchema('dimension', PROMPT_VARIATION_DIMENSIONS, 'mixed'),
    model: optionalTrimmedString(200),
    config: optionalPlainObjectSchema,
    configId: optionalTrimmedString(120),
    apiKey: optionalTrimmedString(4000),
    baseUrl: optionalTrimmedString(2000),
    providerConfig: optionalPlainObjectSchema,
    apiConfig: optionalPlainObjectSchema,
  }),
);

export type FetchUrlBody = z.infer<typeof fetchUrlBodySchema>;
export type WebSearchBody = z.infer<typeof webSearchBodySchema>;
export type OptimizePromptBody = z.infer<typeof optimizePromptBodySchema>;
export type ParseDocumentBody = z.infer<typeof parseDocumentBodySchema>;
export type TranscribeAudioBody = z.infer<typeof transcribeAudioBodySchema>;
export type PromptVariationsBody = z.infer<typeof promptVariationsBodySchema>;

export const validateFetchUrlBody = zodValidator(fetchUrlBodySchema);
export const validateWebSearchBody = zodValidator(webSearchBodySchema);
export const validateOptimizePromptBody = zodValidator(optimizePromptBodySchema);
export const validateParseDocumentBody = zodValidator(parseDocumentBodySchema);
export const validateTranscribeAudioBody = zodValidator(transcribeAudioBodySchema);
export const validatePromptVariationsBody = zodValidator(promptVariationsBodySchema);
