import path from 'node:path';
import { DEFAULT_IMAGE_TIMEOUT_MS } from '../../../../src/shared/workflow/image-timeouts.ts';
import { AppError, ProviderError, ValidationError } from '../../app/errors/index.ts';
import { isSessionAuthEnabled } from '../../app/middleware/session-auth.ts';
import {
  categorizeLegacyModel,
  migrateProjectModels,
  normalizeProjectModels,
  type ProjectModel,
} from '../../engine/helpers/projectModels.ts';
import { configureOutboundProxy, proxyAwareFetch } from '../../platform/http/proxy-aware-fetch.ts';
import { getProviderAdapter } from '../../platform/providers/index.ts';
import { parseProviderErrorResponse, toProviderError } from '../../platform/providers/provider-http.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import { assertSafeProviderBaseUrl } from '../../platform/security/network-guards.ts';
import {
  clearStoredStorageRootOverride,
  ensureJsonFile,
  ensureStorageDirectories,
  getEffectiveStorageRootInfo,
  LEGACY_PATHS,
  migrateLegacyStorageIfNeeded,
  readJsonFile,
  STORAGE_PATHS,
  writeJsonFile,
  writeStoredStorageRootOverride,
} from '../../platform/storage/index.ts';
import type { PlainObject } from '../types.ts';
import { normalizeModelOverrides, type ProviderConfigShape, sanitizeProviderConfig } from './settings.shared.ts';

const SETTINGS_VERSION = 1;

export type ThemeMode = 'dark' | 'light' | 'system';
export type StreamingMode = 'stream' | 'non-stream';
export type OutboundProxyMode = 'system' | 'direct' | 'custom';
export type CustomRoleTool = 'generate_image' | 'generate_video' | 'video_generate';
export type ModelCategory = 'chat' | 'image' | 'video' | 'audio';

export type OutboundProxyConfig = {
  mode: OutboundProxyMode;
  httpProxy: string;
  httpsProxy: string;
  noProxy: string;
};

export type CustomRole = {
  id: string;
  name: string;
  icon: string;
  systemPrompt: string;
  tools: CustomRoleTool[];
  isCustom: true;
};

export type ApiConfigModel = {
  id: string;
  cat: ModelCategory;
};

export type SettingsConfigEntry = {
  id: string;
  name: string;
  label?: string;
  nativeKeyId?: string;
  base: string;
  apiKey: string;
  enabled?: boolean;
  models: ApiConfigModel[];
  providerConfig: ProviderConfigShape;
  projectModels: ProjectModel[];
};

export type PublicSettingsConfigEntry = Omit<SettingsConfigEntry, 'apiKey'> & {
  apiKey: string;
  apiKeySet: boolean;
};

export type WorkflowConcurrencyConfig = {
  enabled: boolean;
  maxConcurrency: number;
};

export type StudioSettings = {
  version: number;
  migrations: {
    legacyImported: boolean;
  };
  ui: {
    theme: ThemeMode;
    customRoles: CustomRole[];
    imageStreamingMode: StreamingMode;
    videoStreamingMode: StreamingMode;
  };
  runtime: {
    activeConfigId: string;
    outboundProxy: OutboundProxyConfig;
    configs: SettingsConfigEntry[];
  };
  workflow: {
    snapToGrid: boolean;
    concurrency: WorkflowConcurrencyConfig;
  };
};

export type ClassifiedModels = {
  all: string[];
  chat: string[];
  image: string[];
  video: string[];
  audio: string[];
};

export type AvailableProjectModelOption = {
  label: string;
  value: string;
  modelId: string;
  configId: string;
  configName: string;
};

export type AvailableProjectModelsByCategory = {
  all: AvailableProjectModelOption[];
  chat: AvailableProjectModelOption[];
  image: AvailableProjectModelOption[];
  video: AvailableProjectModelOption[];
  audio: AvailableProjectModelOption[];
};

export type RuntimeApiConfig = {
  apiKey: string;
  outboundProxy: OutboundProxyConfig;
  workflowExecution: WorkflowConcurrencyConfig;
  baseUrl: string;
  projectModels: ProjectModel[];
  providerConfig: ProviderConfigShape;
  configId: string;
  configs: SettingsConfigEntry[];
};

export type FetchModelsInput = {
  apiKey?: string;
  baseUrl?: string;
  providerConfig?: Partial<ProviderConfigShape>;
};

type RuntimeSectionPatch = {
  activeConfigId?: string;
  outboundProxy?: OutboundProxyConfig;
  configs?: SettingsConfigEntry[];
};

const ALLOWED_THEMES: readonly ThemeMode[] = ['dark', 'light', 'system'];
const ALLOWED_PROXY_MODES: readonly OutboundProxyMode[] = ['system', 'direct', 'custom'];
const ALLOWED_ROLE_TOOLS: readonly CustomRoleTool[] = ['generate_image', 'generate_video', 'video_generate'];
const ALLOWED_MODEL_CATEGORIES: readonly ModelCategory[] = ['chat', 'image', 'video', 'audio'];

