import type { GenerationRecord } from '@/shared/types/generation';
import { workflowApiFetch } from './base';

export interface LibraryAsset {
  id: string;
  name: string;
  originalName: string;
  source: 'uploaded' | 'generated';
  type: 'image' | 'video' | 'audio' | 'text' | 'data' | 'file';
  mimeType: string;
  url: string;
  thumbnailUrl: string;
  size: number;
  modifiedAt: number;
  category: string;
  tags: string[];
  favorite: boolean;
  generation?: GenerationRecord | null;
  groupLabel?: string;
}
export interface AssetPage {
  items: LibraryAsset[];
  total: number;
  page: number;
  pageSize: number;
  categories: string[];
  libraryTotal: number;
}
export type AssetMetadata = Pick<LibraryAsset, 'name' | 'category' | 'tags' | 'favorite'>;
export function fetchAssets(query: URLSearchParams, signal?: AbortSignal) {
  return workflowApiFetch<AssetPage>(`/assets?${query}`, { signal });
}
export function updateAsset(id: string, metadata: Partial<AssetMetadata>) {
  return workflowApiFetch<LibraryAsset>(`/assets/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
}

export function removeAsset(id: string) {
  return workflowApiFetch<{ id: string }>(`/assets/${id}`, { method: 'DELETE' });
}

export type AssetBatchChange =
  | { action: 'remove' }
  | {
      action: 'edit';
      patch: { category?: string } & ({ tags?: string[]; appendTags?: never } | { tags?: never; appendTags: string[] });
    };

export function mutateAssetBatch(ids: string[], change: AssetBatchChange) {
  return workflowApiFetch<{ count: number }>('/assets/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, ...change }),
  });
}

export function resolveLibraryAssets(ids: string[]) {
  return workflowApiFetch<LibraryAsset[]>('/assets/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
}
