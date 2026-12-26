import type { MutableRefObject } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudioSettingsState } from '@/features/settings';
import {
  checkSettingsServer,
  loadRuntimeCapabilities,
  loadStudioSettings,
  mapLegacyStreamingMode,
  type StreamMode,
  type StudioSettingsPayload,
  saveStudioSettings,
  testSettingsConnection,
  type WorkflowConcurrencySettingsPayload,
} from '@/features/settings';
import type { RuntimeCapabilities } from '@/shared/runtime';
import { debouncedSaveJSON } from '@/shared/runtime';
import type { ApiConfig, ThemeMode } from '@/shared/types';

type UseAppBootstrapParams = {
  hydratedRef: MutableRefObject<boolean>;
  setThemeMode: (theme: ThemeMode) => void;
  settings: StudioSettingsState;
  themeMode: ThemeMode;
};

function buildStudioSettingsPayload(params: {
  activeConfigId: string;
  apiConfigs: ApiConfig[];
  imageStreamingMode: StreamMode;
  workflowConcurrency: WorkflowConcurrencySettingsPayload;
  themeMode: ThemeMode;
  videoStreamingMode: StreamMode;
}): StudioSettingsPayload {
  return {
    ui: {
      theme: params.themeMode,
      imageStreamingMode: params.imageStreamingMode,
      videoStreamingMode: params.videoStreamingMode,
    },
    runtime: {
      configs: params.apiConfigs,
      activeConfigId: params.activeConfigId,
    },
    workflow: {
      concurrency: params.workflowConcurrency,
    },
  };
}

export function mergePersistedApiConfigs(frontendConfigs: ApiConfig[], backendConfigs: ApiConfig[]): ApiConfig[] {
  const backendById = new Map(backendConfigs.map((config) => [config.id, config]));
  const merged = frontendConfigs.map((frontendConfig) => {
    const backendConfig = backendById.get(frontendConfig.id);
    if (!backendConfig) return frontendConfig;
    backendById.delete(frontendConfig.id);
    return {
      ...frontendConfig,
      ...backendConfig,
    };
  });

  return [...merged, ...backendById.values()];
}