const DEFAULT_SETTINGS: StudioSettings = {
  version: SETTINGS_VERSION,
  migrations: {
    legacyImported: false,
  },
  ui: {
    theme: 'dark',
    customRoles: [],
    imageStreamingMode: 'stream',
    videoStreamingMode: 'stream',
  },
  runtime: {
    activeConfigId: '',
    outboundProxy: {
      mode: 'system',
      httpProxy: '',
      httpsProxy: '',
      noProxy: '',
    },
    configs: [],
  },
  workflow: {
    snapToGrid: true,
    concurrency: {
      enabled: false,
      maxConcurrency: 5,
    },
  },
};

const DEFAULT_PROVIDER_CONFIG: ProviderConfigShape = sanitizeProviderConfig({
  authType: 'bearer',
  chatEndpoint: '/v1/chat/completions',
  modelsEndpoint: '/v1/models',
  imageEndpoint: '/v1/images/generations',
  imageEditEndpoint: '/v1/images/edits',
  imageTimeoutMs: DEFAULT_IMAGE_TIMEOUT_MS,
  videoEndpoint: '/v1/video/generations',
  modelOverrides: {},
});

function assertPlainObject(value: unknown, message: string): asserts value is PlainObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError('VALIDATION_ERROR', message);
  }
}

function isPlainObject(value: unknown): value is PlainObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanOptionalString(value: unknown, maxLength = 5000): string {
  if (value === undefined || value === null) return '';
  return String(value).trim().slice(0, maxLength);
}

function cleanSecretOverride(value: unknown, maxLength = 5000): string {
  const normalized = cleanOptionalString(value, maxLength);
  return normalized === 'use-stored' ? '' : normalized;
}

function validateEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function validateBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function validatePositiveInteger(value: unknown, fallback: number, { min = 1, max = 999 } = {}): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function isCustomRoleTool(value: unknown): value is CustomRoleTool {
  return typeof value === 'string' && (ALLOWED_ROLE_TOOLS as readonly string[]).includes(value);
}

function isModelCategory(value: unknown): value is ModelCategory {
  return typeof value === 'string' && (ALLOWED_MODEL_CATEGORIES as readonly string[]).includes(value);
}

function createDefaultRuntimeConfig(): SettingsConfigEntry {
  return {
    id: 'default',
    name: nativeSessionEnabled() ? '默认连接' : 'Default',
    base: 'https://api.openai.com/v1',
    apiKey: '',
    models: [],
    providerConfig: sanitizeProviderConfig(DEFAULT_PROVIDER_CONFIG),
    projectModels: [],
  };
}

function cloneDefaultSettings(): StudioSettings {
  return structuredClone(DEFAULT_SETTINGS);
}

function readLegacyBackendSettings(): PlainObject | null {
  const value = readJsonFile<unknown>(LEGACY_PATHS.backendSettingsFile, null);
  return isPlainObject(value) ? value : null;
}

function readLegacyAssistantSettings(): PlainObject | null {
  const value = readJsonFile<unknown>(LEGACY_PATHS.backendAssistantSettingsFile, null);
  return isPlainObject(value) ? value : null;
}

function readLegacyAppConfigSettings(): RuntimeSectionPatch {
  const appConfig = readJsonFile<unknown>(path.join(STORAGE_PATHS.configDir, 'app-config.json'), null);
  if (!isPlainObject(appConfig)) return {};

  const network = isPlainObject(appConfig.network) ? appConfig.network : {};
  return {
    outboundProxy: isPlainObject(network.outboundProxy) ? sanitizeOutboundProxy(network.outboundProxy) : undefined,
  };
}

function getActiveLegacyConfig(settings: unknown): PlainObject | null {
  if (!isPlainObject(settings) || !Array.isArray(settings.ai_configs)) return null;
  const activeId = cleanOptionalString(settings.ai_active_config, 120);
  const found =
    settings.ai_configs.find((config) => isPlainObject(config) && config.id === activeId) || settings.ai_configs[0];
  return isPlainObject(found) ? found : null;
}

function normalizeStreamingMode(value: unknown, fallback: StreamingMode): StreamingMode {
  if (value === 'real' || value === 'stream') return 'stream';
  if (value === 'non-stream') return 'non-stream';
  return fallback;
}

function sanitizeRole(value: unknown): CustomRole | null {
  if (!isPlainObject(value)) return null;
  const id = cleanOptionalString(value.id, 120);
  const name = cleanOptionalString(value.name, 80);
  const icon = cleanOptionalString(value.icon, 40);
  const systemPrompt = cleanOptionalString(value.systemPrompt, 20000);
  const tools = Array.isArray(value.tools) ? value.tools.filter(isCustomRoleTool) : [];
  if (!id || !name || !systemPrompt) return null;
  return { id, name, icon, systemPrompt, tools, isCustom: true };
}

