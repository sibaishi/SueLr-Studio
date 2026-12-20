import { BLEND_MODES, type CanvasLayer, type CanvasSnapshot, MAX_CANVAS_PIXELS, MAX_IMAGE_SIDE } from './types';

export const CANVAS_PROJECT_VERSION = 1;
export const CANVAS_PROJECT_DB_NAME = 'suelr_canvas_projects';
export const CANVAS_PROJECT_STORE_NAME = 'projects';
export const MAX_CANVAS_PROJECTS = 24;

export type CanvasBackgroundMode = 'white' | 'transparent';

export interface SerializedCanvasLayer {
  id: string;
  name: string;
  dataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blend: GlobalCompositeOperation;
}

export interface SerializedCanvasProject {
  version: 1;
  key: string;
  width: number;
  height: number;
  backgroundMode: CanvasBackgroundMode;
  activeId: string;
  layers: SerializedCanvasLayer[];
  updatedAt: number;
}

const VALID_BLENDS = new Set<string>(BLEND_MODES.map(([mode]) => mode));
const pendingFileProjects = new WeakMap<File, SerializedCanvasProject>();

export function normalizeCanvasProjectKey(rawKey: string): string {
  const trimmed = String(rawKey || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
    return trimmed;
  }
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const parsed = new URL(trimmed, base);
    if (
      parsed.pathname.startsWith('/api/files/') ||
      parsed.pathname.startsWith('/api/outputs/') ||
      parsed.pathname.startsWith('/api/runtime/')
    ) {
      return `${parsed.pathname}${parsed.search}`;
    }
    if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
      return `${parsed.pathname}${parsed.search}`;
    }
    return parsed.href;
  } catch {
    return trimmed;
  }
}

function isValidDimension(width: unknown, height: unknown): boolean {
  if (typeof width !== 'number' || typeof height !== 'number') return false;
  if (!Number.isInteger(width) || !Number.isInteger(height)) return false;
  if (width < 1 || height < 1 || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) return false;
  return width * height <= MAX_CANVAS_PIXELS;
}

function isValidSerializedLayer(value: unknown): value is SerializedCanvasLayer {
  if (!value || typeof value !== 'object') return false;
  const layer = value as Partial<SerializedCanvasLayer>;
  return (
    typeof layer.id === 'string' &&
    layer.id.length > 0 &&
    typeof layer.name === 'string' &&
    layer.name.length > 0 &&
    typeof layer.dataUrl === 'string' &&
    layer.dataUrl.startsWith('data:image/') &&
    typeof layer.x === 'number' &&
    Number.isFinite(layer.x) &&
    typeof layer.y === 'number' &&
    Number.isFinite(layer.y) &&
    isValidDimension(layer.width, layer.height) &&
    typeof layer.visible === 'boolean' &&
    typeof layer.locked === 'boolean' &&
    typeof layer.opacity === 'number' &&
    Number.isFinite(layer.opacity) &&
    layer.opacity >= 0 &&
    layer.opacity <= 1 &&
    typeof layer.blend === 'string' &&
    VALID_BLENDS.has(layer.blend)
  );
}

export function isValidSerializedCanvasProject(value: unknown): value is SerializedCanvasProject {
  if (!value || typeof value !== 'object') return false;
  const project = value as Partial<SerializedCanvasProject>;
  if (project.version !== CANVAS_PROJECT_VERSION) return false;
  if (typeof project.key !== 'string' || !project.key.trim()) return false;
  if (!isValidDimension(project.width, project.height)) return false;
  if (project.backgroundMode !== 'white' && project.backgroundMode !== 'transparent') return false;
  if (!Array.isArray(project.layers) || project.layers.length === 0) return false;
  if (!project.layers.every(isValidSerializedLayer)) return false;
  if (typeof project.activeId !== 'string' || !project.layers.some((layer) => layer.id === project.activeId)) {
    return false;
  }
  return typeof project.updatedAt === 'number' && Number.isFinite(project.updatedAt);
}

