import fs from 'node:fs';
import path from 'node:path';
import { ensureGeneratedThumbnailFromFile } from '../../platform/media/image-thumbnails.ts';
import { getMimeType } from '../../platform/media/media-resolver.ts';
import {
  type GenerationRecords,
  generationValueKey,
  writeOutputGeneration,
} from '../../platform/media/output-generation.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import { getScopedStoragePaths, PROJECT_ROOT, STORAGE_PATHS, safeResolveWithin } from '../../platform/storage/index.ts';
import { resolveWorkflowRuntimeUrl } from '../../platform/storage/workflow-runtime-assets.ts';

const TYPE_DIRS = {
  image: 'images',
  video: 'videos',
  audio: 'audio',
  text: 'text',
  data: 'data',
};

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
};

type ContentType = keyof typeof TYPE_DIRS;
type MimeType = keyof typeof MIME_EXT;

interface SaveOptions {
  generationRecords?: GenerationRecords;
  exposeHostPaths?: boolean;
  outputPath?: string;
  prefix?: string;
  scope?: RequestScope;
}

interface SavedFile {
  type: ContentType;
  path: string;
  url?: string;
}

interface PublicSavedFile {
  type: ContentType;
  name: string;
  url: string;
  thumbnailUrl: string;
  mimeType: string;
  width?: number;
  height?: number;
}

interface SaveResult {
  content: unknown;
  savedFiles: PublicSavedFile[];
  savedPaths?: string[];
}

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function safeSegment(value: unknown, fallback: string): string {
  return (
    String(value || fallback)
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\s+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || fallback
  );
}

function resolveBaseDir(customPath?: string, options: SaveOptions = {}): string {
  if (!customPath) return getScopedStoragePaths(options.scope).generatedDir;
  return path.isAbsolute(customPath) ? customPath : path.join(PROJECT_ROOT, customPath);
}

function targetPath(type: ContentType, options: SaveOptions = {}, ext = 'txt'): string {
  const typeDir = TYPE_DIRS[type] || TYPE_DIRS.data;
  const prefix = safeSegment(options.prefix, type);
  const filename = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const dir = path.join(resolveBaseDir(options.outputPath, options), typeDir);
  ensureDir(dir);
  return path.join(dir, filename);
}

function toApiOutputUrl(filePath: string, options: SaveOptions = {}): string | null {
  const normalizedDefaultDir = path.resolve(getScopedStoragePaths(options.scope).generatedDir);
  const normalizedFilePath = path.resolve(filePath);
  const relativePath = path.relative(normalizedDefaultDir, normalizedFilePath);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) return null;
  return `/api/outputs/${relativePath.split(path.sep).join('/')}`;
}

async function toPublicSavedFile(file: SavedFile, options: SaveOptions = {}): Promise<PublicSavedFile> {
  const url = file.url || toApiOutputUrl(file.path, options) || '';
  const mimeType = getMimeType(file.path);
  const publicFile = {
    type: file.type,
    name: path.basename(file.path),
    url,
    thumbnailUrl: '',
    mimeType,
    width: undefined,
    height: undefined,
  };

  if (file.type === 'image' && url) {
    const relativePath = path
      .relative(getScopedStoragePaths(options.scope).generatedDir, file.path)
      .split(path.sep)
      .join('/');
    publicFile.thumbnailUrl = await ensureGeneratedThumbnailFromFile({
      relativePath,
      absolutePath: file.path,
      mimeType,
      scope: options.scope,
    }).catch(() => '');
  }

  return publicFile;
}

function buildSaveResult(
  content: unknown,
  savedFiles: PublicSavedFile[],
  savedPaths: string[],
  { exposeHostPaths = true }: Pick<SaveOptions, 'exposeHostPaths'> = {},
): SaveResult {
  const result: SaveResult = {
    content,
    savedFiles,
  };

  if (exposeHostPaths) {
    result.savedPaths = savedPaths;
  }

  return result;
}