function sanitizeRoleList(value: unknown): CustomRole[] {
  if (!Array.isArray(value)) return [];
  return value.map(sanitizeRole).filter((role): role is CustomRole => role !== null);
}

function sanitizeApiConfig(value: unknown): SettingsConfigEntry | null {
  if (!isPlainObject(value)) return null;
  const id = cleanOptionalString(value.id, 120);
  if (!id) return null;

  const rawProviderConfig = isPlainObject(value.providerConfig) ? value.providerConfig : undefined;
  const providerConfig = sanitizeProviderConfig({
    ...DEFAULT_PROVIDER_CONFIG,
    ...(rawProviderConfig || {}),
  });
  const rawModelOverrides =
    rawProviderConfig && isPlainObject(rawProviderConfig.modelOverrides)
      ? (rawProviderConfig.modelOverrides as Record<string, { type?: unknown; endpoint?: unknown }>)
      : undefined;

  return {
    id,
    name: cleanOptionalString(value.name, 80),
    base: cleanOptionalString(value.base, 2000),
    ...(nativeSessionEnabled() && typeof value.nativeKeyId === 'string'
      ? { nativeKeyId: cleanOptionalString(value.nativeKeyId, 64) }
      : {}),
    apiKey: nativeSessionEnabled() ? '' : cleanOptionalString(value.apiKey, 4000),
    enabled: value.enabled !== false,
    models: Array.isArray(value.models)
      ? value.models
          .map((item): ApiConfigModel | null => {
            if (!isPlainObject(item)) return null;
            const modelId = cleanOptionalString(item.id, 200);
            const cat: ModelCategory = isModelCategory(item.cat) ? item.cat : 'chat';
            return modelId ? { id: modelId, cat } : null;
          })
          .filter((model): model is ApiConfigModel => model !== null)
      : [],
    providerConfig,
    projectModels: normalizeProjectModels(
      migrateProjectModels({
        projectModels: value.projectModels,
        providerConfig: rawModelOverrides ? { modelOverrides: rawModelOverrides } : undefined,
      }),
    ),
  };
}

function sanitizeApiConfigForPublic(value: unknown): PublicSettingsConfigEntry | null {
  const config = sanitizeApiConfig(value);
  if (!config) return null;
  return {
    ...config,
    apiKey: '',
    apiKeySet: Boolean(config.apiKey),
  };
}

function sanitizeApiConfigList(value: unknown): SettingsConfigEntry[] {
  if (!Array.isArray(value)) return [];
  const deduped = new Map<string, SettingsConfigEntry>();
  for (const item of value) {
    const normalized = sanitizeApiConfig(item);
    if (!normalized) continue;
    deduped.set(normalized.id, normalized);
  }
  return Array.from(deduped.values());
}

function sanitizeOutboundProxy(value: unknown): OutboundProxyConfig {
  if (!isPlainObject(value)) {
    return { ...DEFAULT_SETTINGS.runtime.outboundProxy };
  }

  const mode = validateEnum(value.mode, ALLOWED_PROXY_MODES, 'system');
  return {
    mode,
    httpProxy: cleanOptionalString(value.httpProxy, 2000),
    httpsProxy: cleanOptionalString(value.httpsProxy, 2000),
    noProxy: cleanOptionalString(value.noProxy, 4000),
  };
}

function sanitizeWorkflowConcurrency(value: unknown): WorkflowConcurrencyConfig {
  const defaults = DEFAULT_SETTINGS.workflow.concurrency;
  if (!isPlainObject(value)) return { ...defaults };
  return {
    enabled: validateBoolean(value.enabled, defaults.enabled),
    maxConcurrency: validatePositiveInteger(value.maxConcurrency, defaults.maxConcurrency, { min: 1, max: 999 }),
  };
}

function buildRuntimeSectionFromLegacyAssistant(settings: PlainObject | null): RuntimeSectionPatch {
  if (!settings) return {};
  const activeConfig = getActiveLegacyConfig(settings);
  const configs = sanitizeApiConfigList(settings.ai_configs);
  const mergedConfigs = activeConfig
    ? sanitizeApiConfigList([
        { ...activeConfig, id: activeConfig.id || settings.ai_active_config || 'default' },
        ...configs,
      ])
    : configs;
  return {
    activeConfigId: cleanOptionalString(settings.ai_active_config, 120),
    configs: mergedConfigs,
  };
}

function buildUiSectionFromLegacyAssistant(settings: PlainObject | null): Partial<StudioSettings['ui']> {
  if (!settings) return {};
  return {
    theme: validateEnum(settings.ai_theme, ALLOWED_THEMES, DEFAULT_SETTINGS.ui.theme),
    customRoles: sanitizeRoleList(settings.ai_custom_roles),
    imageStreamingMode: normalizeStreamingMode(
      settings.ai_image_streaming_mode,
      DEFAULT_SETTINGS.ui.imageStreamingMode,
    ),
    videoStreamingMode: normalizeStreamingMode(
      settings.ai_video_streaming_mode,
      DEFAULT_SETTINGS.ui.videoStreamingMode,
    ),
  };
}

