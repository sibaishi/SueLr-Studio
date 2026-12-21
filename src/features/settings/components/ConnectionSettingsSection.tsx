import { Gear } from '@phosphor-icons/react';
import { useState } from 'react';
import { Button, FieldLabel, Select, TextInput, ToggleSwitch } from '@/ui/FormPrimitives';
import { EmptyStateCard, SectionCard } from '@/ui/PanelPrimitives';
import { ConnectionTestStatus } from './ConnectionTestStatus';
import { SettingsConfirmDialog } from './SettingsConfirmDialog';
import type { SettingsActions, SettingsViewModel } from './shared';

type Props = {
  T: Record<string, string>;
  actions: SettingsActions;
  view: SettingsViewModel;
};

export function ConnectionSettingsSection({ T, actions, view }: Props) {
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const hasApiKey = Boolean(view.apiKey || view.activeConfig?.apiKeySet);
  const activeConfigName = view.activeConfig?.name || '未命名配置';

  const modelEntry = view.connectionModelEntry;
  return (
    <div className="settings-section-stack">
      <SectionCard
        title="配置身份"
        description="切换当前工作室使用的 API 配置，并管理配置生命周期。禁用的配置不会参与模型发现与工作流执行。"
      >
        <div className="settings-section-stack">
          <div className="settings-config-choices">
            {view.apiConfigs.map((config) => {
              const isEnabled = config.enabled !== false;
              const isActive = config.id === view.activeConfigId;
              return (
                <div key={config.id} className="settings-config-choice">
                  <Button
                    small
                    variant="secondary"
                    aria-pressed={isActive}
                    onClick={() => actions.applyConfig(config.id)}
                  >
                    {config.name || '未命名配置'}
                  </Button>
                  <ToggleSwitch
                    aria-label={`启用 ${config.name || '未命名配置'}`}
                    title={isEnabled ? '禁用此配置' : '启用此配置'}
                    checked={isEnabled}
                    onChange={() => actions.toggleConfigEnabled(config.id)}
                  />
                </div>
              );
            })}
          </div>

          <div className="settings-field-grid-2">
            <div className="settings-field-cell" data-testid="settings-config-name-field">
              <FieldLabel>配置名称</FieldLabel>
              <TextInput value={view.activeConfig?.name || ''} onChange={actions.setActiveConfigName} />
            </div>
            <div className="settings-field-cell">
              <FieldLabel>认证状态</FieldLabel>
              <div
                className="settings-muted-card settings-auth-status-box"
                title={hasApiKey ? '已填写 API 密钥' : '未填写 API 密钥'}
              >
                {hasApiKey ? '已填写 API 密钥' : '未填写 API 密钥'}
              </div>
            </div>
          </div>

          <div className="settings-action-row">
            <Button
              small
              label="测试连接"
              disabled={view.connectionStatus === 'testing'}
              onClick={() => void actions.testConnection()}
              data-testid="settings-test-connection"
            />
            <ConnectionTestStatus status={view.connectionStatus} result={view.connectionResult} />
            {modelEntry && (
              <Button small variant="secondary" onClick={() => actions.openModels(modelEntry)}>
                {modelEntry === 'import' ? '导入模型' : '手动添加模型'}
              </Button>
            )}
            <Button small label="添加配置" onClick={actions.addConfig} accent={T.green} />
            {view.apiConfigs.length > 1 && (
              <Button small label="删除当前" variant="danger" onClick={() => setConfirmDeleteOpen(true)} />
            )}
          </div>

          {view.connectionStatus === 'error' && view.connectionGuidance && (
            <div className="settings-guidance-banner settings-guidance-banner--error" role="alert">
              <div className="settings-guidance-banner__title">排查建议</div>
              <div className="settings-guidance-banner__body">{view.connectionGuidance}</div>
            </div>
          )}
        </div>
      </SectionCard>

      <SectionCard title="连接参数" description="填写服务商提供的接口地址和 API 密钥。">
        <div className="settings-card-stack">
          <div data-testid="settings-base-url-field">
            <FieldLabel>接口地址</FieldLabel>
            <TextInput value={view.base} onChange={actions.setConnectionBase} placeholder="https://..." />
          </div>
          <div data-testid="settings-api-key-field">
            <FieldLabel>API 密钥</FieldLabel>
            <TextInput
              value={view.apiKey}
              onChange={actions.setConnectionApiKey}
              type="password"
              placeholder={view.activeConfig?.apiKeySet ? '留空沿用已保存的密钥' : 'sk-...'}
            />
          </div>
          {(!view.base || !hasApiKey) && (
            <EmptyStateCard
              title="连接信息未填写完整"
              body="请填写接口地址和 API 密钥。"
              action={view.base ? '填写 API 密钥后可测试连接。' : '填写接口地址和 API 密钥后测试连接。'}
            />
          )}
        </div>
      </SectionCard>

      <SectionCard
        title="服务商适配"
        description="用于需要特殊配置的 OpenAI 兼容接口。"
        action={<Gear size={14} color={T.text3} />}
      >
        <div className="settings-card-stack">
          <div className="settings-field-grid-2">
            <div>
              <FieldLabel>认证方式</FieldLabel>
              <Select
                value={view.providerConfig.authType}
                onChange={(value) => actions.setProviderAuthType(value as typeof view.providerConfig.authType)}
                data-testid="settings-provider-auth-type"
              >
                <option value="bearer">Bearer Token</option>
                <option value="api-key">API 密钥请求头</option>
                <option value="custom">自定义请求头</option>
              </Select>
            </div>
            <div>
              <FieldLabel>模型列表接口</FieldLabel>
              <TextInput
                value={view.providerConfig.modelsEndpoint ?? ''}
                onChange={actions.setProviderModelsEndpoint}
                data-testid="settings-provider-models-endpoint"
              />
            </div>
          </div>

          {view.providerConfig.authType === 'custom' && (
            <div className="settings-field-grid-2">
              <div>
                <FieldLabel>请求头名称</FieldLabel>
                <TextInput
                  value={view.providerConfig.customHeaderName ?? ''}
                  onChange={actions.setProviderCustomHeaderName}
                />
              </div>
              <div>
                <FieldLabel>请求头前缀</FieldLabel>
                <TextInput value={view.providerConfig.customPrefix ?? ''} onChange={actions.setProviderCustomPrefix} />
              </div>
            </div>
          )}

          <div className="settings-field-grid-2">
            <div>
              <FieldLabel>视频接口</FieldLabel>
              <TextInput
                value={view.providerConfig.videoEndpoint ?? ''}
                onChange={actions.setProviderVideoEndpoint}
                data-testid="settings-provider-video-endpoint"
              />
            </div>
            <div>
              <FieldLabel>图像响应头超时（毫秒）</FieldLabel>
              <TextInput
                value={String(view.providerConfig.imageTimeoutMs)}
                onChange={actions.setProviderImageTimeoutMs}
              />
            </div>
          </div>

          <div className="settings-helper-copy">
            单次生图最多等待 20 分钟。若上方设置更长，以设置为准。接收图片时，每次收到数据都会重新计时，最多允许连续等待
            5 分钟。若上方设置更短，以设置为准。
            <br />
            方舟兼容接口填 <code>/contents/generations/tasks</code>；其他供应商保持默认的{' '}
            <code>/v1/video/generations</code>，或填写其异步任务提交路径。
          </div>

          {view.activeConfig && (
            <div className="settings-toggle-row">
              <div>
                <FieldLabel>自动优化参考图</FieldLabel>
                <div className="settings-helper-copy">图生图发送前缩小大图，长边最多 2048 像素。原始素材保留。</div>
              </div>
              <ToggleSwitch
                aria-label="自动优化参考图"
                checked={view.providerConfig.optimizeImageReferences !== false}
                onChange={(checked) => actions.updateProviderConfig({ optimizeImageReferences: checked })}
              />
            </div>
          )}
        </div>
      </SectionCard>

      <SettingsConfirmDialog
        open={confirmDeleteOpen}
        title="删除当前 API 配置"
        message={`确定要删除配置“${activeConfigName}”吗？该配置下的连接参数与项目模型条目将一并移除，此操作无法撤销。`}
        confirmLabel="确认删除"
        tone="danger"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          actions.deleteConfig(view.activeConfigId);
        }}
      />
    </div>
  );
}
