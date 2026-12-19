import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { GenerationRecord } from '../../../../src/shared/types/generation.ts';
import { assetGroupLabel, compareAssets } from '../../../../src/shared/workflow/asset-order.ts';
import { NotFoundError, ValidationError } from '../../app/errors/index.ts';
import { readOutputGeneration } from '../../platform/media/output-generation.ts';
import { getScopedStoragePaths, withFileLock, writeJsonFile } from '../../platform/storage/index.ts';
import { getStoredFileType } from './files.repository.ts';
import type { ScopeOptions } from './types.ts';
import { uploadMetadataRepository } from './upload-metadata.repository.ts';

export const assetMetadataSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    category: z.string().trim().max(60).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    favorite: z.boolean().optional(),
  })
  .strict();

export const assetIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
const pageSize = 48;
const batchIdsSchema = z.array(assetIdSchema).min(1).max(pageSize);
export const assetResolveSchema = z.object({ ids: batchIdsSchema }).strict();
export const assetBatchSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('remove'), ids: batchIdsSchema }).strict(),
  z
    .object({
      action: z.literal('edit'),
      ids: batchIdsSchema,
      patch: assetMetadataSchema
        .pick({ category: true, tags: true })
        .extend({ appendTags: assetMetadataSchema.shape.tags.unwrap().min(1).optional() })
        .refine(
          ({ category, tags, appendTags }) => category !== undefined || tags !== undefined || appendTags !== undefined,
          '请至少选择一个要修改的字段',
        )
        .refine(({ tags, appendTags }) => tags === undefined || appendTags === undefined, '替换和追加标签只能选一种'),
    })
    .strict(),
]);

export const assetQuerySchema = z
  .object({
    search: z.string().trim().max(200).default(''),
    type: z.enum(['all', 'image', 'video', 'audio', 'text', 'data', 'file']).default('all'),
    source: z.enum(['all', 'uploaded', 'generated']).default('all'),
    category: z.string().trim().max(60).default(''),
    favorite: z.enum(['all', 'true']).default('all'),
    sort: z.enum(['newest', 'oldest', 'name', 'size']).default('newest'),
    group: z.enum(['none', 'type', 'source', 'category', 'date']).default('none'),
    page: z.coerce.number().int().min(1).max(100000).default(1),
  })
  .strict();

const storedMetadataSchema = assetMetadataSchema.extend({ removed: z.literal(true).optional() });
type Metadata = z.infer<typeof assetMetadataSchema>;
type StoredMetadata = z.infer<typeof storedMetadataSchema>;
type Query = z.infer<typeof assetQuerySchema>;
export type LibraryAsset = {
  id: string;
  name: string;
  originalName: string;
  source: 'uploaded' | 'generated';
  type: string;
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
};

function metadataFile(options: ScopeOptions) {
  return path.join(getScopedStoragePaths(options.scope).filesDir, 'asset-library.json');
}

function readMetadata(options: ScopeOptions): Record<string, StoredMetadata> {
  const file = metadataFile(options);
  if (!fs.existsSync(file)) return {};
  try {
    return z.record(z.string(), storedMetadataSchema).parse(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    throw new ValidationError('ASSET_METADATA_INVALID', '资产整理信息无法读取，请检查数据目录中的 asset-library.json');
  }
}

function inventory(options: ScopeOptions, metadata = readMetadata(options)): LibraryAsset[] {
  const storage = getScopedStoragePaths(options.scope);
  const uploads = uploadMetadataRepository.listRecords();
  const items: LibraryAsset[] = [];
  for (const source of ['uploaded', 'generated'] as const) {
    const root = source === 'uploaded' ? storage.uploadsDir : storage.generatedDir;
    const visit = (directory: string) => {
      if (!fs.existsSync(directory)) return;
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const absolutePath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          if (source === 'generated') visit(absolutePath);
          continue;
        }
        if (!entry.isFile()) continue;
        // A file may disappear while an upload or output cleanup is completing.
        let stat: fs.Stats;
        try {
          stat = fs.statSync(absolutePath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
          throw error;
        }
        const relativePath = path.relative(root, absolutePath).split(path.sep).join('/');
        const id = createHash('sha256').update(`${source}:${relativePath}`).digest('hex');
        const saved = metadata[id];
        if (saved?.removed) continue;
        const info = { ...getStoredFileType(entry.name) };
        const record = source === 'uploaded' ? uploads[entry.name] : undefined;
        const originalName = record?.fileName || entry.name;
        if (record?.mimeType) {
          const mediaType = record.mimeType.split('/')[0];
          if (['image', 'video', 'audio', 'text'].includes(mediaType)) info.type = mediaType;
        }
        const prefix = source === 'uploaded' ? '/api/files/' : '/api/outputs/';
        const url = prefix + relativePath.split('/').map(encodeURIComponent).join('/');
        const parsed = path.posix.parse(relativePath);
        const thumb = `${parsed.dir ? `${parsed.dir}/` : ''}.thumbnails/${parsed.name}__thumb.jpg`;
        items.push({
          id,
          name: saved?.name || originalName,
          originalName,
          source,
          type: info.type,
          mimeType: record?.mimeType || info.mimeType,
          url,
          thumbnailUrl: info.type === 'image' ? prefix + thumb.split('/').map(encodeURIComponent).join('/') : '',
          size: stat.size,
          modifiedAt: stat.mtimeMs,
          category: saved?.category || '',
          tags: saved?.tags || [],
          favorite: saved?.favorite || false,
        });
      }
    };
    visit(root);
  }
  return items.sort((a, b) => b.modifiedAt - a.modifiedAt || a.id.localeCompare(b.id));
}

