import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import type { PlainObject } from '../types.ts';

export type ScopeOptions = {
  scope?: RequestScope;
};

export type ListGeneratedOutputsOptions = ScopeOptions & {
  modifiedAfterMs?: number;
};

export type UploadedFileLike = {
  filename: string;
  mimetype: string;
  originalname: string;
  path: string;
  size: number;
};

export type UploadRecord = PlainObject & {
  filename?: string;
  filePath?: string;
  fileName?: string;
  fileSize?: number;
  kind?: string;
  mimeType?: string;
  processingError?: string;
  processingStatus?: string;
  thumbnailUrl?: string;
  url?: string;
  width?: number;
  height?: number;
  scope?: RequestScope;
};

export type UploadMetadataStore = {
  items: Record<string, UploadRecord>;
};
