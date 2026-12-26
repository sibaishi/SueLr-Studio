import { Router } from 'express';
import { validateBody } from '../../app/middleware/validate-request.ts';
import { settingsController } from './settings.controller.ts';
import {
  validateDiscoverModelsBody,
  validateSettingsUpdateBody,
  validateStorageSettingsBody,
  validateStudioSettingsBody,
  validateTestApiBody,
} from './settings.schema.ts';

const router = Router();

router.get('/', settingsController.getSettings.bind(settingsController));
router.put('/', validateBody(validateSettingsUpdateBody), settingsController.updateSettings.bind(settingsController));
router.post('/reset', settingsController.resetSettings.bind(settingsController));
router.post('/test-api', validateBody(validateTestApiBody), settingsController.testApi.bind(settingsController));
router.get('/models', settingsController.getModels.bind(settingsController));
router.post(
  '/discover-models',
  validateBody(validateDiscoverModelsBody),
  settingsController.discoverModels.bind(settingsController),
);
if (process.env.APP_NATIVE_SESSION_KEYS === '1') {
  router.post('/session-keys', settingsController.restoreNativeCredentials.bind(settingsController));
}
router.get('/studio', settingsController.getStudioSettings.bind(settingsController));
router.put(
  '/studio',
  validateBody(validateStudioSettingsBody),
  settingsController.updateStudioSettings.bind(settingsController),
);
router.get('/storage', settingsController.getStorageSettings.bind(settingsController));
router.put(
  '/storage',
  validateBody(validateStorageSettingsBody),
  settingsController.updateStorageSettings.bind(settingsController),
);
router.post('/storage/reset', settingsController.resetStorageSettings.bind(settingsController));
router.post('/select-directory', settingsController.selectDirectory.bind(settingsController));
router.post('/restart-backend', settingsController.restartBackend.bind(settingsController));

export default router;