function buildRuntimeSectionFromLegacyBackend(settings: PlainObject | null): RuntimeSectionPatch {
  if (!settings) return {};
  const defaultConfigId = cleanOptionalString(settings.activeConfigId || 'default', 120) || 'default';
  const config = sanitizeApiConfig({
    id: defaultConfigId,
    name: cleanOptionalString(settings.name, 80) || 'Default',
    base: settings.baseUrl,
    apiKey: settings.apiKey,
    projectModels: settings.projectModels,
    providerConfig: settings.providerConfig,
  });

  return {
    activeConfigId: config?.id || '',
    configs: config ? [config] : [],
  };
}

function mergeRuntimeSections(...sections: Array<RuntimeSectionPatch | null | undefined>): StudioSettings['runtime'] {
  const merged: StudioSettings['runtime'] = {
    activeConfigId: '',
    outboundProxy: { ...DEFAULT_SETTINGS.runtime.outboundProxy },
    configs: [],
  };
  const byId = new Map<string, SettingsConfigEntry>();

  for (const section of sections) {
    if (!section) continue;
    if (section.activeConfigId) merged.activeConfigId = section.activeConfigId;
    if (isPlainObject(section.outboundProxy)) merged.outboundProxy = sanitizeOutboundProxy(section.outboundProxy);
    for (const config of section.configs || []) {
      byId.set(config.id, config);
    }
  }

  merged.configs = Array.from(byId.values());
  if (merged.configs.length === 0) {
    merged.configs = [createDefaultRuntimeConfig()];
  }
  if (!merged.activeConfigId && merged.configs[0]?.id) {
    merged.activeConfigId = merged.configs[0].id;
  }
  return merged;
}

function mergeSettingsPreservingSecrets(current: StudioSettings, patch: PlainObject): PlainObject {
  const patchUi = isPlainObject(patch.ui) ? patch.ui : {};
  const patchRuntime = isPlainObject(patch.runtime) ? patch.runtime : {};
  const patchWorkflow = isPlainObject(patch.workflow) ? patch.workflow : {};
  const patchMigrations = isPlainObject(patch.migrations) ? patch.migrations : {};

  const nextRuntime: PlainObject = {
    ...current.runtime,
    ...patchRuntime,
  };

  const next: PlainObject = {
    ...current,
    ...patch,
    ui: {
      ...current.ui,
      ...patchUi,
    },
    runtime: nextRuntime,
    workflow: {
      ...current.workflow,
      ...patchWorkflow,
    },
    migrations: {
      ...current.migrations,
      ...patchMigrations,
    },
  };

  if (Array.isArray(patchRuntime.configs)) {
    const currentById = new Map<string, SettingsConfigEntry>(
      (current.runtime.configs || []).map((config) => [config.id, config]),
    );
    nextRuntime.configs = patchRuntime.configs.map((config) => {
      if (!isPlainObject(config)) return config;
      const id = cleanOptionalString(config.id, 120);
      const previous = currentById.get(id);
      const apiKey = cleanOptionalString(config.apiKey, 4000) || previous?.apiKey || '';
      return { ...config, apiKey };
    });
  } else if (Array.isArray(patch.ai_configs)) {
    const currentById = new Map<string, SettingsConfigEntry>(
      (current.runtime.configs || []).map((config) => [config.id, config]),
    );
    const configs = sanitizeApiConfigList(patch.ai_configs);
    nextRuntime.configs = configs.map((config) => {
      const previous = currentById.get(config.id);
      const apiKey = cleanOptionalString(config.apiKey, 4000) || previous?.apiKey || '';
      return { ...config, apiKey };
    });
  }
  // 清理顶层 ai_configs 避免残留
  const { ai_configs: legacyAiConfigs, ...withoutLegacyConfigs } = next;
  void legacyAiConfigs;
  return withoutLegacyConfigs;
}

