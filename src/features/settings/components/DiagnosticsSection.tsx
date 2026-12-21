import { SectionCard } from '@/ui/PanelPrimitives';
import { formatRuntimeModeLabel } from '../runtimePresentation';
import { DiagnosticsLogPanel } from './DiagnosticsLogPanel';
import type { SettingsActions, SettingsViewModel } from './shared';

type Props = {
  T: Record<string, string>;
  actions: SettingsActions;
  view: SettingsViewModel;
};

export function DiagnosticsSection({ actions, view }: Props) {
  const capabilityCards = [
    { key: 'chat', label: '对话', desc: '已启用的对话模型' },
    { key: 'image', label: '图像', desc: '已启用的图像模型' },
    { key: 'video', label: '视频', desc: '已启用的视频模型' },
    { key: 'audio', label: '音频', desc: '已启用的音频模型' },
    { key: 'midjourney', label: 'Midjourney', desc: '已启用的 Midjourney 模型' },
  ] as const;

  return (
    <div className="settings-section-stack">
      <SectionCard
        title="诊断"
        description="查看模型覆盖情况、当前运行模式和最近运行反馈，方便快速定位工作流配置问题。"
      >
        <div className="settings-diagnostics-capabilities">
          {capabilityCards.map((item) => (
            <div key={item.key} className="settings-muted-card settings-diagnostics-capability-card">
              <div className="settings-capability-label">{item.label}</div>
              <div className="settings-diagnostics-capability-value settings-tabular-nums">
                {view.projectModels.filter((model) => model.type === item.key && model.enabled).length}
              </div>
              <div className="settings-diagnostics-capability-desc">{item.desc}</div>
            </div>
          ))}
        </div>

        <div data-testid="settings-runtime-diagnostics" className="settings-diagnostics-runtime-grid">
          <div className="settings-muted-card settings-info-card">
            <div className="settings-eyebrow">运行模式</div>
            <div className="settings-diagnostics-runtime-value">
              {formatRuntimeModeLabel(view.runtimeCapabilities?.mode)}
            </div>
            <div className="settings-info-card__meta">原始标识：{view.runtimeCapabilities?.mode || 'unknown'}</div>
          </div>

          <div className="settings-muted-card settings-info-card">
            <div className="settings-eyebrow">运行能力</div>
            <div className="settings-diagnostics-capabilities-list">
              <div data-testid="settings-capability-select-directory">
                文件夹选择：{view.canSelectDirectory ? '可用' : '禁用'}
              </div>
              <div data-testid="settings-capability-restart-backend">
                重启本地服务：{view.canRestartBackend ? '可用' : '禁用'}
              </div>
              <div data-testid="settings-capability-embedded-shell">
                内置 Shell：{view.runtimeCapabilities?.hasEmbeddedShell ? '可用' : '禁用'}
              </div>
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="运行日志" description="集中查看最近的连接、导入、搜索和后端运行反馈。">
        <DiagnosticsLogPanel logs={view.logs} onClear={actions.onClearLogs} />
      </SectionCard>
    </div>
  );
}
