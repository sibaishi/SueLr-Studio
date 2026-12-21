import { ArrowRight, CheckCircle, Database, FolderOpen, Key } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import type { StorageSettingsPayload } from '@/features/settings';
import {
  loadStorageSettings,
  pickStorageDirectory,
  resetStorageSettings,
  restartBackendRequest,
  saveStorageSettings,
  testSettingsConnection,
  waitForBackendReady,
} from '@/features/settings';
import { DEFAULT_PROVIDER_CONFIG } from '@/shared/providers';
import type { ApiConfig, ModelInfo } from '@/shared/types';
import { Button, FieldLabel, TextInput } from '@/ui/FormPrimitives';
import { GlassHost } from '@/ui/GlassSurface';
import { StudioWelcome } from '@/ui/StudioWelcome';
import { themeColors as T } from '@/ui/theme';
import { type ConnectionTestState, ConnectionTestStatus } from './ConnectionTestStatus';
import {
  describeConnectionFailure,
  formatConnectionSuccess,
  type ModelLibraryEntry,
  PROVIDER_URL_PRESETS,
  type ProviderUrlPreset,
} from './connectionGuidance';
import './FirstRunOnboarding.css';

const projectOnboardingServices = {
  loadStorageSettings,
  pickStorageDirectory,
  saveStorageSettings,
  resetStorageSettings,
  restartBackendRequest,
  waitForBackendReady,
  testSettingsConnection,
};

type Props = {
  services?: typeof projectOnboardingServices;
  activeConfigId: string;
  addLog: (level: string, message: string) => void;
  addNewConfig: () => string;
  apiConfigs: ApiConfig[];
  applyConfig: (id: string) => void;
  onComplete: (modelEntry?: ModelLibraryEntry) => void;
  setApiConfigs: React.Dispatch<React.SetStateAction<ApiConfig[]>>;
  setApiKey: (value: string) => void;
  setBase: (value: string) => void;
  setModels: (models: ModelInfo[]) => void;
};