export function useAppBootstrap(params: UseAppBootstrapParams) {
  const { settings } = params;
  const [splashDone, setSplashDone] = useState(false);
  const [bootstrapStageLabel, setBootstrapStageLabel] = useState('正在连接本地创作引擎…');
  const [runtimeCapabilities, setRuntimeCapabilities] = useState<RuntimeCapabilities | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [bootstrapMode, setBootstrapMode] = useState<'pending' | 'server' | 'browser-only' | 'blocked'>('pending');
  const bootstrappedRef = useRef(false);
  const activeRuntimeRef = useRef<RuntimeCapabilities | null>(null);

  const finishSplash = useCallback(() => {
    setBootstrapStageLabel('工作室已就绪');
    setSplashDone(true);
  }, []);

  const applyActiveConfig = useCallback(
    (cfgs: ApiConfig[], activeId: string) => {
      const config = cfgs.find((item) => item.id === activeId);
      if (!config) return;

      params.settings.setBase(config.base);
      params.settings.setApiKey(config.apiKey);
      params.settings.setModels(config.models);

      if (config.models.length === 0 && config.base && (config.apiKey || config.apiKeySet)) {
        // Discover remote models asynchronously so slow providers never block cold start.
        void testSettingsConnection(
          'use-stored',
          config.base,
          config.id,
          config.providerConfig as Record<string, unknown> | undefined,
        )
          .then((result) => {
            if (!result.success) return;
            const nextModels = result.models;
            if (nextModels.length > 0) {
              params.settings.setModels(nextModels);
              params.settings.setApiConfigs((prev) =>
                prev.map((item) => (item.id === config.id ? { ...item, models: nextModels } : item)),
              );
            }
            params.settings.addLog('success', `启动时自动加载 ${nextModels.length} 个模型`);
          })
          .catch(() => {
            // Ignore auto-discovery failures during bootstrap.
          });
      } else if (config.models.length > 0) {
        params.settings.addLog('success', `已加载 ${config.models.length} 个缓存模型`);
      }
    },
    [params.settings],
  );

  const hydrateWorkspace = useCallback(
    (runtime: RuntimeCapabilities | null, loadedSettings: StudioSettingsPayload | null) => {
      if (!runtime) {
        params.hydratedRef.current = false;
        setBootstrapError('无法确认登录状态，请刷新重试。');
        setBootstrapMode('blocked');
        finishSplash();
        return runtime;
      }

      let cfgs = settings.apiConfigs;
      let activeId = settings.activeConfigId;

      if (loadedSettings) {
        if (loadedSettings.runtime?.configs?.length) {
          cfgs = mergePersistedApiConfigs(cfgs, loadedSettings.runtime.configs as ApiConfig[]);
          params.settings.setApiConfigs(cfgs);
        }
        if (loadedSettings.runtime?.activeConfigId) {
          activeId = loadedSettings.runtime.activeConfigId;
          params.settings.setActiveConfigId(activeId);
        }
        if (loadedSettings.ui?.theme) params.setThemeMode(loadedSettings.ui.theme);
        if (loadedSettings.workflow?.concurrency) {
          params.settings.setWorkflowConcurrency(loadedSettings.workflow.concurrency);
        }
        if (loadedSettings.ui?.imageStreamingMode) {
          params.settings.setImageStreamingMode(mapLegacyStreamingMode(loadedSettings.ui.imageStreamingMode));
        }
        if (loadedSettings.ui?.videoStreamingMode) {
          params.settings.setVideoStreamingMode(mapLegacyStreamingMode(loadedSettings.ui.videoStreamingMode));
        }
        params.settings.addLog('success', '已从本地存储恢复设置');
      }

      applyActiveConfig(cfgs, activeId);
      params.hydratedRef.current = true;
      setBootstrapError(null);
      setBootstrapMode('server');
      finishSplash();
      return runtime;
    },
    [applyActiveConfig, finishSplash, params, settings.activeConfigId, settings.apiConfigs],
  );

  useEffect(() => {
    if (!params.hydratedRef.current) return;
    const snapshot = buildStudioSettingsPayload({
      activeConfigId: settings.activeConfigId,
      apiConfigs: settings.apiConfigs,
      imageStreamingMode: settings.imageStreamingMode,
      workflowConcurrency: settings.workflowConcurrency,
      themeMode: params.themeMode,
      videoStreamingMode: settings.videoStreamingMode,
    });

    debouncedSaveJSON(
      'ai_configs',
      settings.apiConfigs.map((config) => ({
        ...config,
        apiKey: '',
        apiKeySet: Boolean(config.apiKeySet || config.apiKey),
      })),
    );
    debouncedSaveJSON('ai_active_config', settings.activeConfigId);
    debouncedSaveJSON('ai_theme', params.themeMode);
    debouncedSaveJSON('ai_image_streaming_mode', settings.imageStreamingMode);
    debouncedSaveJSON('ai_video_streaming_mode', settings.videoStreamingMode);

    void saveStudioSettings(snapshot);
  }, [
    params.hydratedRef,
    params.themeMode,
    settings.activeConfigId,
    settings.apiConfigs,
    settings.imageStreamingMode,
    settings.videoStreamingMode,
    settings.workflowConcurrency,
  ]);

  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;

    const init = async () => {
      const serverOk = await checkSettingsServer().catch(() => false);

      if (serverOk) {
        setBootstrapStageLabel('正在恢复工作区与模型配置…');
        const [runtime, loadedSettings] = await Promise.all([
          loadRuntimeCapabilities().catch(() => null),
          loadStudioSettings().catch(() => null),
        ]);
        activeRuntimeRef.current = runtime;
        setRuntimeCapabilities(runtime);
        settings.addLog('success', '本地存储服务已连接');
        hydrateWorkspace(runtime, loadedSettings);
        return;
      }

      settings.addLog('info', '本地存储未启动，数据将保存在此浏览器。');
      if (!import.meta.env.DEV) {
        params.hydratedRef.current = false;
        setBootstrapError('无法进入工作区，请重试连接。');
        setBootstrapMode('blocked');
        finishSplash();
        return;
      }

      params.hydratedRef.current = true;
      setBootstrapError(null);
      setBootstrapMode('browser-only');
      finishSplash();
    };

    void init();
  }, [finishSplash, hydrateWorkspace, params.hydratedRef, settings]);

  const refreshRuntimeCapabilities = useCallback(async () => {
    const runtime = await loadRuntimeCapabilities().catch(() => null);
    activeRuntimeRef.current = runtime;
    setRuntimeCapabilities(runtime);
    if (!runtime && bootstrapMode !== 'browser-only') {
      params.hydratedRef.current = false;
      setBootstrapError('无法确认登录状态，请刷新重试。');
      setBootstrapMode('blocked');
    } else if (runtime) {
      setBootstrapError(null);
      setBootstrapMode('server');
    }
    return runtime;
  }, [bootstrapMode, params.hydratedRef]);

  return {
    bootstrapError,
    bootstrapMode,
    bootstrapStageLabel,
    refreshRuntimeCapabilities,
    runtimeCapabilities,
    splashDone,
  };
}
