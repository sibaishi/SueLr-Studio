import type { LibraryAsset } from '@/domains/workflow/lib/api/assets';

export const ASSET_DRAG_MIME = 'application/x-suelr-asset';

export interface DraggedLibraryAsset {
  id: string;
  name: string;
  type: LibraryAsset['type'];
  url: string;
  thumbnailUrl: string;
}
