import { type RequestHandler, Router } from 'express';
import { validateBody, validateParam } from '../../app/middleware/validate-request.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';
import { assistantController } from './assistant.controller.ts';
import {
  validateAssistantFilePath,
  validateAssistantRecordId,
  validateAssistantSettingsBody,
  validateConversationList,
  validateGalleryItem,
  validateVideoItem,
} from './assistant.schema.ts';

const router = Router();

const toHandler =
  (fn: (req: RequestLike, res: ResponseLike, next: NextFunctionLike) => void | Promise<void>): RequestHandler =>
  (req, res, next) =>
    fn(req as unknown as RequestLike, res as unknown as ResponseLike, next);

function joinWildcardParam(value: unknown) {
  return Array.isArray(value) ? value.join('/') : String(value || '');
}

router.get('/status', toHandler(assistantController.getStatus.bind(assistantController)));
router.get('/conversations', toHandler(assistantController.getConversations.bind(assistantController)));
router.post(
  '/conversations',
  validateBody(validateConversationList),
  toHandler(assistantController.saveConversations.bind(assistantController)),
);
router.delete(
  '/conversations/:id',
  validateParam('id', (value) => validateAssistantRecordId(value, 'conversation.id'), decodeURIComponent),
  toHandler(assistantController.deleteConversation.bind(assistantController)),
);
router.get('/images', toHandler(assistantController.getImages.bind(assistantController)));
router.post(
  '/images',
  validateBody(validateGalleryItem),
  toHandler(assistantController.saveImage.bind(assistantController)),
);
router.delete('/images', toHandler(assistantController.clearImages.bind(assistantController)));
router.delete(
  '/images/:id',
  validateParam('id', (value) => validateAssistantRecordId(value, 'image.id'), decodeURIComponent),
  toHandler(assistantController.deleteImage.bind(assistantController)),
);
router.get('/videos', toHandler(assistantController.getVideos.bind(assistantController)));
router.post(
  '/videos',
  validateBody(validateVideoItem),
  toHandler(assistantController.saveVideo.bind(assistantController)),
);
router.delete('/videos', toHandler(assistantController.clearVideos.bind(assistantController)));
router.delete(
  '/videos/:id',
  validateParam('id', (value) => validateAssistantRecordId(value, 'video.id'), decodeURIComponent),
  toHandler(assistantController.deleteVideo.bind(assistantController)),
);
router.get('/settings', toHandler(assistantController.getSettings.bind(assistantController)));
router.post(
  '/settings',
  validateBody(validateAssistantSettingsBody),
  toHandler(assistantController.updateSettings.bind(assistantController)),
);
router.get(
  '/files/*filePath',
  validateParam('filePath', validateAssistantFilePath, joinWildcardParam),
  toHandler(assistantController.streamFile.bind(assistantController)),
);

export default router;
