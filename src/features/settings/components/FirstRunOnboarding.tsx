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
import { getConnectionFailureGuidance, PROVIDER_URL_PRESETS, type ProviderUrlPreset } from './connectionGuidance';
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
  onComplete: (openModels?: boolean) => void;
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

  const applyPreset = (preset: ProviderUrlPreset) => {
    if (testing) return;
    setConnectionVerified(false);
    setConnectionStatus('idle');
    setMessage('');
    setGuidance('');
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
      setMessage('请先填写接口地址和 API Key。');
      setGuidance('接口地址通常类似 https://api.example.com/v1，API Key 请使用你自己的服务商密钥。');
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
      if (!result.success) throw new Error(result.error || '连接测试失败');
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
      setMessage(nextModels.length ? `连接成功，已发现 ${nextModels.length} 个模型。` : '连接成功，模型列表为空。');
      setGuidance(
        nextModels.length ? '下一步，在项目模型中选择并导入需要的模型。' : '下一步，在项目模型中手动添加可用模型。',
      );
      addLog('success', `首次配置连接成功，发现 ${nextModels.length} 个模型`);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      setConnectionStatus('error');
      setMessage(text);
      setGuidance(getConnectionFailureGuidance(text));
      addLog('error', text);
    }
  };

  const canComplete = connectionVerified && !testing;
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
                <strong>安放你的创作</strong>
                <p>为素材、工作流和生成结果选择保存位置。</p>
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
                <strong>选择创作工具</strong>
                <p>在设置中亲自导入、启用需要的项目模型。</p>
              </div>
            </li>
          </ol>
          <p className="studio-onboarding__privacy">由你选择服务与模型。发现的模型不会自动启用。</p>
        </aside>

        <div className="studio-onboarding__workspace">
          <div className="onboarding-workspace__scroll">
            <header className="studio-onboarding__heading">
              <span>欢迎来到你的工作室</span>
              <h2>先准备好，再自由创作</h2>
              <p>完成以下两项设置，或稍后在工作室设置中继续。</p>
            </header>

            <main className="studio-onboarding__panels">
              <GlassHost as="section" className="studio-onboarding__panel modal-inset-panel">
                <div className="onboarding-panel__header">
                  <FolderOpen size={18} color={T.blue} aria-hidden="true" />
                  <h2 className="onboarding-panel__title">数据保存位置</h2>
                </div>

                <div className="onboarding-panel__path-box">
                  <div className="onboarding-panel__path-label">当前生效路径</div>
                  <div className="onboarding-panel__path-value">{storageLabel}</div>
                </div>

                <FieldLabel htmlFor="onboarding-storage">自定义绝对路径</FieldLabel>
                <div className="onboarding-panel__input-row">
                  <TextInput
                    id="onboarding-storage"
                    value={storageDraft}
                    onChange={setStorageDraft}
                    placeholder="留空则使用默认位置"
                  />
                  <Button
                    label={storageBusy ? '选择中...' : '选择'}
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
                    label={storageBusy ? '处理中...' : storageDraft.trim() ? '保存并应用路径' : '使用默认位置'}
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
                  <h2 className="onboarding-panel__title">模型服务配置</h2>
                </div>

                <div className="onboarding-presets">
                  <div className="onboarding-presets__label">快捷填充常用服务地址</div>
                  <div className="onboarding-presets__chips" role="group" aria-label="常用服务商预设">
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
                        setConnectionVerified(false);
                        setBaseUrl(value);
                        setBase(value);
                        updateActiveConfig({ base: value, models: [] });
                      }}
                      placeholder="https://api.example.com/v1"
                    />
                  </div>
                </div>

                <div className="onboarding-field-block">
                  <FieldLabel htmlFor="onboarding-key">API Key</FieldLabel>
                  <TextInput
                    id="onboarding-key"
                    value={secret}
                    disabled={testing}
                    onChange={(value) => {
                      setConnectionVerified(false);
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
                    label={testing ? '测试中...' : '测试连接并发现模型'}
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
              <span>{canComplete ? '连接信息已保存，可前往导入项目模型。' : '测试连接后可继续配置项目模型。'}</span>
            </div>
            <div className="onboarding-footer__actions">
              <button
                type="button"
                onClick={() => onComplete()}
                data-testid="onboarding-skip"
                className="onboarding-skip-btn"
              >
                我稍后再配置
                <ArrowRight size={14} aria-hidden="true" />
              </button>
              <Button
                label="配置项目模型"
                variant={canComplete ? 'primary' : 'secondary'}
                onClick={() => onComplete(true)}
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