function detectUrlType(value: string): ContentType {
  if (/^data:image\//i.test(value) || /\.(jpg|jpeg|png|gif|webp|svg)(\?.*)?$/i.test(value)) return 'image';
  if (/^data:video\//i.test(value) || /\.(mp4|webm|ogg|mov|mkv|m4v)(\?.*)?$/i.test(value)) return 'video';
  if (/^data:audio\//i.test(value) || /\.(mp3|wav|ogg|m4a|aac)(\?.*)?$/i.test(value)) return 'audio';
  return 'text';
}

function resolveLocalApiPath(value: string, options: SaveOptions = {}): string | null {
  if (value.startsWith('/api/outputs/'))
    return safeResolveWithin(getScopedStoragePaths(options.scope).generatedDir, value.replace('/api/outputs/', ''));
  if (value.startsWith('/api/files/'))
    return safeResolveWithin(getScopedStoragePaths(options.scope).uploadsDir, value.replace('/api/files/', ''));
  if (value.startsWith('/api/assistant/files/'))
    return safeResolveWithin(
      getScopedStoragePaths(options.scope).generatedDir,
      value.replace('/api/assistant/files/', ''),
    );
  if (value.startsWith('/api/runtime/workflows/')) return resolveWorkflowRuntimeUrl(value, options.scope);
  return null;
}

async function saveString(value: string, options: SaveOptions): Promise<SavedFile> {
  if (value.startsWith('data:')) {
    const match = value.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      const type = detectUrlType(value);
      const ext =
        MIME_EXT[match[1] as MimeType] ||
        (type === 'image' ? 'png' : type === 'video' ? 'mp4' : type === 'audio' ? 'mp3' : 'bin');
      const filePath = targetPath(type, options, ext);
      await fs.promises.writeFile(filePath, Buffer.from(match[2], 'base64'));
      return { type, path: filePath };
    }
  }

  const localApiPath = resolveLocalApiPath(value, options);
  if (localApiPath && fs.existsSync(localApiPath)) {
    const type = detectUrlType(value);
    if (value.startsWith('/api/outputs/')) {
      return { type, path: localApiPath, url: value };
    }
    const ext = path.extname(localApiPath).replace('.', '') || 'bin';
    const filePath = targetPath(type, options, ext);
    fs.copyFileSync(localApiPath, filePath);
    return { type, path: filePath };
  }

  const filePath = targetPath('text', options, 'txt');
  fs.writeFileSync(filePath, value, 'utf-8');
  return { type: 'text', path: filePath };
}

export async function saveContentByType(content: unknown, options: SaveOptions = {}): Promise<SavedFile[]> {
  if (content === undefined || content === null) return [];

  if (Array.isArray(content)) {
    const results = [];
    for (const item of content) results.push(...(await saveContentByType(item, options)));
    return results;
  }

  if (typeof content === 'string') {
    const file = await saveString(content, options);
    const generation = options.generationRecords?.get(generationValueKey(content));
    if (generation) {
      const relativePath = path
        .relative(getScopedStoragePaths(options.scope).generatedDir, file.path)
        .split(path.sep)
        .join('/');
      await writeOutputGeneration(relativePath, generation, options.scope);
    }
    return [file];
  }

  const filePath = targetPath('data', options, 'json');
  fs.writeFileSync(filePath, JSON.stringify(content, null, 2), 'utf-8');
  return [{ type: 'data', path: filePath }];
}

export async function materializeContentForOutput(content: unknown, options: SaveOptions = {}): Promise<SaveResult> {
  const savedFiles = await saveContentByType(content, options);
  const savedPaths = savedFiles.map((file) => file.path);
  const publicSavedFiles = await Promise.all(savedFiles.map((file) => toPublicSavedFile(file, options)));
  const urls = savedPaths.map((filePath) => toApiOutputUrl(filePath, options)).filter(Boolean);
  const exposeHostPaths = options.exposeHostPaths ?? true;

  if (typeof content === 'string') {
    if (savedFiles.length === 1 && savedFiles[0]?.type !== 'text' && urls[0]) {
      return buildSaveResult(urls[0], publicSavedFiles, savedPaths, { exposeHostPaths });
    }
    return buildSaveResult(content, publicSavedFiles, savedPaths, { exposeHostPaths });
  }

  if (Array.isArray(content)) {
    const mappedContent = content.map((item, index) => {
      if (typeof item !== 'string') return item;
      const savedFile = savedFiles[index];
      const url = urls[index];
      if (savedFile && savedFile.type !== 'text' && url) {
        return url;
      }
      return item;
    });
    return buildSaveResult(mappedContent, publicSavedFiles, savedPaths, { exposeHostPaths });
  }

  return buildSaveResult(content, publicSavedFiles, savedPaths, { exposeHostPaths });
}

export const DEFAULT_OUTPUTS_DIR = STORAGE_PATHS.generatedDir;
