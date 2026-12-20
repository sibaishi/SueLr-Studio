import { type RequestHandler, Router } from 'express';
import { validateBody } from '../../app/middleware/validate-request.ts';
import { validateImageBody } from '../capabilities/capabilities.schema.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';
import { validateExtractControlBody, validateSplitGridBody, validateStitchBody } from './image-ops.ts';
import { imagesController } from './images.controller.ts';
import { seedreamImageRoute } from './seedream.ts';

const router = Router();

const toHandler =
  (fn: (req: RequestLike, res: ResponseLike, next: NextFunctionLike) => void | Promise<void>): RequestHandler =>
  (req, res, next) =>
    fn(req as unknown as RequestLike, res as unknown as ResponseLike, next);

router.post('/generate', validateBody(validateImageBody), toHandler(imagesController.generate.bind(imagesController)));
router.post('/seedream-5.5', ...seedreamImageRoute);
router.post(
  '/split-grid',
  validateBody(validateSplitGridBody),
  toHandler(imagesController.splitGrid.bind(imagesController)),
);
router.post('/stitch', validateBody(validateStitchBody), toHandler(imagesController.stitch.bind(imagesController)));
router.post(
  '/extract-control',
  validateBody(validateExtractControlBody),
  toHandler(imagesController.extractControl.bind(imagesController)),
);

export default router;
