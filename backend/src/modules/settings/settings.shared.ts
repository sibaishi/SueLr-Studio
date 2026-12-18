import { DEFAULT_IMAGE_TIMEOUT_MS } from '../../../../src/shared/workflow/image-timeouts.ts';

export type ModelOverrideType = 'chat' | 'image' | 'video' | 'audio';

export type ModelOverrideEntry = {
  type?: ModelOverrideType;
  endpoint?: string;
};

export type ModelOverridesMap = Record<string, ModelOverrideEntry>;

export type ProviderConfigShape = {
  authType: string;
  chatEndpoint: string;
  modelsEndpoint: string;
  imageEndpoint: string;
  imageEditEndpoint: string;
  imageTimeoutMs: number;
  optimizeImageReferences: boolean;
  videoEndpoint: string;
  customHeaderName?: string;
  customPrefix?: string;
  modelOverrides: ModelOverridesMap;
};

const MODEL_OVERRIDE_TYPES: readonly ModelOverrideType[] = ['chat', 'image', 'video', 'audio'];

function isModelOverrideType(value: unknown): value is ModelOverrideType {
  return typeof value === 'string' && (MODEL_OVERRIDE_TYPES as readonly string[]).includes(value);
}

function normalizeInteger(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : fallback;
}

function cleanText(value: unknown): string {
  return String(value || '').trim();
}

export function normalizeModelOverrides(value: unknown): ModelOverridesMap {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).flatMap(
      ([modelId, config]): Array<[string, ModelOverrideEntry]> => {
        const id = String(modelId || '').trim();
        if (!id || !config || typeof config !== 'object') return [];
        const entry = config as Record<string, unknown>;
        const type = isModelOverrideType(entry.type) ? entry.type : '';
        const endpoint = String(entry.endpoint || '').trim();
        if (!type && !endpoint) return [];
        return [[id, { ...(type ? { type } : {}), ...(endpoint ? { endpoint } : {}) }]];
      },
    ),
  );
}

export function sanitizeProviderConfig(providerConfig: unknown = {}): ProviderConfigShape {
  const raw: Record<string, unknown> =
    providerConfig && typeof providerConfig === 'object' && !Array.isArray(providerConfig)
      ? (providerConfig as Record<string, unknown>)
      : {};
  const imageEndpoint = cleanText(raw.imageEndpoint) || '/v1/images/generations';

  return {
    authType: raw.authType ? String(raw.authType) : 'bearer',
    chatEndpoint: raw.chatEndpoint ? String(raw.chatEndpoint) : '/v1/chat/completions',
    modelsEndpoint: raw.modelsEndpoint ? String(raw.modelsEndpoint) : '/v1/models',
    imageEndpoint,
    imageEditEndpoint: raw.imageEditEndpoint ? String(raw.imageEditEndpoint) : '/v1/images/edits',
    imageTimeoutMs: normalizeInteger(raw.imageTimeoutMs, DEFAULT_IMAGE_TIMEOUT_MS),
    optimizeImageReferences: raw.optimizeImageReferences !== false,
    videoEndpoint: raw.videoEndpoint ? String(raw.videoEndpoint) : '/v1/video/generations',
    ...(raw.customHeaderName ? { customHeaderName: String(raw.customHeaderName) } : {}),
    ...(raw.customPrefix !== undefined ? { customPrefix: String(raw.customPrefix) } : {}),
    modelOverrides: normalizeModelOverrides(raw.modelOverrides),
  };
}
