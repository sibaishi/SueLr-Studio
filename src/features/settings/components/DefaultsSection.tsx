import type { ThemeMode } from '@/shared/types';
import { Button, FieldLabel, SegmentedControl, TextInput } from '@/ui/FormPrimitives';
import { SectionCard } from '@/ui/PanelPrimitives';
import { formatRuntimeModeLabel, getRuntimeActionHint } from '../runtimePresentation';
import type { SettingsActions, SettingsViewModel } from './shared';
import { eyebrowStyle, mutedPanelStyle } from './styles';

type Props = {
  actions: SettingsActions;
  view: SettingsViewModel;
};

const concurrencyModeOptions = [
  { label: '关闭', value: 'off' },
  { label: '开启', value: 'on' },
];

export function DefaultsSection({ actions, view }: Props) {
  const isServerRuntime = false;
  const storageSourceLabel = {
    env: '环境变量覆盖',
    custom: isServerRuntime ? '浏览器下载偏好' : '用户自定义',
    legacy: '旧版迁移路径',
    default: isServerRuntime ? '浏览器默认下载行为' : '系统默认',
  }[view.storageSettings?.source || 'default'];

  const selectDirectoryHint = getRuntimeActionHint(view.runtimeCapabilities, 'canSelectDirectory');
  const canManageStoragePath = isServerRuntime
    ? true
    : (view.storageSettings?.canManagePath ?? view.canSelectDirectory);

  const effectiveRootLabel = isServerRuntime
    ? view.clientDownloadDirectory?.label || '未设置浏览器自动下载目录，将回退到手动下载'
    : view.storageSettings?.pathsRedacted
      ? '服务器托管存储目录（路径已隐藏）'
      : view.storageSettings?.effectiveRoot || '未获取到路径信息';

  const defaultRootLabel = isServerRuntime
    ? view.clientDownloadDirectory?.supported
      ? '浏览器默认下载位置'
      : '当前浏览器不支持自动下载目录授权'
    : view.storageSettings?.pathsRedacted
      ? '服务器托管存储目录（路径已隐藏）'
      : view.storageSettings?.defaultRoot || '未获取';

  const pathTitle = isServerRuntime ? '浏览器自动下载目录' : '自定义绝对路径';
  const pathPlaceholder = isServerRuntime
    ? '选择后，?????? 输出会优先自动保存到该目录'
    : view.storageSettings?.pathsRedacted
      ? '服务器模式下不开放路径编辑'
      : '例如：D:\\SueLr-Studio-Data';
  const pathDescription = isServerRuntime
    ? '该设置只影响当前浏览器用户接收 ?????? 输出时的本地自动下载位置，不会修改服务器宿主机存储路径。'
    : `留空时可点击“恢复默认”。默认路径：${defaultRootLabel}`;

  return (
    <div className="flex-col" style={{ gap: 'var(--ui-space-4)' }}>
      <SectionCard title="主题与界面偏好" description="切换当前工作室的颜色主题和连线风格。">
        <div style={{ display: 'flex', gap: 'var(--ui-space-4)', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 180px', minWidth: 160 }}>
            <FieldLabel>颜色主题</FieldLabel>
            <SegmentedControl
              label="颜色主题"
              options={view.themeOptions}
              value={view.themeMode}
              onChange={(value) => actions.setThemeMode(value as ThemeMode)}
            />
          </div>
          <div style={{ flex: '1 1 160px', minWidth: 140 }}>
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
      </SectionCard>

      <SectionCard
        title="工作流执行"
        description="控制工作流节点、逐项执行和多图生成是否并发，以及同一时间最多启动多少个任务。"
      >
        <div style={{ display: 'flex', gap: 'var(--ui-space-4)', flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 140px', minWidth: 120 }}>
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

          <div style={{ flex: '1 1 200px', minWidth: 160 }}>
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
        <div className="flex-col" style={{ gap: 'var(--ui-space-3)' }}>
          <div style={{ maxWidth: 360 }}>
            <FieldLabel>代理模式</FieldLabel>
            <SegmentedControl
              label="代理模式"
              options={[
                { label: '系统', value: 'system' },
                { label: '直连', value: 'direct' },
                { label: '自定义', value: 'custom' },
              ]}
              value={view.outboundProxySettings.outboundProxy?.mode || 'system'}
              onChange={(value) => actions.setOutboundProxyMode(value as 'system' | 'direct' | 'custom')}
            />
          </div>
          {view.outboundProxySettings.outboundProxy?.mode === 'custom' && (
            <div style={{ display: 'flex', gap: 'var(--ui-space-3)', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 180px', minWidth: 160 }}>
                <FieldLabel>HTTP Proxy</FieldLabel>
                <TextInput
                  value={view.outboundProxySettings.outboundProxy?.httpProxy || ''}
                  onChange={actions.setOutboundProxyHttpProxy}
                  placeholder="http://127.0.0.1:7890"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 160 }}>
                <FieldLabel>HTTPS Proxy</FieldLabel>
                <TextInput
                  value={view.outboundProxySettings.outboundProxy?.httpsProxy || ''}
                  onChange={actions.setOutboundProxyHttpsProxy}
                  placeholder="http://127.0.0.1:7890"
                />
              </div>
            </div>
          )}
          <div style={{ maxWidth: 400 }}>
            <FieldLabel>No Proxy</FieldLabel>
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
        description={
          isServerRuntime
            ? '在 ?????? 中，这里表示当前浏览器用户接收输出时的本地自动下载目录，不代表服务器宿主机路径。'
            : '配置工作流、日志、上传文件等数据的存放位置。保存后可能需要重启后端生效。'
        }
      >
        <div className="flex-col" style={{ gap: 'var(--ui-space-3)' }}>
          <div
            data-testid="settings-runtime-storage-mode"
            style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}
          >
            <div style={eyebrowStyle()}>运行模式</div>
            <div
              style={{
                fontSize: 13,
                lineHeight: 1.6,
                color: 'var(--color-text-primary)',
                marginTop: 'var(--ui-space-2)',
              }}
            >
              {formatRuntimeModeLabel(view.runtimeCapabilities?.mode)}
            </div>
            {isServerRuntime ? (
              <div
                style={{
                  fontSize: 12,
                  lineHeight: 1.6,
                  color: 'var(--color-text-secondary)',
                  marginTop: 'var(--ui-space-2)',
                }}
              >
                服务器宿主机存储路径不会显示在这里。这里仅管理当前浏览器的自动下载偏好。
              </div>
            ) : !canManageStoragePath ? (
              <div
                style={{
                  fontSize: 12,
                  lineHeight: 1.6,
                  color: 'var(--color-text-secondary)',
                  marginTop: 'var(--ui-space-2)',
                }}
              >
                {selectDirectoryHint}
              </div>
            ) : null}
          </div>

          <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
            <div style={eyebrowStyle()}>{isServerRuntime ? '当前下载目录' : '当前生效路径'}</div>
            <div
              data-testid="settings-storage-effective-root"
              style={{
                fontSize: 13,
                lineHeight: 1.6,
                color: 'var(--color-text-primary)',
                marginTop: 'var(--ui-space-2)',
                overflowWrap: 'anywhere',
              }}
            >
              {view.storageSettingsLoading ? '正在读取...' : effectiveRootLabel}
            </div>
            <div
              style={{
                fontSize: 12,
                lineHeight: 1.6,
                color: 'var(--color-text-secondary)',
                marginTop: 'var(--ui-space-2)',
              }}
            >
              来源：{storageSourceLabel}
            </div>
            {!isServerRuntime && view.storageSettings?.envOverride ? (
              <div
                style={{
                  fontSize: 12,
                  lineHeight: 1.6,
                  color: 'var(--color-text-tertiary)',
                  marginTop: 'var(--ui-space-2)',
                }}
              >
                当前存在 `APP_CONFIG_DIR` 环境变量覆盖，界面保存后不会立刻接管，需要先移除该环境变量。
              </div>
            ) : null}
          </div>

          <div>
            <FieldLabel>{pathTitle}</FieldLabel>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr) auto',
                gap: 'var(--ui-space-3)',
                alignItems: 'center',
              }}
            >
              <TextInput
                value={view.storagePathDraft}
                onChange={actions.setStoragePathDraft}
                placeholder={pathPlaceholder}
                disabled={isServerRuntime || !canManageStoragePath}
              />
              <Button
                label={view.storagePathPicking ? '选择中...' : isServerRuntime ? '授权目录' : '选择文件夹'}
                onClick={() => {
                  void actions.pickStoragePath();
                }}
                disabled={
                  view.storagePathPicking ||
                  view.storageSettingsSaving ||
                  view.storageSettingsLoading ||
                  (!isServerRuntime && (!view.canSelectDirectory || !canManageStoragePath))
                }
                data-testid="settings-pick-storage-path"
                small
                style={{ width: 'auto', whiteSpace: 'nowrap' }}
              />
            </div>
            <div
              style={{
                fontSize: 12,
                lineHeight: 1.6,
                color: 'var(--color-text-secondary)',
                marginTop: 'var(--ui-space-2)',
              }}
            >
              {pathDescription}
            </div>
            {!isServerRuntime && !canManageStoragePath ? (
              <div
                style={{
                  fontSize: 12,
                  lineHeight: 1.6,
                  color: 'var(--color-text-secondary)',
                  marginTop: 'var(--ui-space-2)',
                }}
              >
                {selectDirectoryHint}
              </div>
            ) : null}
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              gap: 'var(--ui-space-3)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', gap: 'var(--ui-space-3)', flexWrap: 'wrap' }}>
              <Button
                label={view.storageSettingsSaving ? '保存中...' : isServerRuntime ? '应用目录' : '保存路径'}
                onClick={() => {
                  void actions.saveStoragePath();
                }}
                disabled={
                  view.storageSettingsSaving ||
                  (!isServerRuntime && (!view.storagePathDraft.trim() || !canManageStoragePath))
                }
                data-testid="settings-save-storage-path"
                small
                style={{ width: 'auto' }}
              />
              <Button
                label={view.storageSettingsSaving ? '处理中...' : isServerRuntime ? '清除授权' : '恢复默认'}
                onClick={() => {
                  void actions.resetStoragePath();
                }}
                disabled={view.storageSettingsSaving || (!isServerRuntime && !canManageStoragePath)}
                data-testid="settings-reset-storage-path"
                small
                style={{
                  width: 'auto',
                  background: 'var(--color-bg-secondary)',
                  color: 'var(--color-text-primary)',
                  border: '1px solid var(--color-border)',
                }}
              />
            </div>
            {view.canRestartBackend ? (
              <Button
                label={view.backendRestarting ? '重启中...' : '重启后端'}
                onClick={() => {
                  void actions.restartBackend();
                }}
                disabled={view.backendRestarting}
                data-testid="settings-restart-backend"
                small
                style={{
                  width: 'auto',
                  whiteSpace: 'nowrap',
                  background: '#D92D20',
                  color: '#fff',
                  border: '1px solid rgba(217, 45, 32, 0.55)',
                  boxShadow: '0 10px 22px rgba(217, 45, 32, 0.18)',
                }}
              />
            ) : null}
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