function sanitizeSettingsShape(input: unknown): StudioSettings {
  const value = isPlainObject(input) ? input : {};
  const valueMigrations = isPlainObject(value.migrations) ? value.migrations : {};
  const valueUi = isPlainObject(value.ui) ? value.ui : {};
  const valueRuntime = isPlainObject(value.runtime) ? value.runtime : {};
  const valueWorkflow = isPlainObject(value.workflow) ? value.workflow : {};
  const settings = cloneDefaultSettings();

  settings.version = SETTINGS_VERSION;
  settings.migrations = {
    legacyImported: Boolean(valueMigrations.legacyImported),
  };
  settings.ui = {
    theme: validateEnum(valueUi.theme, ALLOWED_THEMES, DEFAULT_SETTINGS.ui.theme),
    customRoles: sanitizeRoleList(valueUi.customRoles),
    imageStreamingMode: normalizeStreamingMode(valueUi.imageStreamingMode, DEFAULT_SETTINGS.ui.imageStreamingMode),
    videoStreamingMode: normalizeStreamingMode(valueUi.videoStreamingMode, DEFAULT_SETTINGS.ui.videoStreamingMode),
  };
  settings.runtime = mergeRuntimeSections(
    {
      activeConfigId: cleanOptionalString(valueRuntime.activeConfigId, 120),
      outboundProxy: sanitizeOutboundProxy(valueRuntime.outboundProxy),
      configs: sanitizeApiConfigList(valueRuntime.configs),
    },
    {
      configs: sanitizeApiConfigList(value.ai_configs),
    },
  );
  settings.workflow = {
    snapToGrid: validateBoolean(valueWorkflow.snapToGrid, DEFAULT_SETTINGS.workflow.snapToGrid),
    concurrency: sanitizeWorkflowConcurrency(valueWorkflow.concurrency),
  };

  return settings;
}

function migrateLegacySettings(): StudioSettings {
  const legacyBackend = readLegacyBackendSettings();
  const legacyAssistant = readLegacyAssistantSettings();
  const legacyAppConfig = readLegacyAppConfigSettings();
  return sanitizeSettingsShape({
    ...cloneDefaultSettings(),
    ui: {
      ...cloneDefaultSettings().ui,
      ...buildUiSectionFromLegacyAssistant(legacyAssistant),
    },
    runtime: mergeRuntimeSections(
      legacyAppConfig,
      buildRuntimeSectionFromLegacyBackend(legacyBackend),
      buildRuntimeSectionFromLegacyAssistant(legacyAssistant),
    ),
    migrations: {
      legacyImported: Boolean(legacyBackend || legacyAssistant || Object.keys(legacyAppConfig).length > 0),
    },
  });
}

function mergeLegacyAppConfigIntoSettings(settings: unknown): unknown {
  const legacyAppConfig = readLegacyAppConfigSettings();
  if (Object.keys(legacyAppConfig).length === 0) return settings;
  if (!isPlainObject(settings)) return settings;

  const runtime = isPlainObject(settings.runtime) ? settings.runtime : {};
  const currentProxy = isPlainObject(runtime.outboundProxy) ? sanitizeOutboundProxy(runtime.outboundProxy) : null;

  return {
    ...settings,
    runtime: {
      ...runtime,
      outboundProxy: currentProxy || legacyAppConfig.outboundProxy || { ...DEFAULT_SETTINGS.runtime.outboundProxy },
    },
  };
}

function ensureSettings(): void {
  ensureStorageDirectories();
  migrateLegacyStorageIfNeeded();
  const existing = readJsonFile<unknown>(STORAGE_PATHS.settingsFile, null);
  if (!existing) {
    writeJsonFile(
      STORAGE_PATHS.settingsFile,
      nativeSessionEnabled() ? sanitizeSettingsShape({}) : migrateLegacySettings(),
    );
    return;
  }

  ensureJsonFile(STORAGE_PATHS.settingsFile, cloneDefaultSettings());
  const sanitized = sanitizeSettingsShape(mergeLegacyAppConfigIntoSettings(existing));
  if (JSON.stringify(existing) !== JSON.stringify(sanitized)) {
    writeJsonFile(STORAGE_PATHS.settingsFile, sanitized);
  }
}

function getActiveRuntimeConfig(settings: StudioSettings = readSettingsInternal()): SettingsConfigEntry | null {
  const configs = settings.runtime.configs || [];
  const activeId = settings.runtime.activeConfigId;
  return configs.find((config) => config.id === activeId) || configs[0] || null;
}

// Secrets restored by the authenticated Mac client live only in this engine process.
function nativeSessionEnabled(): boolean {
  return process.env.APP_NATIVE_SESSION_KEYS === '1' && isSessionAuthEnabled();
}

type NativeCredential = { id: string; base: string; nativeKeyId: string; apiKey: string };
let nativeCredentials = new Map<string, NativeCredential>();

function runtimeConnection(config: SettingsConfigEntry): SettingsConfigEntry {
  if (!nativeSessionEnabled()) return config;
  const key = nativeCredentials.get(config.id);
  if (config.enabled === false || !key || key.base !== config.base || key.nativeKeyId !== config.nativeKeyId)
    return config;
  return { ...config, apiKey: key.apiKey };
}

