import { useMemo, useRef, useState } from 'react';
import { THEME_LABELS } from '@/app/theme/constants';
import {
  createImportedProjectModels,
  createManualProjectModel,
  normalizeProjectModels,
} from '@/domains/workflow/lib/projectModels';
import type { SettingsPanelProps } from '@/features/settings';
import { useSettingsPanelController } from '@/features/settings';
import type { ApiConfig, ModelInfo, ProjectModel, ProviderConfig } from '@/shared/types';
import { GlassHost } from '@/ui/GlassSurface';
import { Badge } from '@/ui/PanelPrimitives';
import { themeColors as T } from '@/ui/theme';
import { ConnectionSettingsSection } from './ConnectionSettingsSection';
import { DefaultsSection } from './DefaultsSection';
import { DiagnosticsSection } from './DiagnosticsSection';
import { ModelsSection } from './ModelsSection';
import { OverviewSection } from './settings-panel/OverviewSection';
import { SettingsNavigationSidebar } from './settings-panel/SettingsNavigationSidebar';
import { SettingsSystemOverviewAside } from './settings-panel/SettingsSystemOverviewAside';
import { buildSettingsModules, computeConfigStats } from './settings-panel/settingsModules';
import { useOutboundProxy } from './settings-panel/useOutboundProxy';
import { useStorageAndBackend } from './settings-panel/useStorageAndBackend';
import { projectSettingsServices, type SettingsPanelServices } from './settingsPanelServices';
import type { SettingsActions, SettingsModuleMeta, SettingsViewModel } from './shared';
import { eyebrowStyle, fuzzyMatch, sectionTitleStyle } from './styles';
import './settings-panel.css';