export function FirstRunOnboarding({
  services = projectOnboardingServices,
  activeConfigId,
  addLog,
  addNewConfig,
  apiConfigs,
  applyConfig,
  onComplete,
  setApiConfigs,
  setApiKey,
  setBase,
  setModels,
}: Props) {
  const [storage, setStorage] = useState<StorageSettingsPayload | null>(null);
  const [storageDraft, setStorageDraft] = useState('');
  const [storageBusy, setStorageBusy] = useState(false);
  const [configName, setConfigName] = useState('默认配置');
  const [baseUrl, setBaseUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [testedModels, setTestedModels] = useState<ModelInfo[]>([]);
  const [connectionVerified, setConnectionVerified] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionTestState>('idle');
  const testing = connectionStatus === 'testing';
  const [message, setMessage] = useState('');
  const [guidance, setGuidance] = useState('');

  const activeConfig = useMemo(
    () => apiConfigs.find((config) => config.id === activeConfigId),
    [activeConfigId, apiConfigs],
  );

  useEffect(() => {
    let cancelled = false;
    void services
      .loadStorageSettings()
      .then((next) => {
        if (cancelled) return;
        setStorage(next);
        setStorageDraft(next?.customRoot || '');
      })
      .catch(() => {
        if (!cancelled) setStorage(null);
      });
    return () => {
      cancelled = true;
    };
  }, [services]);

  useEffect(() => {
    if (activeConfigId) return;
    const id = addNewConfig();
    applyConfig(id);
  }, [activeConfigId, addNewConfig, applyConfig]);

  useEffect(() => {
    if (!activeConfig) return;
    setConfigName(activeConfig.name || '默认配置');
    setBaseUrl(activeConfig.base || '');
    if (activeConfig.apiKey) setSecret(activeConfig.apiKey);
    setTestedModels(activeConfig.models || []);
  }, [activeConfig]);

  const updateActiveConfig = (patch: Partial<ApiConfig>) => {
    const id = activeConfigId || activeConfig?.id;
    if (!id) return;
    setApiConfigs((prev) => prev.map((config) => (config.id === id ? { ...config, ...patch } : config)));
  };

  const resetConnectionFeedback = () => {
    setConnectionVerified(false);
    setConnectionStatus('idle');
    setMessage('');
    setGuidance('');
  };

  const applyPreset = (preset: ProviderUrlPreset) => {
    if (testing) return;
    resetConnectionFeedback();
    setConfigName(preset.name);
    setBaseUrl(preset.base);
    setBase(preset.base);
    updateActiveConfig({ name: preset.name, base: preset.base, models: [] });
  };

  const chooseStorage = async () => {
    setStorageBusy(true);
    try {
      const selected = await services.pickStorageDirectory();
      if (selected) setStorageDraft(selected);
    } catch (error) {
      addLog('error', error instanceof Error ? error.message : String(error));
    } finally {
      setStorageBusy(false);
    }
  };

  const applyStorage = async () => {
    setStorageBusy(true);
    try {
      let next = storageDraft.trim()
        ? await services.saveStorageSettings(storageDraft.trim())
        : await services.resetStorageSettings();
      if (next.restartRequired) {
        const restartResult = await services.restartBackendRequest();
        if (restartResult.mode === 'desktop') {
          addLog('info', '桌面端已保存数据路径。请关闭并重新打开应用，让新的路径生效。');
        } else if (restartResult.mode === 'desktop-relaunch') {
          addLog('info', '桌面端正在重新启动以应用新的数据路径。');
          return;
        } else {
          await services.waitForBackendReady({ timeoutMs: 25000, intervalMs: 500 });
          next = (await services.loadStorageSettings()) || next;
        }
      }
      setStorage(next);
      setStorageDraft(next.customRoot || '');
      addLog('success', '数据路径已准备好');
    } catch (error) {
      addLog('error', error instanceof Error ? error.message : String(error));
    } finally {
      setStorageBusy(false);
    }
  };

  const testConnection = async () => {
    const cleanBase = baseUrl.trim();
    const cleanSecret = secret.trim();
    if (!cleanBase || !cleanSecret) {
      setConnectionStatus('error');
      setMessage('请填写接口地址和 API 密钥。');
      setGuidance('');
      return;
    }

    setConnectionStatus('testing');
    setConnectionVerified(false);
    setMessage('');
    setGuidance('');
    try {
      const result = await services.testSettingsConnection(
        cleanSecret,
        cleanBase,
        activeConfig?.id,
        activeConfig?.providerConfig as Record<string, unknown> | undefined,
      );
      if (!result.success) {
        const text = result.error || '连接测试失败';
        const feedback = describeConnectionFailure(text, result.errorCode);
        setConnectionStatus('error');
        setMessage(feedback.message);
        setGuidance(feedback.guidance);
        addLog('error', text);
        return;
      }
      const nextModels = result.models || [];
      setTestedModels(nextModels);
      setBase(cleanBase);
      setApiKey(cleanSecret);
      setModels(nextModels);
      updateActiveConfig({
        name: configName.trim() || '默认配置',
        base: cleanBase,
        apiKey: cleanSecret,
        models: nextModels,
        providerConfig: activeConfig?.providerConfig || DEFAULT_PROVIDER_CONFIG,
      });
      setConnectionVerified(true);
      setConnectionStatus('success');
      setMessage(formatConnectionSuccess(nextModels.length));
      addLog('success', `首次配置连接成功，发现 ${nextModels.length} 个模型`);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      const feedback = describeConnectionFailure(text);
      setConnectionStatus('error');
      setMessage(feedback.message);
      setGuidance(feedback.guidance);
      addLog('error', text);
    }
  };

  const canComplete = connectionVerified && !testing;
  const modelEntry = testedModels.length > 0 ? 'import' : 'manual';
  const storageLabel = storage?.effectiveRoot || '正在读取默认位置...';
  const statItems = [
    { tone: 'chat', label: '对话', count: testedModels.filter((model) => model.cat === 'chat').length },
    { tone: 'image', label: '图像', count: testedModels.filter((model) => model.cat === 'image').length },
    { tone: 'video', label: '视频', count: testedModels.filter((model) => model.cat === 'video').length },
    { tone: 'audio', label: '音频', count: testedModels.filter((model) => model.cat === 'audio').length },
  ];

  return (
    <div className="studio-onboarding onboarding-shell">
      <div className="studio-onboarding__layout">
        <aside className="studio-onboarding__intro">
          <StudioWelcome compact />
          <ol className="studio-onboarding__steps">
            <li>
              <span>01</span>
              <div>
                <strong>选择保存位置</strong>
                <p>保存素材、工作流和生成结果。</p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>连接模型服务</strong>
                <p>使用你自己的服务地址与密钥，测试连接。</p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>添加项目模型</strong>
                <p>在设置中导入并启用所需模型。</p>
              </div>
            </li>
          </ol>
          <p className="studio-onboarding__privacy">发现的模型不会自动启用。</p>
        </aside>

        <div className="studio-onboarding__workspace">
          <div className="onboarding-workspace__scroll">
            <header className="studio-onboarding__heading">
              <span>欢迎使用 SueLr Studio</span>
              <h2>设置工作区</h2>
              <p>可先设置保存位置和模型连接，也可稍后配置。</p>
            </header>

            <main className="studio-onboarding__panels">
              <GlassHost as="section" className="studio-onboarding__panel modal-inset-panel">
                <div className="onboarding-panel__header">
                  <FolderOpen size={18} color={T.blue} aria-hidden="true" />
                  <h2 className="onboarding-panel__title">数据保存位置</h2>
                </div>

                <div className="onboarding-panel__path-box">
                  <div className="onboarding-panel__path-label">当前保存位置</div>
                  <div className="onboarding-panel__path-value">{storageLabel}</div>
                </div>

                <FieldLabel htmlFor="onboarding-storage">自定义保存路径</FieldLabel>
                <div className="onboarding-panel__input-row">
                  <TextInput
                    id="onboarding-storage"
                    value={storageDraft}
                    onChange={setStorageDraft}
                    placeholder="留空使用默认位置"
                  />
                  <Button
                    label={storageBusy ? '正在选择…' : '选择文件夹'}
                    variant="secondary"
                    onClick={() => {
                      void chooseStorage();
                    }}
                    disabled={storageBusy}
                    small
                    className="onboarding-panel__pick-btn"
                  />
                </div>

                <div className="onboarding-panel__actions-row">
                  <Button
                    label={storageBusy ? '正在处理…' : storageDraft.trim() ? '保存路径' : '使用默认位置'}
                    variant="secondary"
                    onClick={() => {
                      void applyStorage();
                    }}
                    disabled={storageBusy}
                    small
                    className="onboarding-btn-auto"
                  />
                  <span className="onboarding-panel__hint">之后也可以在设置里修改。</span>
                </div>
              </GlassHost>

              <GlassHost as="section" className="studio-onboarding__panel modal-inset-panel">
                <div className="onboarding-panel__header">
                  <Key size={18} color={T.green} aria-hidden="true" />
                  <h2 className="onboarding-panel__title">模型连接</h2>
                </div>

                <div className="onboarding-presets">
                  <div className="onboarding-presets__label">选择服务商填入地址</div>
                  <div className="onboarding-presets__chips" role="group" aria-label="常用服务商">
                    {PROVIDER_URL_PRESETS.map((preset) => {
                      const active = baseUrl.trim() === preset.base;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={testing}
                          aria-pressed={active}
                          className={`onboarding-preset-chip ${active ? 'onboarding-preset-chip--active' : ''}`}
                          onClick={() => applyPreset(preset)}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="onboarding-service-grid">
                  <div>
                    <FieldLabel htmlFor="onboarding-name">配置名称</FieldLabel>
                    <TextInput
                      id="onboarding-name"
                      value={configName}
                      onChange={(value) => {
                        setConfigName(value);
                        updateActiveConfig({ name: value });
                      }}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="onboarding-base">接口地址</FieldLabel>
                    <TextInput
                      id="onboarding-base"
                      value={baseUrl}
                      disabled={testing}
                      onChange={(value) => {
                        resetConnectionFeedback();
                        setBaseUrl(value);
                        setBase(value);
                        updateActiveConfig({ base: value, models: [] });
                      }}
                      placeholder="https://api.example.com/v1"
                    />
                  </div>
                </div>

                <div className="onboarding-field-block">
                  <FieldLabel htmlFor="onboarding-key">API 密钥</FieldLabel>
                  <TextInput
                    id="onboarding-key"
                    value={secret}
                    disabled={testing}
                    onChange={(value) => {
                      resetConnectionFeedback();
                      setSecret(value);
                      setApiKey(value);
                      updateActiveConfig({ apiKey: value, models: [] });
                    }}
                    type="password"
                    placeholder="sk-..."
                  />
                </div>

                <div className="onboarding-test-row">
                  <Button
                    label="测试连接"
                    variant={canComplete ? 'secondary' : 'primary'}
                    onClick={() => {
                      void testConnection();
                    }}
                    disabled={testing}
                    small
                    className="onboarding-btn-auto"
                  />
                  <ConnectionTestStatus status={connectionStatus} result={message} />
                </div>

                {guidance && (
                  <div
                    className={`onboarding-guidance ${canComplete ? 'onboarding-guidance--success' : 'onboarding-guidance--warning'}`}
                  >
                    <div className="onboarding-guidance__title">{canComplete ? '下一步' : '处理建议'}</div>
                    <div className="onboarding-guidance__body">{guidance}</div>
                  </div>
                )}

                <div className="onboarding-stats-grid">
                  {statItems.map((item) => (
                    <div key={item.label} className="onboarding-stat-card">
                      <div className="onboarding-stat-card__label">{item.label}</div>
                      <div className="onboarding-stat-card__value" data-tone={item.tone}>
                        {item.count}
                      </div>
                    </div>
                  ))}
                </div>
              </GlassHost>
            </main>
          </div>

          <footer className="studio-onboarding__footer">
            <div className={`onboarding-footer__status ${canComplete ? 'onboarding-footer__status--ready' : ''}`}>
              {canComplete ? <CheckCircle size={16} aria-hidden="true" /> : <Database size={16} aria-hidden="true" />}
              <span>{canComplete ? '连接已保存' : '先测试连接'}</span>
            </div>
            <div className="onboarding-footer__actions">
              <button
                type="button"
                onClick={() => onComplete()}
                data-testid="onboarding-skip"
                className="onboarding-skip-btn"
              >
                先进入工作区
                <ArrowRight size={14} aria-hidden="true" />
              </button>
              <Button
                label={canComplete ? (modelEntry === 'import' ? '导入模型' : '手动添加模型') : '配置模型'}
                variant={canComplete ? 'primary' : 'secondary'}
                onClick={() => onComplete(modelEntry)}
                disabled={!canComplete}
                small
                className="onboarding-btn-auto"
              />
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