function buildRuntimeApiConfigInternal(overrides: PlainObject = {}, scope?: RequestScope): RuntimeApiConfig {
  const settings = readSettingsForScope(scope);
  const effectiveOutboundProxy = sanitizeOutboundProxy(settings.runtime?.outboundProxy);
  configureOutboundProxy(effectiveOutboundProxy);
  const overrideConfigs = nativeSessionEnabled() ? [] : sanitizeApiConfigList(overrides.configs);
  const storedConfigs = settings.runtime.configs.map(runtimeConnection);
  const configs =
    overrideConfigs.length > 0
      ? overrideConfigs.map((config) => {
          const stored = storedConfigs.find((item) => item.id === config.id);
          return {
            ...config,
            apiKey: cleanSecretOverride(config.apiKey, 4000) || stored?.apiKey || '',
          };
        })
      : storedConfigs;
  const enabledConfigs = configs.filter((config) => config.enabled !== false);
  const requestedConfigId = cleanOptionalString(overrides.configId, 120);
  const active =
    (requestedConfigId ? configs.find((config) => config.id === requestedConfigId) : null) ||
    getActiveRuntimeConfig({ ...settings, runtime: { ...settings.runtime, configs } });
  const providerConfig = sanitizeProviderConfig({
    ...DEFAULT_PROVIDER_CONFIG,
    ...(active?.providerConfig || {}),
    ...(isPlainObject(overrides.providerConfig) ? overrides.providerConfig : {}),
  });
  const projectModels = normalizeProjectModels(overrides.projectModels || active?.projectModels || []);
  const baseUrl = cleanOptionalString(overrides.baseUrl, 2000) || active?.base || 'https://api.openai.com/v1';
  const canUseStoredKey =
    !nativeSessionEnabled() || (active?.base === baseUrl && (!requestedConfigId || active.id === requestedConfigId));

  return {
    apiKey: cleanSecretOverride(overrides.apiKey, 4000) || (canUseStoredKey && active?.apiKey) || '',
    outboundProxy: effectiveOutboundProxy,
    workflowExecution: settings.workflow.concurrency,
    baseUrl,
    projectModels,
    providerConfig,
    configId: active?.id || '',
    configs: enabledConfigs,
  };
}

function getProviderModelId(model: unknown): string {
  if (typeof model === 'string') return model;
  if (!isPlainObject(model)) return '';
  return cleanOptionalString(model.id, 200);
}

function isProviderModelAvailable(model: unknown): boolean {
  if (typeof model === 'string') return true;
  if (!isPlainObject(model)) return false;
  const status = cleanOptionalString(model.status, 80).toLowerCase();
  return !['shutdown', 'stopped', 'offline'].includes(status);
}

function inferProviderModelType(model: unknown): string {
  const modelId = getProviderModelId(model);
  if (!modelId) return '';
  if (isPlainObject(model)) {
    const domain = cleanOptionalString(model.domain, 80).toLowerCase();
    if (domain === 'imagegeneration') return 'image';
    if (domain === 'videogeneration') return 'video';
    if (domain === 'llm' || domain === 'vlm' || domain === 'router') return 'chat';
    if (domain === 'embedding' || domain === '3dgeneration') return '';
  }

  const lower = modelId.toLowerCase();
  if (/embedding|rerank|seed3d|hyper3d|hitem3d|tripo3d|meshy3d/i.test(lower)) return '';
  return categorizeLegacyModel(modelId);
}

function classifyModels(providerModels: unknown, providerConfig?: Partial<ProviderConfigShape>): ClassifiedModels {
  const overrides = normalizeModelOverrides(providerConfig?.modelOverrides);
  const discoveredModels = (Array.isArray(providerModels) ? providerModels : [])
    .filter(isProviderModelAvailable)
    .map((model) => ({
      id: getProviderModelId(model),
      type: inferProviderModelType(model),
    }))
    .filter((model) => model.id && model.type);
  const all = [...new Set([...discoveredModels.map((model) => model.id), ...Object.keys(overrides)])];
  const groups: ClassifiedModels = { all, chat: [], image: [], video: [], audio: [] };
  const discoveredTypes = new Map(discoveredModels.map((model) => [model.id, model.type]));

  for (const modelId of all) {
    const type = overrides[modelId]?.type || discoveredTypes.get(modelId) || categorizeLegacyModel(modelId);
    if (type === 'image') groups.image.push(modelId);
    else if (type === 'video') groups.video.push(modelId);
    else if (type === 'audio') groups.audio.push(modelId);
    else groups.chat.push(modelId);
  }

  return groups;
}

function readSettingsInternal(): StudioSettings {
  ensureSettings();
  return sanitizeSettingsShape(readJsonFile<unknown>(STORAGE_PATHS.settingsFile, cloneDefaultSettings()));
}

function shouldUseScopedSettings(_scope?: RequestScope): boolean {
  return false;
}

function getSettingsFileForScope(scope?: RequestScope): string {
  void scope;
  return STORAGE_PATHS.settingsFile;
}

function ensureSettingsForScope(scope?: RequestScope): void {
  void scope;
  ensureSettings();
}

