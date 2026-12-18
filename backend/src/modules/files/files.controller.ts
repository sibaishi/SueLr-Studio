import { NotFoundError, ValidationError } from '../../app/errors/index.ts';
import { successEnvelope } from '../../app/http/envelope.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';
import { filesService } from './files.service.ts';
import type { UploadedFileLike } from './types.ts';

function ensureUploadedFile(file: RequestLike['file']): UploadedFileLike {
  if (!file?.filename || !file.path || !file.originalname) {
    throw new ValidationError('UPLOAD_FILE_REQUIRED', '未选择文件');
  }
  return {
    filename: file.filename,
    mimetype: file.mimetype || 'application/octet-stream',
    originalname: file.originalname,
    path: file.path,
    size: file.size ?? 0,
  };
}

export class FilesController {
  async listGenerated(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(await filesService.listGeneratedOutputs({ scope: req.scope })));
    } catch (error) {
      next(error);
    }
  }

  clearGenerated(req: RequestLike, res: ResponseLike) {
    res.json(successEnvelope(filesService.clearGeneratedOutputs({ scope: req.scope })));
  }

  async upload(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(
        successEnvelope(await filesService.buildUploadResponse(ensureUploadedFile(req.file), { scope: req.scope })),
      );
    } catch (error) {
      next(error);
    }
  }

  metadata(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const result = filesService.getUploadMetadata(req.params?.filename ?? '', { scope: req.scope });
      if (!result) throw new NotFoundError('FILE_NOT_FOUND', '文件不存在');
      res.json(successEnvelope(result));
    } catch (error) {
      next(error);
    }
  }

  remove(req: RequestLike, res: ResponseLike) {
    filesService.deleteUpload(req.params?.filename ?? '', { scope: req.scope });
    res.json(successEnvelope(null));
  }
}

export const filesController = new FilesController();