async function readAssetGeneration(asset: LibraryAsset, options: ScopeOptions) {
  if (asset.source !== 'generated') return null;
  return readOutputGeneration(
    asset.url.slice('/api/outputs/'.length).split('/').map(decodeURIComponent).join('/'),
    options.scope,
  );
}

export async function listAssets(query: Query, options: ScopeOptions = {}) {
  const assets = inventory(options);
  const search = query.search.toLocaleLowerCase();
  const filtered = assets.filter(
    (asset) =>
      (query.type === 'all' || asset.type === query.type) &&
      (query.source === 'all' || asset.source === query.source) &&
      (!query.category || asset.category === query.category) &&
      (query.favorite !== 'true' || asset.favorite) &&
      (!search ||
        [asset.name, asset.originalName, asset.category, ...asset.tags].join(' ').toLocaleLowerCase().includes(search)),
  );
  filtered.sort((a, b) => compareAssets(a, b, query.sort, query.group));
  const total = filtered.length;
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / pageSize)));
  const items: LibraryAsset[] = [];
  for (const asset of filtered.slice((page - 1) * pageSize, page * pageSize)) {
    items.push({
      ...asset,
      groupLabel: assetGroupLabel(asset, query.group),
      generation: await readAssetGeneration(asset, options),
    });
  }
  return {
    items,
    total,
    page,
    pageSize,
    categories: [...new Set(assets.map((asset) => asset.category).filter(Boolean))].sort(),
    libraryTotal: assets.length,
  };
}

export function resolveAssets(ids: string[], options: ScopeOptions = {}) {
  const assets = new Map(inventory(options).map((asset) => [asset.id, asset]));
  return [...new Set(ids)].flatMap((id) => assets.get(id) ?? []);
}

function mergeMetadata(current: Metadata | undefined, patch: Metadata) {
  return { ...current, ...patch, ...(patch.tags ? { tags: [...new Set(patch.tags)] } : {}) };
}

export async function updateAsset(id: string, patch: Metadata, options: ScopeOptions = {}) {
  const { asset, nextMeta } = await withFileLock(metadataFile(options), () => {
    const metadata = readMetadata(options);
    const found = inventory(options, metadata).find((item) => item.id === id);
    if (!found) throw new NotFoundError('ASSET_NOT_FOUND', '资产文件不存在，请刷新资产库');
    metadata[id] = mergeMetadata(metadata[id], patch);
    writeJsonFile(metadataFile(options), metadata);
    return { asset: found, nextMeta: metadata[id] };
  });
  return {
    ...asset,
    ...nextMeta,
    generation: await readAssetGeneration(asset, options),
  };
}

export async function mutateAssetBatch(request: z.infer<typeof assetBatchSchema>, options: ScopeOptions = {}) {
  const ids = [...new Set(request.ids)];
  await withFileLock(metadataFile(options), () => {
    const metadata = readMetadata(options);
    const assets = new Map(inventory(options, metadata).map((asset) => [asset.id, asset]));
    for (const id of ids) {
      if (!assets.has(id) && !(request.action === 'remove' && metadata[id]?.removed)) {
        throw new NotFoundError('ASSET_NOT_FOUND', '部分资产已不存在，请刷新资产库后重试');
      }
    }
    if (request.action === 'remove') {
      for (const id of ids) metadata[id] = { removed: true };
    } else {
      const { appendTags, ...patch } = request.patch;
      for (const id of ids) {
        const tags = appendTags && [...new Set([...(metadata[id]?.tags ?? []), ...appendTags])];
        if (tags && tags.length > 20) {
          throw new ValidationError(
            'ASSET_TAG_LIMIT',
            `「${assets.get(id)?.name}」追加后会超过 20 个标签，批量编辑未保存`,
          );
        }
        metadata[id] = mergeMetadata(metadata[id], tags ? { ...patch, tags } : patch);
      }
    }
    writeJsonFile(metadataFile(options), metadata);
  });
  return { count: ids.length };
}

export async function removeAsset(id: string, options: ScopeOptions = {}) {
  await mutateAssetBatch({ action: 'remove', ids: [id] }, options);
  return { id };
}
