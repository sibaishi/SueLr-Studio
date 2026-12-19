import { useEffect, useState } from 'react';
import type { ThemeMode } from '@/shared/types';
import { Button, FieldLabel, SegmentedControl, TextInput } from '@/ui/FormPrimitives';
import { SectionCard } from '@/ui/PanelPrimitives';
import { formatRuntimeModeLabel, getRuntimeActionHint } from '../runtimePresentation';
import type { SettingsActions, SettingsViewModel } from './shared';

type Props = {
  actions: SettingsActions;
  view: SettingsViewModel;
};

type CanvasPanMode = 'zoom' | 'trackpad';

const CANVAS_PAN_MODE_KEY = 'suelr_canvas_pan_mode';

const canvasPanModeOptions = [
  { label: '滚轮缩放（鼠标推荐，默认）', value: 'zoom' },
  { label: '双指平移（触控板推荐）', value: 'trackpad' },
];

function readCanvasPanMode(): CanvasPanMode {
  try {
    return window.localStorage.getItem(CANVAS_PAN_MODE_KEY) === 'trackpad' ? 'trackpad' : 'zoom';
  } catch {
    return 'zoom';
  }
}

const concurrencyModeOptions = [
  { label: '关闭', value: 'off' },
  { label: '开启', value: 'on' },
];

