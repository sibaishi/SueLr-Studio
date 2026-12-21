import type { Dispatch, SetStateAction } from 'react';
import { useCallback, useMemo } from 'react';
import { normalizeProjectModels } from '@/domains/workflow/lib/projectModels';
import { DEFAULT_PROVIDER_CONFIG } from '@/shared/providers';
import type { ApiConfig, ModelInfo, ProjectModel, ProviderConfig } from '@/shared/types';
import { DEFAULT_IMAGE_TIMEOUT_MS } from '@/shared/workflow/image-timeouts';
import { testSettingsConnection } from './api';

type SettingsPanelControllerParams = {
  activeConfigId: string;
  apiConfigs: ApiConfig[];
  apiKey: string;
  base: string;
  testConnectionRequest?: typeof testSettingsConnection;
  addLog: (level: string, message: string) => void;
  setApiConfigs: Dispatch<SetStateAction<ApiConfig[]>>;
  setApiKey: (value: string) => void;
  setBase: (value: string) => void;
  setModels: (models: ModelInfo[]) => void;
};

export function useSettingsPanelController({
  activeConfigId,
  apiConfigs,
  apiKey,
  base,
  addLog,
  setApiConfigs,
  setApiKey,
  setBase,
  setModels,
  testConnectionRequest = testSettingsConnection,
}: SettingsPanelControllerParams) {
  const activeConfig = useMemo(
    () => apiConfigs.find((config) => config.id === activeConfigId),
    [activeConfigId, apiConfigs],
  );

  const providerConfig = useMemo<ProviderConfig>(
    () => ({
      ...DEFAULT_PROVIDER_CONFIG,
      ...activeConfig?.providerConfig,
      authType: activeConfig?.providerConfig?.authType ?? DEFAULT_PROVIDER_CONFIG.authType,
      videoMode: activeConfig?.providerConfig?.videoMode ?? DEFAULT_PROVIDER_CONFIG.videoMode,
      videoEndpoint: activeConfig?.providerConfig?.videoEndpoint ?? DEFAULT_PROVIDER_CONFIG.videoEndpoint,
      imageEndpoint: activeConfig?.providerConfig?.imageEndpoint ?? DEFAULT_PROVIDER_CONFIG.imageEndpoint,
      imageEditEndpoint: activeConfig?.providerConfig?.imageEditEndpoint ?? DEFAULT_PROVIDER_CONFIG.imageEditEndpoint,
      imageTimeoutMs:
        activeConfig?.providerConfig?.imageTimeoutMs ??
        DEFAULT_PROVIDER_CONFIG.imageTimeoutMs ??
        DEFAULT_IMAGE_TIMEOUT_MS,
      chatEndpoint: activeConfig?.providerConfig?.chatEndpoint ?? DEFAULT_PROVIDER_CONFIG.chatEndpoint,
      modelsEndpoint:
        activeConfig?.providerConfig?.modelsEndpoint ?? DEFAULT_PROVIDER_CONFIG.modelsEndpoint ?? '/v1/models',
      customHeaderName:
        activeConfig?.providerConfig?.customHeaderName ?? DEFAULT_PROVIDER_CONFIG.customHeaderName ?? '',
      customPrefix: activeConfig?.providerConfig?.customPrefix ?? DEFAULT_PROVIDER_CONFIG.customPrefix ?? '',
    }),
    [activeConfig?.providerConfig],
  );

  const updateActiveConfig = useCallback(
    (patch: Partial<ApiConfig>) => {
      if (!activeConfigId) return;
      setApiConfigs((prev) => prev.map((config) => (config.id === activeConfigId ? { ...config, ...patch } : config)));
    },
    [activeConfigId, setApiConfigs],
  );

  const updateProviderConfig = useCallback(
    (patch: Partial<ProviderConfig>) => {
      updateActiveConfig({
        providerConfig: {
          ...(activeConfig?.providerConfig ?? DEFAULT_PROVIDER_CONFIG),
          ...patch,
        },
      });
    },
    [activeConfig?.providerConfig, updateActiveConfig],
  );

  const setActiveConfigName = useCallback(
    (value: string) => {
      updateActiveConfig({ name: value });
    },
    [updateActiveConfig],
  );

  const setConnectionBase = useCallback(
    (value: string) => {
      setBase(value);
      updateActiveConfig({ base: value });
    },
    [setBase, updateActiveConfig],
  );

  const setConnectionApiKey = useCallback(
    (value: string) => {
      setApiKey(value);
      updateActiveConfig({ apiKey: value });
    },
    [setApiKey, updateActiveConfig],
  );

  const setProviderAuthType = useCallback(
    (value: ProviderConfig['authType']) => {
      updateProviderConfig({ authType: value });
    },
    [updateProviderConfig],
  );

  const setProviderModelsEndpoint = useCallback(
    (value: string) => {
      updateProviderConfig({ modelsEndpoint: value });
    },
    [updateProviderConfig],
  );

  const setProviderVideoEndpoint = useCallback(
    (value: string) => {
      updateProviderConfig({ videoEndpoint: value || DEFAULT_PROVIDER_CONFIG.videoEndpoint });
    },
    [updateProviderConfig],
  );

  const setProviderCustomHeaderName = useCallback(
    (value: string) => {
      updateProviderConfig({ customHeaderName: value });
    },
    [updateProviderConfig],
  );

  const setProviderCustomPrefix = useCallback(
    (value: string) => {
      updateProviderConfig({ customPrefix: value });
    },
    [updateProviderConfig],
  );

  const setProviderImageTimeoutMs = useCallback(
    (value: string) => {
      updateProviderConfig({
        imageTimeoutMs: Math.max(
          1000,
          Number(value) || DEFAULT_PROVIDER_CONFIG.imageTimeoutMs || DEFAULT_IMAGE_TIMEOUT_MS,
        ),
      });
    },
    [updateProviderConfig],
  );

  const setProjectModels = useCallback(
    (nextModels: ProjectModel[]) => {
      updateActiveConfig({ projectModels: normalizeProjectModels(nextModels) });
    },
    [updateActiveConfig],
  );

  const updateProjectModels = useCallback(
    (projectModels: ProjectModel[], modelIds: string[], patch: Partial<ProjectModel>) => {
      const ids = new Set(modelIds);
      const updatedAt = Date.now();
      setProjectModels(
        projectModels.map((model) => (ids.has(model.modelId) ? { ...model, ...patch, updatedAt } : model)),
      );
    },
    [setProjectModels],
  );

  const testConnectionAndSyncModels = useCallback(
    async (isCurrent: () => boolean) => {
      addLog('info', `测试连接: ${base}`);
      try {
        const result = await testConnectionRequest(
          apiKey || 'use-stored',
          base,
          activeConfig?.id,
          activeConfig?.providerConfig as Record<string, unknown> | undefined,
        );
        if (!isCurrent()) return null;
        if (!result.success) {
          addLog('error', result.error || '连接测试失败');
          return result;
        }
        const nextModels = result.models;
        setModels(nextModels);
        updateActiveConfig({ models: nextModels });
        addLog('success', `连接成功，发现 ${nextModels.length} 个模型`);
        return result;
      } catch (error) {
        if (!isCurrent()) return null;
        const message = error instanceof Error ? error.message : '连接测试失败';
        addLog('error', message);
        return { success: false, models: [], error: message, errorCode: undefined };
      }
    },
    [activeConfig?.providerConfig, addLog, apiKey, base, setModels, testConnectionRequest, updateActiveConfig],
  );

  return {
    activeConfig,
    providerConfig,
    setActiveConfigName,
    setConnectionApiKey,
    setConnectionBase,
    setProjectModels,
    setProviderAuthType,
    setProviderCustomHeaderName,
    setProviderCustomPrefix,
    setProviderImageTimeoutMs,
    setProviderModelsEndpoint,
    setProviderVideoEndpoint,
    testConnectionAndSyncModels,
    updateProjectModels,
  };
}
