import type { CSSProperties } from 'react';

export type SettingsModuleId = 'overview' | 'connection' | 'models' | 'workspace' | 'diagnostics';

export function fuzzyMatch(text: string, query: string) {
  const normalizedQuery = query.trim().toLowerCase();
  return !normalizedQuery || text.toLowerCase().includes(normalizedQuery);
}

export function mutedPanelStyle(): CSSProperties {
  return {
    background: 'var(--color-bg-secondary)',
    border: '1px solid var(--color-border)',
    borderRadius: 'var(--ui-radius-small)',
  };
}

export function sectionTitleStyle(): CSSProperties {
  return {
    fontSize: 18,
    fontWeight: 700,
    color: 'var(--color-text-primary)',
    margin: 0,
  };
}

export function eyebrowStyle(): CSSProperties {
  return {
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    color: 'var(--color-text-tertiary)',
  };
}
