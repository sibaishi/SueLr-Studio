import { type ColorGradingParams, cloneColorGradingParams, normalizeColorGradingParams } from './colorGrading';

const STORAGE_KEY = 'suelr_custom_color_presets_v1';

export interface SavedColorPreset {
  id: string;
  name: string;
  params: ColorGradingParams;
  createdAt: number;
}

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function writePresets(presets: SavedColorPreset[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // Ignore quota or privacy-mode storage errors cleanly.
  }
}

export function loadCustomGradingPresets(): SavedColorPreset[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: SavedColorPreset[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Partial<SavedColorPreset>;
      if (typeof record.id !== 'string' || !record.id.trim()) continue;
      const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : '自定义预设';
      const createdAt =
        typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0;
      result.push({
        id: record.id,
        name,
        params: normalizeColorGradingParams(record.params),
        createdAt,
      });
    }
    return result;
  } catch {
    return [];
  }
}

export function saveCustomGradingPreset(name: string, params: ColorGradingParams): SavedColorPreset[] {
  const trimmedName = name.trim() || '自定义预设';
  const existing = loadCustomGradingPresets();
  const nextPreset: SavedColorPreset = {
    id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: trimmedName,
    params: cloneColorGradingParams(params),
    createdAt: Date.now(),
  };
  const updated = [nextPreset, ...existing];
  writePresets(updated);
  return updated;
}

export function deleteCustomGradingPreset(id: string): SavedColorPreset[] {
  const existing = loadCustomGradingPresets();
  const updated = existing.filter((preset) => preset.id !== id);
  writePresets(updated);
  return updated;
}
