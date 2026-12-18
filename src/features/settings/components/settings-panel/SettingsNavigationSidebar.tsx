import { GlassHost } from '@/ui/GlassSurface';
import { Badge } from '@/ui/PanelPrimitives';
import { themeTint } from '@/ui/theme';
import type { SettingsModuleMeta } from '../shared';
import { eyebrowStyle, mutedPanelStyle, sectionTitleStyle } from '../styles';

type SettingsNavigationSidebarProps = {
  modules: SettingsModuleMeta[];
  activeModule: SettingsModuleMeta['id'];
  activeModuleMeta: SettingsModuleMeta;
  onSelectModule: (id: SettingsModuleMeta['id']) => void;
};

export function SettingsNavigationSidebar({
  modules,
  activeModule,
  activeModuleMeta,
  onSelectModule,
}: SettingsNavigationSidebarProps) {
  const ActiveModuleIcon = activeModuleMeta.icon;

  return (
    <GlassHost
      as="aside"
      className="modal-inset-panel"
      style={{
        padding: 'var(--ui-space-3)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--ui-space-3)',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      <div>
        <div style={eyebrowStyle()}>模块</div>
        <h2 style={{ ...sectionTitleStyle(), marginTop: 'var(--ui-space-2)' }}>导航</h2>
        <p
          style={{
            fontSize: 12,
            lineHeight: 1.6,
            color: 'var(--color-text-secondary)',
            margin: 'var(--ui-space-2) 0 0',
          }}
        >
          按能力分区浏览设置，减少在相近模块之间来回跳转。
        </p>
      </div>

      <div className="flex-col" style={{ gap: 'var(--ui-space-2)', flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
        {modules.map((module) => {
          const Icon = module.icon;
          const active = activeModule === module.id;
          return (
            <button
              key={module.id}
              onClick={() => onSelectModule(module.id)}
              data-testid={`settings-module-${module.id}`}
              aria-current={active ? 'page' : undefined}
              style={{
                ...mutedPanelStyle(),
                textAlign: 'left',
                padding: 'var(--ui-space-3)',
                cursor: 'pointer',
                background: active ? themeTint(module.accent, 9) : 'var(--color-bg-secondary)',
                borderColor: active ? themeTint(module.accent, 27) : 'var(--color-border)',
                boxShadow: active ? `0 16px 32px ${themeTint(module.accent, 9)}` : 'none',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 'var(--ui-space-3)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ui-space-3)', minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      flex: '0 0 32px',
                      borderRadius: 'var(--ui-radius-control)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: themeTint(module.accent, 13),
                      color: module.accent,
                    }}
                  >
                    <Icon size={16} />
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                      {module.label}
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        lineHeight: 1.35,
                        color: 'var(--color-text-secondary)',
                        marginTop: 'var(--ui-space-1)',
                        whiteSpace: 'normal',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {module.desc}
                    </div>
                  </div>
                </div>
                <Badge compact accent={active ? module.accent : undefined}>
                  {module.stat}
                </Badge>
              </div>
            </button>
          );
        })}
      </div>

      <div style={{ ...mutedPanelStyle(), flex: '0 0 auto', padding: 'var(--ui-space-3)' }}>
        <div style={eyebrowStyle()}>当前模块</div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--ui-space-3)',
            marginTop: 'var(--ui-space-3)',
          }}
        >
          <div
            style={{
              width: 'var(--ui-control-compact-size)',
              height: 'var(--ui-control-compact-size)',
              borderRadius: 'var(--ui-radius-control)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: themeTint(activeModuleMeta.accent, 13),
              color: activeModuleMeta.accent,
            }}
          >
            <ActiveModuleIcon size={16} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
              {activeModuleMeta.label}
            </div>
            <div
              style={{
                fontSize: 11,
                lineHeight: 1.45,
                color: 'var(--color-text-secondary)',
                marginTop: 'var(--ui-space-1)',
              }}
            >
              {activeModuleMeta.desc}
            </div>
          </div>
        </div>
      </div>
    </GlassHost>
  );
}
