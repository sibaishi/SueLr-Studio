import { THEME_LABELS } from '@/app/theme/constants';
import type { ThemeMode } from '@/shared/types';
import { GlassHost } from '@/ui/GlassSurface';
import { eyebrowStyle, mutedPanelStyle, sectionTitleStyle } from '../styles';
import type { SettingsConfigStats } from './OverviewSection';

type SettingsSystemOverviewAsideProps = {
  configStats: SettingsConfigStats;
  themeMode: ThemeMode;
};

export function SettingsSystemOverviewAside({ configStats, themeMode }: SettingsSystemOverviewAsideProps) {
  return (
    <aside style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, overflow: 'hidden' }}>
      <GlassHost
        as="div"
        className="modal-inset-panel"
        style={{ padding: 'var(--ui-space-3)', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
      >
        <div>
          <div style={eyebrowStyle()}>实时概览</div>
          <h2 style={{ ...sectionTitleStyle(), marginTop: 'var(--ui-space-2)' }}>系统概览</h2>
        </div>
        <div className="flex-col" style={{ gap: 'var(--ui-space-3)', marginTop: 'var(--ui-space-4)', flex: 1 }}>
          <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>已配置模型</div>
            <div
              style={{
                fontSize: 28,
                fontWeight: 700,
                color: 'var(--color-text-primary)',
                marginTop: 'var(--ui-space-2)',
              }}
            >
              {configStats.totalModels}
            </div>
            <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 'var(--ui-space-2)' }}>
              跨全部配置
            </div>
          </div>

          <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)' }}>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>已启用配置</div>
            <div
              style={{
                fontSize: 28,
                fontWeight: 700,
                color: 'var(--color-text-primary)',
                marginTop: 'var(--ui-space-2)',
              }}
            >
              {configStats.total}
            </div>
            <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 'var(--ui-space-2)' }}>
              项 API 配置
            </div>
          </div>
        </div>

        <div style={{ ...mutedPanelStyle(), padding: 'var(--ui-space-4)', flexShrink: 0 }}>
          <div style={eyebrowStyle()}>主题模式</div>
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: 'var(--color-text-primary)',
              marginTop: 'var(--ui-space-2)',
            }}
          >
            {THEME_LABELS[themeMode]}
          </div>
          <div
            style={{
              fontSize: 11,
              lineHeight: 1.45,
              color: 'var(--color-text-secondary)',
              marginTop: 'var(--ui-space-1)',
            }}
          >
            当前工作室显示风格
          </div>
        </div>
      </GlassHost>
    </aside>
  );
}