function readSettingsForScope(scope?: RequestScope): StudioSettings {
  if (!shouldUseScopedSettings(scope)) return readSettingsInternal();
  ensureSettingsForScope(scope);
  return sanitizeSettingsShape(readJsonFile<unknown>(getSettingsFileForScope(scope), cloneDefaultSettings()));
}

function writeSettingsForScope(settings: StudioSettings, scope?: RequestScope): void {
  writeJsonFile(getSettingsFileForScope(scope), settings);
}

export class SettingsRepository {
  restoreNativeCredentials(credentials: NativeCredential[], scope?: RequestScope) {
    if (!nativeSessionEnabled()) throw new AppError(403, 'NATIVE_SESSION_REQUIRED', '需要原生应用会话');
    const configs = this.readSettings(scope).runtime.configs;
    const next = new Map<string, NativeCredential>();
    for (const item of credentials) {
      const config = configs.find((entry) => entry.id === item.id);
      if (
        !config?.enabled ||
        config.nativeKeyId !== item.nativeKeyId ||
        config.base !== item.base ||
        next.has(item.id)
      ) {
        throw new ValidationError('NATIVE_CONNECTION_CHANGED', '连接已变化，请重新加载设置');
      }
      next.set(item.id, item);
    }
    nativeCredentials = next;
    return { restored: next.size };
  }

  readStorageSettings() {
    return getEffectiveStorageRootInfo();
  }

  updateStorageSettings(patch: unknown) {
    assertPlainObject(patch, '外部路径设置更新体必须为对象');
    const customRoot = cleanOptionalString(patch.customRoot);
    if (!customRoot) {
      throw new ValidationError('SETTINGS_STORAGE_PATH_REQUIRED', '自定义外部路径不能为空');
    }
    writeStoredStorageRootOverride(customRoot);
    return this.readStorageSettings();
  }

  resetStorageSettings() {
    clearStoredStorageRootOverride();
    return this.readStorageSettings();
  }

  readSettings(scope?: RequestScope): StudioSettings {
    return readSettingsForScope(scope);
  }

  updateSettings(patch: unknown, scope?: RequestScope): StudioSettings {
    assertPlainObject(patch, '设置更新体必须为对象');
    const current = this.readSettings(scope);
    const next = mergeSettingsPreservingSecrets(current, patch);
    const sanitized = sanitizeSettingsShape(next);
    writeSettingsForScope(sanitized, scope);
    return sanitized;
  }

  updateActiveRuntimeConfig(patch: unknown, scope?: RequestScope): StudioSettings {
    assertPlainObject(patch, '运行时设置更新体必须为对象');
    const settings = this.readSettings(scope);
    const active = getActiveRuntimeConfig(settings);
    if (!active) {
      throw new ValidationError('SETTINGS_NO_ACTIVE_CONFIG', '当前没有可更新的配置');
    }

    const providerConfig = sanitizeProviderConfig({
      ...(active.providerConfig || DEFAULT_PROVIDER_CONFIG),
      ...(isPlainObject(patch.providerConfig) ? patch.providerConfig : {}),
    });
    const projectModels = normalizeProjectModels(patch.projectModels ?? active.projectModels ?? []);
    const updatedConfig = {
      ...active,
      ...patch,
      id: active.id,
      base: cleanOptionalString(patch.baseUrl ?? patch.base, 2000) || active.base || '',
      apiKey: cleanOptionalString(patch.apiKey, 4000) || active.apiKey || '',
      projectModels,
      providerConfig,
    };

    const configs = settings.runtime.configs.map((config) => (config.id === active.id ? updatedConfig : config));
    const next = sanitizeSettingsShape({
      ...settings,
      runtime: {
        ...settings.runtime,
        configs,
      },
    });
    writeSettingsForScope(next, scope);
    return next;
  }

  resetSettings(scope?: RequestScope): StudioSettings {
    const defaults = cloneDefaultSettings();
    defaults.runtime.configs = [createDefaultRuntimeConfig()];
    defaults.runtime.activeConfigId = 'default';
    writeSettingsForScope(defaults, scope);
    return defaults;
  }

  buildRuntimeApiConfig(overrides: PlainObject = {}, scope?: RequestScope): RuntimeApiConfig {
    return buildRuntimeApiConfigInternal(overrides, scope);
  }

