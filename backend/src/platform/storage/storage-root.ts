import { BACKEND_ROOT, getDefaultConfigRoot, PROJECT_ROOT } from './storage-base.ts';
import { getEffectiveStorageRootInfo } from './storage-bootstrap.ts';

export { BACKEND_ROOT, getDefaultConfigRoot, PROJECT_ROOT };

export function getStorageRoot() {
  return getEffectiveStorageRootInfo().effectiveRoot;
}
