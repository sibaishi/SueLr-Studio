import { z } from 'zod';
import { zodValidator } from '../../app/middleware/zod-validator.ts';

const plainObjectSchema = (message = '请求体必须为对象') => z.record(z.string(), z.unknown(), { message });

export const settingsUpdateSchema = z
  .object({
    apiKey: z.string().optional(),
    baseUrl: z.string().optional(),
    configId: z.string().optional(),
    activeConfigId: z.string().optional(),
    configs: z.array(plainObjectSchema('配置项必须为对象')).optional(),
    providerConfig: plainObjectSchema('providerConfig 必须为对象').optional(),
    projectModels: z.array(z.unknown()).optional(),
    workflowExecution: plainObjectSchema('workflowExecution 必须为对象').optional(),
  })
  .passthrough();

export const testApiSchema = z
  .object({
    apiKey: z.string().optional(),
    baseUrl: z.string().optional(),
    configId: z.string().optional(),
    providerConfig: plainObjectSchema('providerConfig 必须为对象').optional(),
  })
  .passthrough();

export const discoverModelsSchema = z
  .object({
    apiKey: z.string().optional(),
    baseUrl: z.string().optional(),
    configId: z.string().optional(),
    providerConfig: plainObjectSchema('providerConfig 必须为对象').optional(),
  })
  .passthrough();

export const studioSettingsUpdateSchema = plainObjectSchema('请求体必须为对象');

export const storageSettingsUpdateSchema = z
  .object({
    customRoot: z.string().optional(),
  })
  .passthrough();

export function ensureObjectBody(value: unknown, message = '请求体必须为对象') {
  return zodValidator(plainObjectSchema(message))(value);
}

export const validateSettingsUpdateBody = zodValidator(
  z.preprocess(
    (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : undefined),
    settingsUpdateSchema.refine((val) => Boolean(val), { message: '请求体必须为对象' }),
  ),
);

export const validateTestApiBody = zodValidator(plainObjectSchema('请求体必须为对象').pipe(testApiSchema));

export const validateDiscoverModelsBody = zodValidator(
  plainObjectSchema('请求体必须为对象').pipe(discoverModelsSchema),
);

export const validateStudioSettingsBody = zodValidator(studioSettingsUpdateSchema);

export const validateStorageSettingsBody = zodValidator(
  plainObjectSchema('请求体必须为对象').pipe(storageSettingsUpdateSchema),
);

export const validateNativeCredentials = zodValidator(
  z
    .object({
      credentials: z
        .array(
          z
            .object({
              id: z.string().trim().min(1).max(120),
              base: z.string().trim().min(1).max(2000),
              nativeKeyId: z.string().uuid(),
              apiKey: z.string().trim().min(1).max(4000),
            })
            .strict(),
        )
        .max(256),
    })
    .strict(),
);