export function SettingsPanel({
  initialModule = 'overview',
  apiConfigs,
  setApiConfigs,
  activeConfigId,
  setActiveConfigId: _setActiveConfigId,
  applyConfig,
  addNewConfig,
  deleteConfig,
  toggleConfigEnabled,
  base,
  apiKey,
  setBase,
  setApiKey,
  models,
  setModels,
  addLog,
  logs,
  onClearLogs,
  themeMode,
  setThemeMode,
  edgeStyle,
  setEdgeStyle,
  workflowConcurrency,
  setWorkflowConcurrency,
  projectBusy,
  services = projectSettingsServices,
}: SettingsPanelProps & { services?: SettingsPanelServices }) {
  const [projectModelSearch, setProjectModelSearch] = useState('');
  const [discoveries, setDiscoveries] = useState<Record<string, ModelInfo[]>>({});
  const [selectedImports, setSelectedImports] = useState<string[]>([]);
  const [activeModule, setActiveModule] = useState<SettingsModuleMeta['id']>(
    initialModule === 'connection' || initialModule === 'models' ? initialModule : 'overview',
  );
  const [connectionStatus, setConnectionStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [connectionResult, setConnectionResult] = useState('');
  const connectionDismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const {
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
  } = useSettingsPanelController({
    activeConfigId,
    apiConfigs,
    apiKey,
    base,
    addLog,
    setApiConfigs,
    setApiKey,
    setBase,
    setModels,
    testConnectionRequest: services.testSettingsConnection,
  });

  const {
    storageSettings,
    storagePathDraft,
    setStoragePathDraft,
    storagePathPicking,
    storageSettingsLoading,
    storageSettingsSaving,
    clientDownloadDirectory,
    backendRestarting,
    runtimeCapabilities,
    canSelectDirectory,
    canRestartBackend,
    saveStoragePath,
    resetStoragePath,
    pickStoragePath,
    restartBackend,
  } = useStorageAndBackend({ addLog, projectBusy, services });

  const {
    outboundProxySettings,
    setOutboundProxyMode,
    setOutboundProxyHttpProxy,
    setOutboundProxyHttpsProxy,
    setOutboundProxyNoProxy,
  } = useOutboundProxy(services);

  const projectModels = useMemo(
    () => normalizeProjectModels(activeConfig?.projectModels || []),
    [activeConfig?.projectModels],
  );
  const configStats = useMemo(() => computeConfigStats(apiConfigs), [apiConfigs]);
  const importedIds = useMemo(() => new Set(projectModels.map((model) => model.modelId)), [projectModels]);
  const importableModels = useMemo(
    () => (discoveries[activeConfigId] ?? activeConfig?.models ?? []).filter((model) => !importedIds.has(model.id)),
    [activeConfigId, activeConfig?.models, discoveries, importedIds],
  );
  const filteredProjectModels = useMemo(
    () => projectModels.filter((model) => fuzzyMatch(model.modelId, projectModelSearch)),
    [projectModelSearch, projectModels],
  );
  const themeOptions = Object.entries(THEME_LABELS).map(([value, label]) => ({ label, value }));

  const updateConfig = (patch: Partial<ApiConfig>) => {
    if (!activeConfigId) return;
    setApiConfigs((prev) => prev.map((config) => (config.id === activeConfigId ? { ...config, ...patch } : config)));
  };

  const updateProviderConfig = (patch: Partial<ProviderConfig>) => {
    updateConfig({ providerConfig: { ...providerConfig, ...patch } });
  };

  const updateProjectModelAction = (modelId: string, patch: Partial<ProjectModel>) => {
    updateProjectModels(projectModels, [modelId], patch);
  };

  const testConnection = async () => {
    if (connectionDismissTimer.current) {
      clearTimeout(connectionDismissTimer.current);
      connectionDismissTimer.current = null;
    }
    setConnectionStatus('testing');
    setConnectionResult('');
    try {
      const nextModels = await testConnectionAndSyncModels();
      if (nextModels.length > 0) {
        const byId = new Map(nextModels.map((model) => [model.id, model]));
        const discoveredModels = Array.from(byId.values()).sort((left, right) => left.id.localeCompare(right.id));
        setDiscoveries((previous) => ({ ...previous, [activeConfigId]: discoveredModels }));
        setConnectionStatus('success');
        setConnectionResult(`${nextModels.length} 个模型`);
      } else {
        setConnectionStatus('error');
        setConnectionResult('未发现模型');
      }
    } catch {
      setConnectionStatus('error');
      setConnectionResult('连接失败');
    }
    connectionDismissTimer.current = setTimeout(() => {
      setConnectionStatus('idle');
      setConnectionResult('');
      connectionDismissTimer.current = null;
    }, 3000);
  };

  const addConfig = () => {
    const id = addNewConfig();
    _setActiveConfigId(id);
    setBase('');
    setApiKey('');
    setModels([]);
    setSelectedImports([]);
  };

  const importSelectedModels = () => {
    if (selectedImports.length === 0) return;
    const selected = new Set(selectedImports);
    setProjectModels(
      createImportedProjectModels(
        importableModels.filter((model) => selected.has(model.id)),
        projectModels,
      ),
    );
    setSelectedImports([]);
    addLog('success', `已导入 ${selectedImports.length} 个模型条目`);
  };

  const addManualProjectModel = (modelId: string, type: ProjectModel['type']) => {
    const trimmed = modelId.trim();
    if (!trimmed || !type) return;
    if (projectModels.some((model) => model.modelId === trimmed)) {
      addLog('warn', `模型 ${trimmed} 已存在`);
      return;
    }
    const next = createManualProjectModel(trimmed, type, projectModels);
    setProjectModels(next);
    addLog('success', `已添加模型 ${trimmed}，请完善接口配置`);
  };

  const removeProjectModels = (modelIds: string[]) => {
    const ids = new Set(modelIds);
    setProjectModels(projectModels.filter((model) => !ids.has(model.modelId)));
  };

  const hasConnectionDetails = Boolean(base.trim() && (apiKey.trim() || activeConfig?.apiKeySet));
  const connectionLabel = hasConnectionDetails ? '已填写连接信息' : '待配置';

  const modules = buildSettingsModules({
    configCount: configStats.total,
    connectionLabel,
    projectModelCount: projectModels.length,
    themeMode,
    logCount: logs.length,
  });

  const activeModuleMeta = modules.find((module) => module.id === activeModule) || modules[0];

  const view: SettingsViewModel = {
    activeConfig,
    activeConfigId,
    activeModule,
    apiConfigs,
    apiKey,
    base,
    filteredProjectModels,
    importableModels,
    logSummary: [],
    logs,
    models,
    providerConfig,
    projectModelSearch,
    projectModels,
    selectedImports,
    storagePathDraft,
    storageSettings,
    clientDownloadDirectory,
    storagePathPicking,
    storageSettingsLoading,
    storageSettingsSaving,
    backendRestarting,
    projectBusy,
    outboundProxySettings,
    runtimeCapabilities,
    canRestartBackend,
    canSelectDirectory,
    connectionStatus,
    connectionResult,
    themeMode,
    themeOptions,
    edgeStyle,
    workflowConcurrency,
  };

  const actions: SettingsActions = {
    addConfig,
    addLog,
    addManualProjectModel,
    applyConfig,
    deleteConfig,
    importSelectedModels,
    onClearLogs,
    clearClientDownloadDirectory: resetStoragePath,
    pickStoragePath,
    removeProjectModels,
    resetStoragePath,
    restartBackend,
    saveStoragePath,
    setActiveConfigName,
    setActiveModule,
    setApiConfigs,
    setApiKey,
    setBase,
    setConnectionApiKey,
    setConnectionBase,
    setModels,
    setWorkflowConcurrency,
    setProjectModelSearch,
    setProviderAuthType,
    setProviderCustomHeaderName,
    setProviderCustomPrefix,
    setProviderImageTimeoutMs,
    setProviderModelsEndpoint,
    setProviderVideoEndpoint,
    setSelectedImports,
    setStoragePathDraft,
    setThemeMode,
    setEdgeStyle,
    testConnection,
    toggleConfigEnabled,
    updateConfig,
    updateProjectModel: updateProjectModelAction,
    updateProjectModels: (ids, patch) => updateProjectModels(projectModels, ids, patch),
    updateProviderConfig,
    setOutboundProxyMode,
    setOutboundProxyHttpProxy,
    setOutboundProxyHttpsProxy,
    setOutboundProxyNoProxy,
  };

  const workspaceContent = {
    overview: (
      <OverviewSection
        apiConfigs={apiConfigs}
        configStats={configStats}
        connectionLabel={connectionLabel}
        onSelectModule={setActiveModule}
      />
    ),
    connection: <ConnectionSettingsSection T={T as unknown as Record<string, string>} actions={actions} view={view} />,
    models: <ModelsSection T={T as unknown as Record<string, string>} actions={actions} view={view} />,
    workspace: <DefaultsSection actions={actions} view={view} />,
    diagnostics: <DiagnosticsSection T={T as unknown as Record<string, string>} actions={actions} view={view} />,
  }[activeModule];

  return (
    <div
      className="workflow-page"
      data-testid="settings-page"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
        minWidth: 0,
        overflow: 'hidden',
        gap: 'var(--ui-space-3)',
        padding: 'var(--ui-space-3)',
      }}
    >
      <GlassHost as="div" className="settings-panel__header modal-inset-panel">
        <div className="settings-panel__identity">
          <div style={eyebrowStyle()}>Studio Settings</div>
          <h2 style={{ ...sectionTitleStyle(), marginTop: 'var(--ui-space-2)' }}>工作室设置</h2>
          <p className="settings-panel__description">集中管理连接、模型、工作室偏好与运行诊断。</p>
        </div>

        <div className="settings-panel__status">
          <div className="settings-panel__active-config">
            <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>当前配置</div>
            <div
              style={{
                fontSize: 13,
                fontWeight: 700,
                color: 'var(--color-text-primary)',
                marginTop: 'var(--ui-space-1)',
              }}
            >
              {activeConfig?.name || '未命名配置'}
            </div>
          </div>
          <div className="settings-panel__badges">
            <Badge accent={hasConnectionDetails ? T.blue : T.orange}>{connectionLabel}</Badge>
            <Badge accent={models.length > 0 ? T.blue : undefined}>{models.length} 个已发现</Badge>
          </div>
        </div>
      </GlassHost>

      <div
        className="workflow-shell"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(240px, 280px) minmax(0, 1fr) minmax(260px, 300px)',
          gap: 'var(--ui-space-3)',
          minHeight: 0,
          flex: 1,
          overflow: 'hidden',
          padding: 0,
        }}
      >
        <SettingsNavigationSidebar
          modules={modules}
          activeModule={activeModule}
          activeModuleMeta={activeModuleMeta}
          onSelectModule={setActiveModule}
        />

        <GlassHost
          as="main"
          className="modal-inset-panel"
          style={{ padding: 'var(--ui-space-3)', overflow: 'auto', minWidth: 0 }}
        >
          <div className="flex-col" style={{ gap: 'var(--ui-space-3)' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: 'var(--ui-space-3)',
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={eyebrowStyle()}>{activeModuleMeta.label}</div>
                <h2 style={{ ...sectionTitleStyle(), marginTop: 'var(--ui-space-2)' }}>{activeModuleMeta.desc}</h2>
              </div>
              <Badge accent={activeModuleMeta.accent}>{activeModuleMeta.stat}</Badge>
            </div>
            {workspaceContent}
          </div>
        </GlassHost>

        <SettingsSystemOverviewAside configStats={configStats} themeMode={themeMode} />
      </div>
    </div>
  );
}
