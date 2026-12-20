import type { ApiConfig } from '@/shared/types';
import type { SettingsModuleMeta } from '../shared';
import { AppUpdateCard } from './AppUpdateCard';

export type SettingsConfigStats = {
  total: number;
  totalModels: number;
  chat: number;
  image: number;
  video: number;
  audio: number;
  midjourney: number;
};

type OverviewSectionProps = {
  apiConfigs: ApiConfig[];
  configStats: SettingsConfigStats;
  connectionLabel: string;
  onSelectModule: (moduleId: SettingsModuleMeta['id']) => void;
};

export function OverviewSection({ apiConfigs, configStats, connectionLabel, onSelectModule }: OverviewSectionProps) {
  const capabilityItems = [
    { key: 'chat', label: '对话', count: configStats.chat },
    { key: 'image', label: '图像', count: configStats.image },
    { key: 'video', label: '视频', count: configStats.video },
    { key: 'audio', label: '音频', count: configStats.audio },
    { key: 'midjourney', label: 'Midjourney', count: configStats.midjourney },
  ];

  const enabledConfigs = apiConfigs.filter((c) => c.enabled !== false);

  return (
    <div className="settings-section-stack">
      <div className="settings-kpi-grid">
        <div className="settings-muted-card settings-kpi-card">
          <div className="settings-eyebrow">连接状态</div>
          <div className="settings-kpi-value">{connectionLabel}</div>
          <div className="settings-kpi-meta">{configStats.total} 项配置已启用</div>
        </div>
        <div className="settings-muted-card settings-kpi-card">
          <div className="settings-eyebrow">项目模型</div>
          <div className="settings-kpi-value settings-tabular-nums">{configStats.totalModels}</div>
          <div className="settings-kpi-meta">跨全部已启用配置</div>
        </div>
      </div>

      <div className="settings-overview-split">
        <div className="settings-muted-card settings-card-padded">
          <div className="settings-eyebrow">能力分布</div>
          <div className="settings-capability-grid">
            {capabilityItems.map((item) => (
              <div key={item.key} className="settings-muted-card settings-capability-card">
                <div className="settings-capability-label">{item.label}</div>
                <div className="settings-capability-value settings-tabular-nums">{item.count}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="settings-muted-card settings-card-padded">
          <div className="settings-eyebrow">已启用配置</div>
          <div className="settings-enabled-summary">
            <div className="settings-enabled-count settings-tabular-nums">{configStats.total}</div>
            <div className="settings-enabled-unit">项配置已启用</div>
          </div>
          <div className="settings-config-pill-list">
            {enabledConfigs.map((config) => (
              <span key={config.id} className="settings-config-pill" title={config.name || config.base || config.id}>
                {config.name || config.base || config.id}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="settings-muted-card settings-card-padded">
        <div className="settings-eyebrow">常用入口</div>
        <div className="settings-suggestion-list">
          <button
            type="button"
            onClick={() => onSelectModule('connection')}
            className="settings-muted-card settings-suggestion-card"
          >
            <div className="settings-suggestion-card__title">检查连接配置</div>
            <div className="settings-suggestion-card__desc">管理渠道连接、认证方式与接口协议适配。</div>
          </button>
          <button
            type="button"
            onClick={() => onSelectModule('models')}
            className="settings-muted-card settings-suggestion-card"
          >
            <div className="settings-suggestion-card__title">整理项目模型库</div>
            <div className="settings-suggestion-card__desc">
              导入、启用、停用并标记对话、图像、视频、音频与 Midjourney 模型能力。
            </div>
          </button>
        </div>
      </div>

      <AppUpdateCard />
    </div>
  );
}
