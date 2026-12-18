import { type RequestHandler, Router } from 'express';
import { validateBody, validateParam } from '../../app/middleware/validate-request.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';
import { capabilitiesController } from './capabilities.controller.ts';
import {
  validateChatBody,
  validateImageBody,
  validateTaskId,
  validateVideoBody,
  validateVideoStatusBody,
} from './capabilities.schema.ts';

const router = Router();

const toHandler =
  (fn: (req: RequestLike, res: ResponseLike, next: NextFunctionLike) => void | Promise<void>): RequestHandler =>
  (req, res, next) =>
    fn(req as unknown as RequestLike, res as unknown as ResponseLike, next);

router.get('/runtime', toHandler(capabilitiesController.runtime.bind(capabilitiesController)));
router.post(
  '/chat',
  validateBody(validateChatBody),
  toHandler(capabilitiesController.chat.bind(capabilitiesController)),
);
router.post(
  '/image',
  validateBody(validateImageBody),
  toHandler(capabilitiesController.image.bind(capabilitiesController)),
);
router.post(
  '/video',
  validateBody(validateVideoBody),
  toHandler(capabilitiesController.submitVideo.bind(capabilitiesController)),
);
router.get(
  '/video/:taskId',
  validateParam('taskId', validateTaskId),
  toHandler(capabilitiesController.getVideoStatus.bind(capabilitiesController)),
);
router.post(
  '/video/:taskId/status',
  validateParam('taskId', validateTaskId),
  validateBody(validateVideoStatusBody),
  toHandler(capabilitiesController.getVideoStatus.bind(capabilitiesController)),
);

export default router;
