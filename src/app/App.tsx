import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from '@/app/bootstrap/ErrorBoundary';
import type { ModelOption } from '@/domains/workflow/lib/projectModels';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { useStudioSettingsState } from '@/features/settings';
import type { ModelLibraryEntry } from '@/features/settings/components/connectionGuidance';
import { SettingsModal } from '@/features/settings/components/SettingsModal';
import { ResolvedThemeContext } from '@/providers/ThemeContext';
import { ToastProvider } from '@/providers/ToastContext';
import { getModelDisplayName, getModelGroupName } from '@/shared/providers/model-routing';
import { ErrorPanel } from '@/ui/FeedbackPrimitives';
import { SplashScreen } from './bootstrap/SplashScreen';
import { useAppBootstrap } from './bootstrap/useAppBootstrap';
import { useThemeState } from './theme/useThemeState';
import '@/domains/workflow/index.css';

import WorkflowPage from '@/domains/workflow/App';

const SettingsPanel = lazy(() =>
  import('@/features/settings/components/SettingsPanel').then((module) => ({ default: module.SettingsPanel })),
);
const FirstRunOnboarding = lazy(() =>
  import('@/features/settings/components/FirstRunOnboarding').then((module) => ({
    default: module.FirstRunOnboarding,
  })),
);

function BootstrapBlocker({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <ErrorPanel data-testid="bootstrap-blocker" title="无法连接本地服务" onRetry={onRetry}>
      {message || '请刷新重试。'}
    </ErrorPanel>
  );
}

