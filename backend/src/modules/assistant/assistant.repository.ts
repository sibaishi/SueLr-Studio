import fs from 'node:fs';
import path from 'node:path';
import { deleteGeneratedThumbnail, ensureGeneratedThumbnailFromBuffer } from '../../platform/media/image-thumbnails.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import {
  ensureJsonFile,
  ensureStorageDirectories,
  getScopedStoragePaths,
  readJsonFile,
  STORAGE_PATHS,
  safeResolveWithin,
  updateJsonFileLocked,
  writeJsonFile,
} from '../../platform/storage/index.ts';
import type { PlainObject } from '../types.ts';

type AssistantStoreType = 'conversations' | 'gallery' | 'videos';
type WriteOptions = { scope?: RequestScope };

const DATA_FILE_MAP = {
  conversations: STORAGE_PATHS.conversationsFile,
  gallery: STORAGE_PATHS.galleryFile,
  videos: STORAGE_PATHS.videosFile,
};

export class AssistantRepository {
  constructor() {
    ensureStorageDirectories();
    ensureJsonFile(STORAGE_PATHS.conversationsFile, []);
    ensureJsonFile(STORAGE_PATHS.galleryFile, []);
    ensureJsonFile(STORAGE_PATHS.videosFile, []);
  }

  load(type: AssistantStoreType): PlainObject[] {
    return readJsonFile<PlainObject[]>(DATA_FILE_MAP[type], []);
  }

  save(type: AssistantStoreType, data: unknown) {
    writeJsonFile(DATA_FILE_MAP[type], data);
  }

  update(
    type: AssistantStoreType,
    updater: (current: PlainObject[]) => PlainObject[] | Promise<PlainObject[]>,
  ): Promise<PlainObject[]> {
    return updateJsonFileLocked<PlainObject[]>(DATA_FILE_MAP[type], [], updater);
  }

  writeAssistantFile(
    directoryName: string,
    filename: string,
    content: string | NodeJS.ArrayBufferView,
    _options: WriteOptions = {},
  ) {
    const dir = path.join(getScopedStoragePaths(_options.scope).generatedDir, directoryName);
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, filename);
    fs.writeFileSync(filePath, content);
    return filePath;
  }

  writeAssistantImage(filename: string, content: Buffer, options: WriteOptions = {}) {
    const filePath = this.writeAssistantFile('assistant-images', filename, content, options);
    void ensureGeneratedThumbnailFromBuffer({
      relativePath: `assistant-images/${filename}`,
      buffer: content,
      mimeType: `image/${path.extname(filename).toLowerCase().replace('.', '') || 'png'}`,
      scope: options.scope,
    }).catch(() => {});
    return filePath;
  }

  writeAssistantVideo(filename: string, content: string | NodeJS.ArrayBufferView, options: WriteOptions = {}) {
    return this.writeAssistantFile('assistant-videos', filename, content, options);
  }

  deleteGeneratedFile(relativePath: string, options: WriteOptions = {}) {
    const filePath = safeResolveWithin(getScopedStoragePaths(options.scope).generatedDir, relativePath);
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    deleteGeneratedThumbnail(relativePath, { scope: options.scope });
  }

  resolveGeneratedFile(relativePath: string, options: WriteOptions = {}) {
    return safeResolveWithin(getScopedStoragePaths(options.scope).generatedDir, relativePath);
  }
}

export const assistantRepository = new AssistantRepository();
