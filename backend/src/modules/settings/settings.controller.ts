import { successEnvelope } from '../../app/http/envelope.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import type { NextFunctionLike, PlainObject } from '../types.ts';
import { validateNativeCredentials } from './settings.schema.ts';
import { settingsService } from './settings.service.ts';

type SettingsRequest = {
  body?: unknown;
  scope?: RequestScope;
};

type SettingsResponse = {
  json(data: unknown): unknown;
};

function toPlainObject(value: unknown): PlainObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as PlainObject) : {};
}

export class SettingsController {
  getSettings(_req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(settingsService.getSettingsResponse(_req.scope)));
    } catch (error) {
      next(error);
    }
  }

  updateSettings(req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(settingsService.updateRuntimeConfig(req.body, req.scope)));
    } catch (error) {
      next(error);
    }
  }

  resetSettings(_req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json({
        ...successEnvelope(settingsService.resetSettings(_req.scope)),
        message: '已恢复默认设置。工作流本身未被修改。',
      });
    } catch (error) {
      next(error);
    }
  }

  restoreNativeCredentials(req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      const { credentials } = validateNativeCredentials(req.body);
      res.json(successEnvelope(settingsService.restoreNativeCredentials(credentials, req.scope)));
    } catch (error) {
      next(error);
    }
  }

  async testApi(req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      const { models } = await settingsService.discoverModels({ ...toPlainObject(req.body), scope: req.scope });
      res.json(
        successEnvelope({
          message: `连接成功，已加载 ${models.all.length} 个模型`,
          models: models.all,
          categorized: {
            chat: models.chat,
            image: models.image,
            video: models.video,
            audio: models.audio,
          },
        }),
      );
    } catch (error) {
      next(error);
    }
  }

  getModels(_req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(settingsService.getSettingsResponse(_req.scope).availableProjectModels));
    } catch (error) {
      next(error);
    }
  }

  async discoverModels(req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      const { models } = await settingsService.discoverModels({ ...toPlainObject(req.body), scope: req.scope });
      res.json(successEnvelope(models));
    } catch (error) {
      next(error);
    }
  }

  getStudioSettings(_req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(settingsService.getStudioSettings(_req.scope)));
    } catch (error) {
      next(error);
    }
  }

  getStorageSettings(_req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(settingsService.getStorageSettings()));
    } catch (error) {
      next(error);
    }
  }

  updateStorageSettings(req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(settingsService.updateStorageSettings(req.body)));
    } catch (error) {
      next(error);
    }
  }

  resetStorageSettings(_req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(settingsService.resetStorageSettings()));
    } catch (error) {
      next(error);
    }
  }

  async selectDirectory(_req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(await settingsService.selectDirectory()));
    } catch (error) {
      next(error);
    }
  }

  async restartBackend(_req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(await settingsService.requestBackendRestart()));
    } catch (error) {
      next(error);
    }
  }

  updateStudioSettings(req: SettingsRequest, res: SettingsResponse, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(settingsService.updateStudioSettings(req.body, req.scope)));
    } catch (error) {
      next(error);
    }
  }
}

export const settingsController = new SettingsController();
