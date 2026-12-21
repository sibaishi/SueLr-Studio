import { strFromU8, strToU8, unzipSync } from 'fflate';
import { workflowApiFetch } from './api/base';
import { getUploadedFilenameFromUrl, uploadFile } from './api/files';
import { ArchiveSizeLimitError, archiveLimit, downloadArchive, readArchiveAsset, safeArchiveName } from './fileArchive';
import { parseWorkflowImport } from './importExport';
import type { PersistedWorkflow } from './persistenceTypes';

const mediaExtensions = /\.(png|jpe?g|webp|gif|svg|avif|bmp|mp4|webm|mov|m4v|mkv|mp3|m4a|ogg|wav|aac|flac)$/i;
const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  aac: 'audio/aac',
  flac: 'audio/flac',
};

function resolveArchiveAssetMime(fileName: string, rawType: string): string {
  const normalized = String(rawType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (/^(image|video|audio)\//.test(normalized)) return normalized;
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXTENSION[ext] || normalized;
}
function isLocalAsset(value: string) {
  if (!/^\/api\/(files|outputs|runtime\/workflows)\/[^?#\\]+$/.test(value)) return false;
  try {
    return value
      .split('/')
      .slice(3)
      .every((segment) => {
        const decoded = decodeURIComponent(segment);
        return decoded && decoded !== '.' && decoded !== '..' && !/[\\/]/.test(decoded);
      });
  } catch {
    return false;
  }
}

function mapStrings(value: unknown, map: (value: string) => string): unknown {
  if (typeof value === 'string') return map(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, map)]));
}

export function getWorkflowAssetReferences(workflow: unknown) {
  const references = new Set<string>();
  mapStrings(workflow, (value) => {
    if (isLocalAsset(value)) references.add(value);
    return value;
  });
  return [...references];
}

export function describeWorkflowArchiveAsset(url: string) {
  const name = safeArchiveName(decodeURIComponent(url.split('/').at(-1) || ''));
  const reason = url.startsWith('/api/runtime/')
    ? '临时结果，请先保存为素材'
    : !mediaExtensions.test(name)
      ? '文件格式不支持打包'
      : undefined;
  return { name, reason };
}

export async function exportWorkflowArchive(workflow: PersistedWorkflow, name: string, references: string[]) {
  const entries: Record<string, Uint8Array> = Object.create(null);
  const assets: { url: string; entry: string; fileName: string; type: string }[] = [];
  let remaining = archiveLimit;
  for (const url of references) {
    const { name: fileName, reason } = describeWorkflowArchiveAsset(url);
    if (reason) throw new Error(`无法打包「${fileName}」：${reason}。`);
    const blob = await readArchiveAsset(url, remaining).catch((error: unknown) => {
      if (error instanceof ArchiveSizeLimitError) throw error;
      throw new Error(`无法读取「${fileName}」，请检查文件后重试。`, { cause: error });
    });
    remaining -= blob.size;
    const entry = `assets/${assets.length + 1}-${fileName}`;
    entries[entry] = new Uint8Array(await blob.arrayBuffer());
    assets.push({ url, entry, fileName, type: resolveArchiveAssetMime(fileName, blob.type) });
  }
  entries['workflow.json'] = strToU8(JSON.stringify(workflow));
  entries['assets.json'] = strToU8(JSON.stringify(assets));
  if (entries['workflow.json'].length + entries['assets.json'].length > remaining) {
    throw new Error('工作流包超过 500 MB。');
  }
  downloadArchive(entries, `${name}.zip`);
}

export async function readWorkflowArchive(file: File) {
  if (file.size > archiveLimit + 1024 * 1024) throw new Error('工作流包超过 500 MB。');
  let unpacked = 0;
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter(entry) {
      unpacked += entry.originalSize;
      if (unpacked > archiveLimit) throw new Error('工作流包解压后超过 500 MB。');
      return entry.name === 'workflow.json' || entry.name === 'assets.json' || entry.name.startsWith('assets/');
    },
  });
  if (!entries['workflow.json'] || !entries['assets.json']) throw new Error('工作流包缺少清单。');
  const workflow = parseWorkflowImport(strFromU8(entries['workflow.json']));
  const manifest: unknown = JSON.parse(strFromU8(entries['assets.json']));
  const references = new Set(getWorkflowAssetReferences(workflow));
  if (!Array.isArray(manifest) || manifest.length !== references.size) throw new Error('工作流素材清单不完整。');
  const assets = manifest.map((asset) => {
    const resolvedType = typeof asset?.fileName === 'string' ? resolveArchiveAssetMime(asset.fileName, asset.type) : '';
    if (
      !asset ||
      typeof asset.url !== 'string' ||
      !references.delete(asset.url) ||
      typeof asset.entry !== 'string' ||
      !/^assets\/[^/]+$/.test(asset.entry) ||
      typeof asset.fileName !== 'string' ||
      safeArchiveName(asset.fileName) !== asset.fileName ||
      !mediaExtensions.test(asset.fileName) ||
      !resolvedType ||
      !/^(image|video|audio)\//.test(resolvedType) ||
      !Object.hasOwn(entries, asset.entry)
    )
      throw new Error('工作流包包含无效或重复的素材。');
    return {
      url: String(asset.url),
      file: new File([new Uint8Array(entries[asset.entry])], asset.fileName, { type: resolvedType }),
    };
  });

  const replacements = new Map<string, string>();
  const rollback = () =>
    Promise.allSettled(
      [...replacements.values()].map((url) =>
        workflowApiFetch(`/files/${encodeURIComponent(getUploadedFilenameFromUrl(url))}`, { method: 'DELETE' }),
      ),
    );
  try {
    for (const asset of assets) {
      const result = await uploadFile(asset.file);
      if (!result.success || !result.url) throw new Error(`${asset.file.name}：${result.error || '恢复素材失败'}`);
      replacements.set(asset.url, result.url);
    }
    return { workflow: mapStrings(workflow, (value) => replacements.get(value) ?? value), rollback };
  } catch (error) {
    await rollback();
    throw error;
  }
}
