import { type NextFunction, type Request, type RequestHandler, type Response, Router } from 'express';
import type { z } from 'zod';
import { ValidationError } from '../../app/errors/index.ts';
import { successEnvelope } from '../../app/http/envelope.ts';
import { validateBody, validateParam, validateQuery } from '../../app/middleware/validate-request.ts';
import { zodValidator } from '../../app/middleware/zod-validator.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';
import {
  assetBatchSchema,
  assetIdSchema,
  assetMetadataSchema,
  assetQuerySchema,
  assetResolveSchema,
  listAssets,
  mutateAssetBatch,
  removeAsset,
  resolveAssets,
  updateAsset,
} from './asset-library.ts';
import { filesController } from './files.controller.ts';
import { validateFilename, validateUploadFile, validateUploadMetadataQuery } from './files.schema.ts';
import { filesService } from './files.service.ts';

type ScopedRequest = Request & { scope?: RequestScope };
type AssetQuery = z.infer<typeof assetQuerySchema>;
type AssetBatch = z.infer<typeof assetBatchSchema>;
type AssetResolve = z.infer<typeof assetResolveSchema>;
type AssetMetadataPatch = z.infer<typeof assetMetadataSchema>;

const router = Router();
const upload = filesService.createUploader();
const validateAssetId = validateParam('id', zodValidator(assetIdSchema));

const toHandler =
  (fn: (req: RequestLike, res: ResponseLike, next: NextFunctionLike) => void | Promise<void>): RequestHandler =>
  (req, res, next) =>
    fn(req as unknown as RequestLike, res as unknown as ResponseLike, next);

router.get(
  '/assets',
  validateQuery(zodValidator(assetQuerySchema)),
  async (req: ScopedRequest, res: Response, next: NextFunction) => {
    try {
      res.json(successEnvelope(await listAssets(req.query as unknown as AssetQuery, { scope: req.scope })));
    } catch (error) {
      next(error);
    }
  },
);
router.post(
  '/assets/batch',
  validateBody(zodValidator(assetBatchSchema)),
  async (req: ScopedRequest, res: Response, next: NextFunction) => {
    try {
      res.json(successEnvelope(await mutateAssetBatch(req.body as AssetBatch, { scope: req.scope })));
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  '/assets/resolve',
  validateBody(zodValidator(assetResolveSchema)),
  (req: ScopedRequest, res: Response, next: NextFunction) => {
    try {
      res.json(successEnvelope(resolveAssets((req.body as AssetResolve).ids, { scope: req.scope })));
    } catch (error) {
      next(error);
    }
  },
);

router.patch(
  '/assets/:id',
  validateAssetId,
  validateBody(zodValidator(assetMetadataSchema)),
  async (req: ScopedRequest, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] || '' : req.params.id || '';
      res.json(successEnvelope(await updateAsset(id, req.body as AssetMetadataPatch, { scope: req.scope })));
    } catch (error) {
      next(error);
    }
  },
);

router.delete('/assets/:id', validateAssetId, async (req: ScopedRequest, res: Response, next: NextFunction) => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] || '' : req.params.id || '';
    res.json(successEnvelope(await removeAsset(id, { scope: req.scope })));
  } catch (error) {
    next(error);
  }
});

router.get('/files/generated', toHandler(filesController.listGenerated.bind(filesController)));
router.delete('/files/generated', toHandler(filesController.clearGenerated.bind(filesController)));

router.post(
  '/files/upload',
  (req: Request, res: Response, next: NextFunction) => {
    upload.single('file')(req, res, (error: unknown) => {
      if (error) {
        next(new ValidationError('UPLOAD_FAILED', error instanceof Error ? error.message : '文件上传失败'));
        return;
      }
      try {
        validateUploadFile(req.file);
        next();
      } catch (validationError) {
        filesService.cleanupUploadedFile(req.file);
        next(validationError);
      }
    });
  },
  toHandler(filesController.upload.bind(filesController)),
);

router.get(
  '/files/:filename/metadata',
  validateParam('filename', validateUploadMetadataQuery),
  toHandler(filesController.metadata.bind(filesController)),
);
router.delete(
  '/files/:filename',
  validateParam('filename', validateFilename),
  toHandler(filesController.remove.bind(filesController)),
);

export default router;
