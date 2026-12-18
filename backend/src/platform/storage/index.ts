import path from 'node:path';
import { ensureDir } from './ensure-dir.ts';
import { getStoragePaths, type StoragePaths } from './storage-paths.ts';

export { ensureDir } from './ensure-dir.ts';
export {
  ensureJsonFile,
  readJsonFile,
  updateJsonFileLocked,
  withFileLock,
  writeFileAtomicAsync,
  writeJsonFile,
} from './json-store.ts';
export { LEGACY_PATHS, migrateLegacyStorageIfNeeded } from './legacy-storage.ts';
export { safeResolveWithin } from './safe-path.ts';
export {
  createStorageNamespace,
  ensureScopedStorageDirectories,
  getScopedStoragePaths,
  isDefaultStorageScope,
  isResourceVisibleForScope,
  SCOPED_STORAGE_LAYOUT_VERSION,
} from './scoped-storage.ts';
export { APP_CONFIG_DIR_NAME, BACKEND_ROOT, getDefaultConfigRoot, PROJECT_ROOT } from './storage-base.ts';
export {
  clearStoredStorageRootOverride,
  getBootstrapConfigPath,
  getEffectiveStorageRootInfo,
  getStoredStorageRootOverride,
  writeStoredStorageRootOverride,
} from './storage-bootstrap.ts';
export { getStorageRoot } from './storage-root.ts';

export const STORAGE_PATHS = new Proxy({} as StoragePaths, {
  get(_target, property: string | symbol) {
    if (typeof property !== 'string') return undefined;
    return getStoragePaths()[property as keyof StoragePaths];
  },
}) as StoragePaths;

export function ensureStorageDirectories(): void {
  const storagePaths = getStoragePaths();
  [
    storagePaths.root,
    storagePaths.configDir,
    storagePaths.workflowsDir,
    storagePaths.assistantDir,
    storagePaths.filesDir,
    storagePaths.uploadsDir,
    storagePaths.generatedDir,
    storagePaths.runtimeDir,
    storagePaths.workflowRuntimeDir,
    storagePaths.logsDir,
    storagePaths.appLogsDir,
    storagePaths.workflowRunsDir,
    path.join(storagePaths.generatedDir, 'assistant-images'),
    path.join(storagePaths.generatedDir, 'assistant-videos'),
  ].forEach(ensureDir);
}