export function serializeCanvasSnapshot(
  snapshot: CanvasSnapshot,
  options: {
    key: string;
    backgroundMode: CanvasBackgroundMode;
    updatedAt?: number;
    encodePixels?: (pixels: HTMLCanvasElement) => string;
  },
): SerializedCanvasProject {
  const encode = options.encodePixels ?? ((pixels: HTMLCanvasElement) => pixels.toDataURL('image/png'));
  const normalizedKey = normalizeCanvasProjectKey(options.key) || 'untitled';
  const layers: SerializedCanvasLayer[] = snapshot.layers.map((layer) => ({
    id: layer.id,
    name: layer.name || '图层',
    dataUrl: encode(layer.pixels),
    x: Math.round(layer.x),
    y: Math.round(layer.y),
    width: Math.max(1, Math.round(layer.pixels.width)),
    height: Math.max(1, Math.round(layer.pixels.height)),
    visible: Boolean(layer.visible),
    locked: Boolean(layer.locked),
    opacity: Math.max(0, Math.min(1, Number.isFinite(layer.opacity) ? layer.opacity : 1)),
    blend: VALID_BLENDS.has(layer.blend) ? layer.blend : 'source-over',
  }));
  const activeId = layers.some((layer) => layer.id === snapshot.activeId)
    ? snapshot.activeId
    : (layers[layers.length - 1]?.id ?? '');

  return {
    version: CANVAS_PROJECT_VERSION,
    key: normalizedKey,
    width: Math.max(1, Math.round(snapshot.width)),
    height: Math.max(1, Math.round(snapshot.height)),
    backgroundMode: options.backgroundMode,
    activeId,
    layers,
    updatedAt: options.updatedAt ?? Date.now(),
  };
}

export async function deserializeCanvasProject(
  raw: unknown,
  decodePixels: (layer: SerializedCanvasLayer) => Promise<HTMLCanvasElement>,
): Promise<{
  snapshot: CanvasSnapshot;
  backgroundMode: CanvasBackgroundMode;
  layerCount: number;
} | null> {
  if (!isValidSerializedCanvasProject(raw)) return null;
  try {
    const layers: CanvasLayer[] = [];
    for (const serialized of raw.layers) {
      const pixels = await decodePixels(serialized);
      layers.push({
        id: serialized.id,
        name: serialized.name,
        pixels,
        x: serialized.x,
        y: serialized.y,
        visible: serialized.visible,
        locked: serialized.locked,
        opacity: serialized.opacity,
        blend: serialized.blend,
      });
    }
    return {
      snapshot: {
        width: raw.width,
        height: raw.height,
        layers,
        activeId: raw.activeId,
      },
      backgroundMode: raw.backgroundMode,
      layerCount: layers.length,
    };
  } catch {
    return null;
  }
}

export function pruneCanvasProjects(
  projects: SerializedCanvasProject[],
  maxEntries = MAX_CANVAS_PROJECTS,
): { kept: SerializedCanvasProject[]; evictedKeys: string[] } {
  const limit = Math.max(0, Math.floor(maxEntries));
  const sorted = [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
  const kept = sorted.slice(0, limit);
  const evictedKeys = sorted.slice(limit).map((project) => project.key);
  return { kept, evictedKeys };
}

export function registerPendingFileProject(file: File, project: SerializedCanvasProject): void {
  pendingFileProjects.set(file, project);
}

export function consumePendingFileProject(file: File): SerializedCanvasProject | null {
  const project = pendingFileProjects.get(file) ?? null;
  if (project) pendingFileProjects.delete(file);
  return project;
}

function openCanvasProjectDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(CANVAS_PROJECT_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(CANVAS_PROJECT_STORE_NAME)) {
          const store = db.createObjectStore(CANVAS_PROJECT_STORE_NAME, { keyPath: 'key' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCanvasProject(project: SerializedCanvasProject): Promise<boolean> {
  const normalizedKey = normalizeCanvasProjectKey(project.key);
  if (!normalizedKey) return false;
  const record: SerializedCanvasProject = {
    ...project,
    key: normalizedKey,
    updatedAt: project.updatedAt || Date.now(),
  };
  if (!isValidSerializedCanvasProject(record)) return false;

  const db = await openCanvasProjectDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CANVAS_PROJECT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(CANVAS_PROJECT_STORE_NAME);
      store.put(record);
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const all = Array.isArray(getAllReq.result)
          ? (getAllReq.result as SerializedCanvasProject[]).filter(isValidSerializedCanvasProject)
          : [];
        const { evictedKeys } = pruneCanvasProjects(all, MAX_CANVAS_PROJECTS);
        for (const evictedKey of evictedKeys) {
          store.delete(evictedKey);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadCanvasProject(rawKey: string): Promise<SerializedCanvasProject | null> {
  const normalizedKey = normalizeCanvasProjectKey(rawKey);
  if (!normalizedKey) return null;

  const db = await openCanvasProjectDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CANVAS_PROJECT_STORE_NAME, 'readonly');
      const store = tx.objectStore(CANVAS_PROJECT_STORE_NAME);
      const request = store.get(normalizedKey);
      request.onsuccess = () => {
        const result = request.result;
        db.close();
        resolve(isValidSerializedCanvasProject(result) ? result : null);
      };
      request.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}
