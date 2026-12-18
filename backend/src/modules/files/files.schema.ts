import { z } from 'zod';
import { ValidationError } from '../../app/errors/index.ts';
import { zodValidator } from '../../app/middleware/zod-validator.ts';
import type { UploadedFileLike } from './types.ts';

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
]);

const ALLOWED_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
  '.mp3',
  '.m4a',
  '.ogg',
  '.wav',
]);

const MISSING_UPLOAD_BASENAME_MESSAGE = '文件无文件名，请重命名后重新上传';

export const filenameSchema = z
  .preprocess((value) => String(value ?? '').trim(), z.string())
  .refine((value) => value.length > 0, 'filename 不能为空')
  .refine((value) => value.length <= 200, 'filename 长度超限')
  .refine(
    (value) => value !== '.' && value !== '..' && !/[\\/]/.test(value) && !value.startsWith('.'),
    'filename 不是允许的文件名',
  )
  .refine((value) => /^[a-zA-Z0-9._-]+$/.test(value), 'filename 包含非法字符');

export function validateUploadFile(file: Partial<UploadedFileLike> | undefined | null) {
  if (!file) throw new ValidationError('UPLOAD_FILE_REQUIRED', '未选择文件');
  const originalName = String(file.originalname || '').trim();
  if (!originalName?.replace(/\.[^.]+$/, '')) {
    throw new ValidationError('UPLOAD_FAILED', MISSING_UPLOAD_BASENAME_MESSAGE);
  }
  const extension = originalName.toLowerCase().match(/\.[^.]+$/)?.[0] || '.bin';
  if (!ALLOWED_MIME_TYPES.has(String(file.mimetype || '')) || !ALLOWED_EXTENSIONS.has(extension)) {
    throw new ValidationError('UPLOAD_FAILED', '不支持的文件类型');
  }
  return file;
}

export const validateFilename = zodValidator(filenameSchema);

export function validateUploadMetadataQuery(value: unknown) {
  return validateFilename(value);
}