  buildSettingsResponse(settings?: StudioSettings) {
    const currentSettings = settings || this.readSettings();
    const active = getActiveRuntimeConfig(currentSettings);
    const projectModels = normalizeProjectModels(active?.projectModels || []);
    const { outboundProxy: _legacyOutboundProxy, ...publicRuntime } = currentSettings.runtime;

    // 从所有 enabled 配置中收集模型，附上 configId 和 configName
    const configModels: AvailableProjectModelsByCategory = {
      all: [],
      chat: [],
      image: [],
      video: [],
      audio: [],
    };
    const seenPairs = new Set<string>();
    const allConfigs: SettingsConfigEntry[] = currentSettings.runtime.configs || [];
    for (const config of allConfigs) {
      if (config.enabled === false) continue;
      const configId = String(config.id || '');
      const configName = String(config.name || config.label || config.id || '');
      const models = normalizeProjectModels(config.projectModels || []);
      for (const model of models) {
        if (!model.configured) continue;
        const pairKey = `${configId}::${model.modelId}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);
        const opt: AvailableProjectModelOption = {
          label: model.modelId,
          value: `${configId}::${model.modelId}`,
          modelId: model.modelId,
          configId,
          configName,
        };
        configModels.all.push(opt);
        if (model.type === 'chat') configModels.chat.push(opt);
        if (model.type === 'image') configModels.image.push(opt);
        if (model.type === 'video') configModels.video.push(opt);
        if (model.type === 'audio') configModels.audio.push(opt);
      }
    }

    return {
      version: currentSettings.version,
      ui: currentSettings.ui,
      runtime: {
        ...publicRuntime,
        configs: currentSettings.runtime.configs.map((config) => ({
          ...config,
          apiKey: undefined,
          apiKeySet: Boolean(config.apiKey),
        })),
      },
      workflow: currentSettings.workflow,
      activeConfig: active
        ? {
            ...active,
            apiKey: '',
            apiKeySet: Boolean(active.apiKey),
          }
        : null,
      apiKeySet: Boolean(active?.apiKey),
      baseUrl: active?.base || 'https://api.openai.com/v1',
      projectModels,
      providerConfig: sanitizeProviderConfig(active?.providerConfig || DEFAULT_PROVIDER_CONFIG),
      availableProjectModels: configModels,
    };
  }

  buildStudioSettingsResponse(settings?: StudioSettings) {
    const currentSettings = settings || this.readSettings();
    return {
      version: currentSettings.version,
      migrations: currentSettings.migrations,
      ui: currentSettings.ui,
      runtime: {
        ...currentSettings.runtime,
        configs: currentSettings.runtime.configs
          .map((config) => sanitizeApiConfigForPublic(config))
          .filter((config): config is PublicSettingsConfigEntry => config !== null),
      },
      workflow: currentSettings.workflow,
    };
  }

  async fetchModelsFromProvider({ apiKey, baseUrl, providerConfig }: FetchModelsInput): Promise<ClassifiedModels> {
    if (!apiKey) {
      throw new ValidationError('SETTINGS_API_KEY_REQUIRED', '请先在 Studio 设置页配置 API 密钥');
    }

    const providerBase = baseUrl || 'https://api.openai.com/v1';
    await assertSafeProviderBaseUrl(providerBase, 'Base URL');

    const sanitizedProviderConfig = sanitizeProviderConfig(providerConfig || DEFAULT_PROVIDER_CONFIG);
    const adapter = getProviderAdapter();
    const request = adapter.buildRawRequest({
      apiKey,
      providerConfig: sanitizedProviderConfig,
      baseUrl: providerBase,
      endpoint: providerConfig?.modelsEndpoint || '/models',
      signal: AbortSignal.timeout(15000),
    });
    await assertSafeProviderBaseUrl(request.url, 'Models Endpoint URL');
    if (nativeSessionEnabled() && new URL(request.url).origin !== new URL(providerBase).origin) {
      throw new ValidationError('NATIVE_CONNECTION_CHANGED', '模型接口必须与连接地址同源');
    }
    const { 'Content-Type': _ignoredContentType, ...headersWithoutContentType } = request.options.headers;
    const requestOptions: RequestInit = {
      ...request.options,
      headers: headersWithoutContentType,
      ...(nativeSessionEnabled() ? { redirect: 'error' } : {}),
    };

    let response: Response;
    try {
      response = await proxyAwareFetch(request.url, requestOptions);
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw toProviderError(
        error,
        timedOut ? 'SETTINGS_CONNECTION_TIMEOUT' : 'SETTINGS_CONNECTION_UNREACHABLE',
        request.url,
      );
    }

    if (!response.ok) {
      const code =
        response.status === 401 || response.status === 403
          ? 'SETTINGS_MODEL_LIST_AUTH_FAILED'
          : response.status === 404
            ? 'SETTINGS_MODEL_LIST_NOT_FOUND'
            : 'PROVIDER_FETCH_FAILED';
      throw new ProviderError(code, await parseProviderErrorResponse(response, '获取模型失败'));
    }

    const data: unknown = await response.json();
    if (!isPlainObject(data) || !Array.isArray(data.data)) {
      throw new ProviderError('SETTINGS_MODEL_LIST_INVALID', '模型接口返回的列表格式无效');
    }
    const rawModels = data.data;
    const allModels = rawModels
      .filter((model) => Boolean(getProviderModelId(model)))
      .sort((left, right) => String(getProviderModelId(left)).localeCompare(String(getProviderModelId(right))));

    return classifyModels(allModels, providerConfig);
  }
}

export const settingsRepository = new SettingsRepository();
