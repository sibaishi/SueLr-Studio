import type { CSSProperties } from 'react';
import { GlassHost } from '@/ui/GlassSurface';
import { Badge } from '@/ui/PanelPrimitives';
import type { SettingsModuleMeta } from '../shared';

type SettingsNavigationSidebarProps = {
  modules: SettingsModuleMeta[];
  activeModule: SettingsModuleMeta['id'];
  onSelectModule: (id: SettingsModuleMeta['id']) => void;
};

export function SettingsNavigationSidebar({ modules, activeModule, onSelectModule }: SettingsNavigationSidebarProps) {
  return (
    <GlassHost as="aside" className="modal-inset-panel settings-sidebar">
      <div className="settings-sidebar__header">
        <div className="settings-eyebrow">模块</div>
        <h2 className="settings-section-title">导航</h2>
        <p className="settings-sidebar__subtitle">按能力分区浏览设置，减少在不同模块间来回切换。</p>
      </div>

      <nav className="settings-sidebar__nav" aria-label="设置模块导航">
        {modules.map((module) => {
          const Icon = module.icon;
          const active = activeModule === module.id;
          return (
            <button
              key={module.id}
              type="button"
              onClick={() => onSelectModule(module.id)}
              data-testid={`settings-module-${module.id}`}
              aria-current={active ? 'page' : undefined}
              className={`settings-nav-item ${active ? 'settings-nav-item--active' : ''}`}
              style={{ '--settings-nav-accent': module.accent } as CSSProperties}
            >
              <div className="settings-nav-item__row">
                <div className="settings-nav-item__lead">
                  <div className="settings-nav-item__icon">
                    <Icon size={16} aria-hidden="true" />
                  </div>
                  <div className="settings-nav-item__text">
                    <div className="settings-nav-item__label">{module.label}</div>
                    <div className="settings-nav-item__desc">{module.desc}</div>
                  </div>
                </div>
                <Badge compact className="settings-nav-item__badge" accent={active ? module.accent : undefined}>
                  {module.stat}
                </Badge>
              </div>
            </button>
          );
        })}
      </nav>
    </GlassHost>
  );
}
