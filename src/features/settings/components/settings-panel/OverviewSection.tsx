import type { ApiConfig } from '@/shared/types';
import type { SettingsModuleMeta } from '../shared';
import { eyebrowStyle, mutedPanelStyle } from '../styles';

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
  return (
    <div className="flex-col" style={{ gap: 'var(--ui-space-4)' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 'var(--ui-space-3)',
        }}
      >
        <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
          <div style={eyebrowStyle()}>连接</div>
          <div
            style={{
              fontSize: 24,
              fontWeight: 700,
              color: 'var(--color-text-primary)',
              marginTop: 'var(--ui-space-2)',
            }}
          >
            {connectionLabel}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 'var(--ui-space-2)' }}>
            {configStats.total} 项配置
          </div>
        </div>
        <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
          <div style={eyebrowStyle()}>模型</div>
          <div
            style={{
              fontSize: 24,
              fontWeight: 700,
              color: 'var(--color-text-primary)',
              marginTop: 'var(--ui-space-2)',
            }}
          >
            {configStats.totalModels}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 'var(--ui-space-2)' }}>
            跨全部配置
          </div>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 0.9fr)',
          gap: 'var(--ui-space-3)',
        }}
      >
        <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-5)' }}>
          <div style={eyebrowStyle()}>能力分布</div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
              gap: 'var(--ui-space-3)',
              marginTop: 'var(--ui-space-3)',
            }}
          >
            <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
              <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>Chat</div>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 700,
                  color: 'var(--color-text-primary)',
                  marginTop: 'var(--ui-space-2)',
                }}
              >
                {configStats.chat}
              </div>
            </div>
            <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
              <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>Image</div>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 700,
                  color: 'var(--color-text-primary)',
                  marginTop: 'var(--ui-space-2)',
                }}
              >
                {configStats.image}
              </div>
            </div>
            <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
              <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>Video</div>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 700,
                  color: 'var(--color-text-primary)',
                  marginTop: 'var(--ui-space-2)',
                }}
              >
                {configStats.video}
              </div>
            </div>
            <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
              <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>音频</div>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 700,
                  color: 'var(--color-text-primary)',
                  marginTop: 'var(--ui-space-2)',
                }}
              >
                {configStats.audio}
              </div>
            </div>
            <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
              <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>MJ</div>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 700,
                  color: 'var(--color-text-primary)',
                  marginTop: 'var(--ui-space-2)',
                }}
              >
                {configStats.midjourney}
              </div>
            </div>
          </div>
        </div>

        <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-5)' }}>
          <div style={eyebrowStyle()}>已启用配置</div>
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              gap: 'var(--ui-space-3)',
              marginTop: 'var(--ui-space-3)',
            }}
          >
            <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--color-text-primary)' }}>{configStats.total}</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>项配置已启用</div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ui-space-2)', marginTop: 'var(--ui-space-4)' }}>
            {apiConfigs
              .filter((c) => c.enabled !== false)
              .map((config) => (
                <span
                  key={config.id}
                  style={{
                    display: 'inline-block',
                    fontSize: 11,
                    padding: 'var(--ui-space-1) var(--ui-space-2)',
                    borderRadius: 999,
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-bg-secondary)',
                    color: 'var(--color-text-secondary)',
                    maxWidth: '5.2em',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {config.name || config.base || config.id}
                </span>
              ))}
          </div>
        </div>
      </div>

      <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-5)' }}>
        <div style={eyebrowStyle()}>建议</div>
        <div className="flex-col" style={{ gap: 'var(--ui-space-3)', marginTop: 'var(--ui-space-3)' }}>
          <button
            type="button"
            onClick={() => onSelectModule('connection')}
            style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)', textAlign: 'left', cursor: 'pointer' }}
          >
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>检查连接配置</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 'var(--ui-space-2)' }}>
              管理 Provider、鉴权方式、模型端点和出站代理。
            </div>
          </button>
          <button
            type="button"
            onClick={() => onSelectModule('models')}
            style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)', textAlign: 'left', cursor: 'pointer' }}
          >
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>整理项目模型库</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 'var(--ui-space-2)' }}>
              导入、启用、禁用并标记对话、图像、视频、MJ 模型能力。
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