export function DefaultsSection({ actions, view }: Props) {
  const [canvasPanMode, setCanvasPanMode] = useState<CanvasPanMode>(readCanvasPanMode);

  useEffect(() => {
    const handlePanModeChange = (event: Event) => {
      const mode = (event as CustomEvent<string>).detail;
      setCanvasPanMode(mode === 'trackpad' ? 'trackpad' : 'zoom');
    };
    window.addEventListener('workflow:pan-mode-change', handlePanModeChange);
    return () => window.removeEventListener('workflow:pan-mode-change', handlePanModeChange);
  }, []);

  const handleCanvasPanModeChange = (value: string) => {
    const mode: CanvasPanMode = value === 'trackpad' ? 'trackpad' : 'zoom';
    setCanvasPanMode(mode);
    try {
      window.localStorage.setItem(CANVAS_PAN_MODE_KEY, mode);
    } catch {
      // ignore storage errors in restricted contexts
    }
    window.dispatchEvent(new CustomEvent('workflow:pan-mode-change', { detail: mode }));
  };

  const storageSourceLabel = {
    env: '环境变量覆盖',
    custom: '用户自定义',
    legacy: '旧版迁移路径',
    default: '系统默认',
  }[view.storageSettings?.source || 'default'];

  const selectDirectoryHint = getRuntimeActionHint(view.runtimeCapabilities, 'canSelectDirectory');
  const canManageStoragePath = view.storageSettings?.canManagePath ?? view.canSelectDirectory;

  const effectiveRootLabel = view.storageSettings?.pathsRedacted
    ? '服务器托管存储目录（路径已隐藏）'
    : view.storageSettings?.effectiveRoot || '未获取到路径信息';

  const defaultRootLabel = view.storageSettings?.pathsRedacted
    ? '服务器托管存储目录（路径已隐藏）'
    : view.storageSettings?.defaultRoot || '未获取';

  const pathPlaceholder = view.storageSettings?.pathsRedacted
    ? '服务器模式下不开放路径编辑'
    : '例如：D:\\SueLr-Studio-Data';
  const pathDescription = `留空时可点击“恢复默认”。默认路径：${defaultRootLabel}`;

  return (
    <div className="settings-section-stack">
      <SectionCard title="主题与界面偏好" description="切换当前工作室的颜色主题、连线风格和画布滚轮操作方式。">
        <div className="settings-card-stack">
          <div className="settings-flex-fields">
            <div className="settings-flex-field">
              <FieldLabel>颜色主题</FieldLabel>
              <SegmentedControl
                label="颜色主题"
                options={view.themeOptions}
                value={view.themeMode}
                onChange={(value) => actions.setThemeMode(value as ThemeMode)}
              />
            </div>
            <div className="settings-flex-field settings-flex-field--compact">
              <FieldLabel>连线风格</FieldLabel>
              <SegmentedControl
                label="连线风格"
                options={[
                  { label: '贝塞尔', value: 'bezier' },
                  { label: '平滑阶梯', value: 'smoothstep' },
                ]}
                value={view.edgeStyle}
                onChange={(value) => actions.setEdgeStyle(value as 'bezier' | 'smoothstep')}
              />
            </div>
          </div>
          <div>
            <FieldLabel>画布滚轮操作</FieldLabel>
            <SegmentedControl
              label="画布滚轮操作"
              options={canvasPanModeOptions}
              value={canvasPanMode}
              onChange={handleCanvasPanModeChange}
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="工作流执行"
        description="控制工作流节点和多图生成是否并发执行，以及同一时间最多启动多少个任务。"
      >
        <div className="settings-flex-fields">
          <div className="settings-flex-field settings-flex-field--narrow">
            <FieldLabel>并发执行</FieldLabel>
            <SegmentedControl
              label="并发执行"
              options={concurrencyModeOptions}
              value={view.workflowConcurrency.enabled ? 'on' : 'off'}
              onChange={(value) =>
                actions.setWorkflowConcurrency({
                  ...view.workflowConcurrency,
                  enabled: value === 'on',
                })
              }
            />
          </div>

          <div className="settings-flex-field">
            <FieldLabel>最大并发数</FieldLabel>
            <TextInput
              value={String(view.workflowConcurrency.maxConcurrency)}
              onChange={(value) => {
                const parsed = Number(value);
                actions.setWorkflowConcurrency({
                  ...view.workflowConcurrency,
                  maxConcurrency: Number.isFinite(parsed)
                    ? Math.max(1, Math.round(parsed))
                    : view.workflowConcurrency.maxConcurrency,
                });
              }}
              placeholder="5"
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="网络代理" description="出站请求代理配置。选择「跟随系统」将自动读取系统代理。">
        <div className="settings-card-stack">
          <div className="settings-field-limit-md">
            <FieldLabel>代理模式</FieldLabel>
            <SegmentedControl
              label="代理模式"
              options={[
                { label: '跟随系统', value: 'system' },
                { label: '直连', value: 'direct' },
                { label: '自定义', value: 'custom' },
              ]}
              value={view.outboundProxySettings.outboundProxy?.mode || 'system'}
              onChange={(value) => actions.setOutboundProxyMode(value as 'system' | 'direct' | 'custom')}
            />
          </div>
          {view.outboundProxySettings.outboundProxy?.mode === 'custom' && (
            <div className="settings-flex-fields settings-flex-fields--tight">
              <div className="settings-flex-field">
                <FieldLabel>HTTP 代理</FieldLabel>
                <TextInput
                  value={view.outboundProxySettings.outboundProxy?.httpProxy || ''}
                  onChange={actions.setOutboundProxyHttpProxy}
                  placeholder="http://127.0.0.1:7890"
                />
              </div>
              <div className="settings-flex-field">
                <FieldLabel>HTTPS 代理</FieldLabel>
                <TextInput
                  value={view.outboundProxySettings.outboundProxy?.httpsProxy || ''}
                  onChange={actions.setOutboundProxyHttpsProxy}
                  placeholder="http://127.0.0.1:7890"
                />
              </div>
            </div>
          )}
          <div className="settings-field-limit-lg">
            <FieldLabel>不使用代理的地址</FieldLabel>
            <TextInput
              value={view.outboundProxySettings.outboundProxy?.noProxy || ''}
              onChange={actions.setOutboundProxyNoProxy}
              placeholder="127.0.0.1,localhost,.internal"
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="外部数据路径"
        description="配置工作流、日志、上传文件等数据的存放位置。保存后可能需要重启后端生效。"
      >
        <div className="settings-card-stack">
          <div data-testid="settings-runtime-storage-mode" className="settings-muted-card settings-info-card">
            <div className="settings-eyebrow">运行模式</div>
            <div className="settings-info-card__value">{formatRuntimeModeLabel(view.runtimeCapabilities?.mode)}</div>
            {!canManageStoragePath ? <div className="settings-info-card__meta">{selectDirectoryHint}</div> : null}
          </div>

          <div className="settings-muted-card settings-info-card">
            <div className="settings-eyebrow">当前生效路径</div>
            <div
              data-testid="settings-storage-effective-root"
              className="settings-info-card__value settings-break-anywhere"
            >
              {view.storageSettingsLoading ? '正在读取...' : effectiveRootLabel}
            </div>
            <div className="settings-info-card__meta">来源：{storageSourceLabel}</div>
            {view.storageSettings?.envOverride ? (
              <div className="settings-info-card__hint">
                当前存在 <code>APP_CONFIG_DIR</code> 环境变量覆盖，界面保存后不会立刻接管，需要先移除该环境变量。
              </div>
            ) : null}
          </div>

          <div>
            <FieldLabel>自定义绝对路径</FieldLabel>
            <div className="settings-input-action-row">
              <TextInput
                value={view.storagePathDraft}
                onChange={actions.setStoragePathDraft}
                placeholder={pathPlaceholder}
                disabled={!canManageStoragePath}
              />
              <Button
                label={view.storagePathPicking ? '选择中...' : '选择文件夹'}
                variant="secondary"
                onClick={() => {
                  void actions.pickStoragePath();
                }}
                disabled={
                  view.storagePathPicking ||
                  view.storageSettingsSaving ||
                  view.storageSettingsLoading ||
                  !view.canSelectDirectory ||
                  !canManageStoragePath
                }
                data-testid="settings-pick-storage-path"
                small
                className="settings-btn-auto"
              />
            </div>
            <div className="settings-info-card__meta">{pathDescription}</div>
            {!canManageStoragePath ? <div className="settings-info-card__meta">{selectDirectoryHint}</div> : null}
          </div>

          <div className="settings-storage-footer">
            <div className="settings-inline-actions">
              <Button
                label={view.storageSettingsSaving ? '保存中...' : '保存路径'}
                onClick={() => {
                  void actions.saveStoragePath();
                }}
                disabled={view.storageSettingsSaving || !view.storagePathDraft.trim() || !canManageStoragePath}
                data-testid="settings-save-storage-path"
                small
                className="settings-btn-auto"
              />
              <Button
                label={view.storageSettingsSaving ? '处理中...' : '恢复默认'}
                variant="secondary"
                onClick={() => {
                  void actions.resetStoragePath();
                }}
                disabled={view.storageSettingsSaving || !canManageStoragePath}
                data-testid="settings-reset-storage-path"
                small
                className="settings-btn-auto"
              />
            </div>
            {view.canRestartBackend ? (
              <Button
                label={view.backendRestarting ? '重启中...' : '重启后端'}
                variant="danger"
                onClick={() => {
                  void actions.restartBackend();
                }}
                disabled={view.backendRestarting}
                data-testid="settings-restart-backend"
                small
                className="settings-btn-auto"
              />
            ) : null}
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
