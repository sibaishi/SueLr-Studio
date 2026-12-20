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
import {
  validateFetchUrlBody,
  validateOptimizePromptBody,
  validateParseDocumentBody,
  validatePromptVariationsBody,
  validateTranscribeAudioBody,
  validateWebSearchBody,
} from './text-tools.schema.ts';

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
router.post(
  '/fetch-url',
  validateBody(validateFetchUrlBody),
  toHandler(capabilitiesController.fetchUrl.bind(capabilitiesController)),
);
router.post(
  '/web-search',
  validateBody(validateWebSearchBody),
  toHandler(capabilitiesController.webSearch.bind(capabilitiesController)),
);
router.post(
  '/optimize-prompt',
  validateBody(validateOptimizePromptBody),
  toHandler(capabilitiesController.optimizePrompt.bind(capabilitiesController)),
);
router.post(
  '/parse-document',
  validateBody(validateParseDocumentBody),
  toHandler(capabilitiesController.parseDocument.bind(capabilitiesController)),
);
router.post(
  '/transcribe-audio',
  validateBody(validateTranscribeAudioBody),
  toHandler(capabilitiesController.transcribeAudio.bind(capabilitiesController)),
);
router.post(
  '/prompt-variations',
  validateBody(validatePromptVariationsBody),
  toHandler(capabilitiesController.promptVariations.bind(capabilitiesController)),
);

export default router;
