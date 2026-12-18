import type { Request } from 'express';
import multer from 'multer';
import { createLogger } from '../../platform/logging/logger.ts';
import { deleteUploadThumbnail } from '../../platform/media/image-thumbnails.ts';
import { ensureResourceOwnership } from '../../platform/runtime/index.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import { isResourceVisibleForScope } from '../../platform/storage/index.ts';
import { filesRepository } from './files.repository.ts';
import type { ListGeneratedOutputsOptions, ScopeOptions, UploadedFileLike } from './types.ts';
import { enqueueUploadImageProcessing, resumePendingUploadImageProcessing } from './upload-image-processor.ts';
import { uploadMetadataRepository } from './upload-metadata.repository.ts';

const logger = createLogger({ module: 'files-service' });
type ScopedUploadRequest = Request & { scope?: RequestScope };

export class FilesService {
  repository;
  hasResumedPendingUploads: boolean;
  readonly generatedOutputsSessionStartedAt: number;

  constructor(repository = filesRepository) {
    this.repository = repository;
    this.hasResumedPendingUploads = false;
    this.generatedOutputsSessionStartedAt = Date.now();
  }

  createUploader() {
    const repository = this.repository;
    const storage = multer.diskStorage({
      destination: (
        req: ScopedUploadRequest,
        _file: Express.Multer.File,
        cb: (error: Error | null, destination: string) => void,
      ) => {
        cb(null, repository.getUploadsDir({ scope: req.scope }));
      },
      filename: (_req: Request, file: Express.Multer.File, cb: (error: Error | null, filename: string) => void) => {
        cb(null, repository.createUploadName(file.originalname));
      },
    });

    return multer({
      storage,
      limits: { fileSize: 100 * 1024 * 1024 },
    });
  }

  async buildUploadResponse(file: UploadedFileLike, options: ScopeOptions = {}) {
    const isImage = String(file.mimetype || '').startsWith('image/');
    const now = Date.now();
    const record = ensureResourceOwnership(
      {
        filename: file.filename,
        filePath: file.path,
        scope: options.scope,
        url: `/api/files/${file.filename}`,
        fileName: this.repository.decodeOriginalName(file.originalname),
        fileSize: file.size,
        mimeType: file.mimetype,
        kind: isImage ? 'image' : 'file',
        thumbnailUrl: '',
        width: undefined,
        height: undefined,
        processingStatus: isImage ? 'processing' : 'completed',
        processingError: '',
        createdAt: now,
        updatedAt: now,
      },
      options.scope,
    );

    uploadMetadataRepository.set(file.filename, record);
    if (isImage) {
      enqueueUploadImageProcessing({
        filename: file.filename,
        filePath: file.path,
        mimeType: file.mimetype,
        scope: options.scope,
      });
    }

    logger.info('file uploaded', { filename: file.filename, size: file.size, mimeType: file.mimetype });
    return {
      url: record.url,
      thumbnailUrl: '',
      fileName: record.fileName,
      fileSize: record.fileSize,
      mimeType: record.mimeType,
      width: undefined,
      height: undefined,
      processing: isImage,
      processingStatus: record.processingStatus,
    };
  }

  getUploadMetadata(filename: unknown, _options: ScopeOptions = {}) {
    this.resumePendingUploadProcessingIfNeeded();
    const normalizedFilename = String(filename || '');
    const record = uploadMetadataRepository.get(normalizedFilename);
    if (!record) return null;

    const visible = isResourceVisibleForScope(record, _options.scope);
    const fileExists =
      visible &&
      (record.filePath
        ? this.repository.uploadedFileExists(record.filePath)
        : this.repository.uploadExists(normalizedFilename, _options));
    if (!fileExists) {
      uploadMetadataRepository.delete(normalizedFilename);
      return null;
    }

    return {
      url: record.url || `/api/files/${normalizedFilename}`,
      thumbnailUrl: record.thumbnailUrl || '',
      fileName: record.fileName || normalizedFilename,
      fileSize: record.fileSize || 0,
      mimeType: record.mimeType || '',
      width: record.width,
      height: record.height,
      processing: record.kind === 'image' && record.processingStatus !== 'completed',
      processingStatus: record.processingStatus || 'completed',
      processingError: record.processingError || '',
    };
  }

  deleteUpload(filename: unknown, _options: ScopeOptions = {}) {
    const normalizedFilename = String(filename || '');
    this.repository.deleteUpload(normalizedFilename, _options);
    deleteUploadThumbnail(normalizedFilename, { scope: _options.scope });
    uploadMetadataRepository.delete(normalizedFilename);
    logger.info('file deleted', { filename: normalizedFilename });
  }

  async listGeneratedOutputs(_options: ListGeneratedOutputsOptions = {}) {
    return await this.repository.listGeneratedOutputs({
      ..._options,
      modifiedAfterMs: _options.modifiedAfterMs ?? this.generatedOutputsSessionStartedAt,
    });
  }

  clearGeneratedOutputs(_options: ScopeOptions = {}) {
    const result = this.repository.clearGeneratedOutputs(_options);
    logger.info('generated outputs cleared', result);
    return result;
  }

  cleanupUploadedFile(file: Partial<UploadedFileLike> | undefined | null) {
    if (!file?.path) return;
    try {
      this.repository.deleteUploadedFilePath(file.path);
      if (file.filename) deleteUploadThumbnail(file.filename);
      if (file.filename) uploadMetadataRepository.delete(file.filename);
      logger.info('invalid upload cleaned', { filename: file.filename });
    } catch (error: unknown) {
      logger.warn('invalid upload cleanup failed', {
        filename: file.filename,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  resumePendingUploadProcessingIfNeeded() {
    if (this.hasResumedPendingUploads) return;
    this.hasResumedPendingUploads = true;
    resumePendingUploadImageProcessing();
  }
}

export const filesService = new FilesService();