export default function App() {
  const hydratedRef = useRef(false);
  const { theme, themeMode, setThemeMode } = useThemeState();
  const settings = useStudioSettingsState();
  const workflowBusy = useWorkflowStore((state) => state.isExecuting);
  const [onboardingModelEntry, setOnboardingModelEntry] = useState<ModelLibraryEntry>();
  const [settingsModule, setSettingsModule] = useState<'overview' | 'connection' | 'models' | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState(
    () => localStorage.getItem('suelr_onboarding_dismissed') === 'true',
  );
  const projectBusy = workflowBusy;

  const [splashHidden, setSplashHidden] = useState(false);
  const { bootstrapError, bootstrapMode, bootstrapStageLabel, runtimeCapabilities, splashDone } = useAppBootstrap({
    hydratedRef,
    setThemeMode,
    settings,
    themeMode,
  });
  const hasUsableConfig = settings.apiConfigs.some(
    (config) =>
      Boolean(config.base && (config.apiKey || config.apiKeySet)) &&
      (config.projectModels || []).some((model) => model.configured),
  );
  const canEnterWorkspace = Boolean(bootstrapMode === 'browser-only' || runtimeCapabilities);
  const showBootstrapBlocker = Boolean(splashHidden && !canEnterWorkspace);
  const showOnboarding = canEnterWorkspace && splashHidden && !hasUsableConfig && !onboardingDismissed;

  const handleToggleTheme = () => {
    const modes = ['dark', 'light', 'system'] as const;
    setThemeMode(modes[(modes.indexOf(themeMode) + 1) % modes.length]);
  };

  useEffect(() => {
    const grouped: Record<'all' | 'chat' | 'image' | 'video' | 'audio' | 'midjourney', ModelOption[]> = {
      all: [],
      chat: [],
      image: [],
      video: [],
      audio: [],
      midjourney: [],
    };
    for (const model of settings.configuredProjectModels) {
      const option = {
        label: getModelDisplayName(model),
        value: model.id,
        modelId: getModelDisplayName(model),
        configId: model.configId,
        group: getModelGroupName(model),
      };
      grouped.all.push(option);
      grouped[model.cat].push(option);
    }
    useWorkflowStore.getState().setProjectModels(settings.apiConfigs.flatMap((c) => c.projectModels || []));
    useWorkflowStore.getState().setAvailableModels(grouped);
    useWorkflowStore.setState({ workflowRuntimeConfigs: settings.apiConfigs });
  }, [settings.apiConfigs, settings.configuredProjectModels]);

  useEffect(() => {
    useWorkflowStore.setState({ edgeStyle: settings.edgeStyle });
  }, [settings.edgeStyle]);

  useEffect(() => {
    const updaterApi = window.electronAPI?.updater;
    if (!updaterApi?.onOpenUpdatePanel) return;
    return updaterApi.onOpenUpdatePanel(() => {
      setSettingsModule('overview');
    });
  }, []);

  const closeSettings = () => {
    setOnboardingModelEntry(undefined);
    setSettingsModule(null);
  };

  return (
    <ResolvedThemeContext.Provider value={theme}>
      <ToastProvider>
        {!splashHidden && (
          <SplashScreen done={splashDone} statusLabel={bootstrapStageLabel} onHidden={() => setSplashHidden(true)} />
        )}
        {showBootstrapBlocker && (
          <BootstrapBlocker
            message={bootstrapError}
            onRetry={() => {
              window.location.reload();
            }}
          />
        )}
        {showOnboarding && (
          <ErrorBoundary>
            <Suspense fallback={null}>
              <FirstRunOnboarding
                activeConfigId={settings.activeConfigId}
                addLog={settings.addLog}
                addNewConfig={settings.addNewConfig}
                apiConfigs={settings.apiConfigs}
                applyConfig={settings.applyConfig}
                onComplete={(modelEntry) => {
                  if (modelEntry) {
                    setOnboardingModelEntry(modelEntry);
                    setSettingsModule('models');
                  }
                  localStorage.setItem('suelr_onboarding_dismissed', 'true');
                  setOnboardingDismissed(true);
                }}
                setApiConfigs={settings.setApiConfigs}
                setApiKey={settings.setApiKey}
                setBase={settings.setBase}
                setModels={settings.setModels}
              />
            </Suspense>
          </ErrorBoundary>
        )}
        {canEnterWorkspace && !showOnboarding && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              height: '100vh',
              fontFamily: 'var(--font-sans)',
              background: 'transparent',
              color: 'var(--color-text-primary)',
              width: '100%',
              minWidth: 0,
              position: 'relative',
            }}
          >
            <ErrorBoundary>
              <WorkflowPage
                onOpenStudioSettings={(module) => setSettingsModule(module ?? 'overview')}
                onToggleTheme={handleToggleTheme}
                themeMode={themeMode}
              />
            </ErrorBoundary>

            {settingsModule && (
              <SettingsModal onClose={closeSettings}>
                <ErrorBoundary>
                  <Suspense fallback={null}>
                    <SettingsPanel
                      initialModule={settingsModule}
                      onClose={closeSettings}
                      initialModelEntry={onboardingModelEntry}
                      apiConfigs={settings.apiConfigs}
                      setApiConfigs={settings.setApiConfigs}
                      activeConfigId={settings.activeConfigId}
                      setActiveConfigId={settings.setActiveConfigId}
                      applyConfig={settings.applyConfig}
                      addNewConfig={settings.addNewConfig}
                      deleteConfig={settings.deleteConfig}
                      toggleConfigEnabled={settings.toggleConfigEnabled}
                      base={settings.base}
                      apiKey={settings.apiKey}
                      setBase={settings.setBase}
                      setApiKey={settings.setApiKey}
                      models={settings.models}
                      setModels={settings.setModels}
                      addLog={settings.addLog}
                      logs={settings.logs}
                      onClearLogs={settings.clearLogs}
                      themeMode={themeMode}
                      setThemeMode={setThemeMode}
                      edgeStyle={settings.edgeStyle}
                      setEdgeStyle={settings.setEdgeStyle}
                      workflowConcurrency={settings.workflowConcurrency}
                      setWorkflowConcurrency={settings.setWorkflowConcurrency}
                      projectBusy={projectBusy}
                    />
                  </Suspense>
                </ErrorBoundary>
              </SettingsModal>
            )}
          </div>
        )}
      </ToastProvider>
    </ResolvedThemeContext.Provider>
  );
}
