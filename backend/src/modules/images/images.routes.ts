import { type RequestHandler, Router } from 'express';
import { validateBody } from '../../app/middleware/validate-request.ts';
import { validateImageBody } from '../capabilities/capabilities.schema.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';
import { imagesController } from './images.controller.ts';
import { seedreamImageRoute } from './seedream.ts';

const router = Router();

const toHandler =
  (fn: (req: RequestLike, res: ResponseLike, next: NextFunctionLike) => void | Promise<void>): RequestHandler =>
  (req, res, next) =>
    fn(req as unknown as RequestLike, res as unknown as ResponseLike, next);

router.post('/generate', validateBody(validateImageBody), toHandler(imagesController.generate.bind(imagesController)));
router.post('/seedream-5.5', ...seedreamImageRoute);

export default router;
