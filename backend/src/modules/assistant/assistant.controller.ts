import fs from 'node:fs';
import { successEnvelope } from '../../app/http/envelope.ts';
import { settingsService } from '../settings/settings.service.ts';
import type { NextFunctionLike, PlainObject, RequestLike, ResponseLike } from '../types.ts';
import { assistantService } from './assistant.service.ts';

function asPlainObject(value: unknown): PlainObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as PlainObject) : {};
}

export class AssistantController {
  getStatus(req: RequestLike, res: ResponseLike) {
    res.json(successEnvelope(assistantService.getStatus({ scope: req.scope })));
  }

  getConversations(req: RequestLike, res: ResponseLike) {
    res.json(successEnvelope(assistantService.getConversations({ scope: req.scope })));
  }

  async saveConversations(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      await assistantService.saveConversations(Array.isArray(req.body) ? req.body : [], { scope: req.scope });
      res.json(successEnvelope(null));
    } catch (error) {
      next(error);
    }
  }

  async deleteConversation(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      await assistantService.deleteConversation(req.params?.id ?? '', { scope: req.scope });
      res.json(successEnvelope(null));
    } catch (error) {
      next(error);
    }
  }

  getImages(req: RequestLike, res: ResponseLike) {
    res.json(successEnvelope(assistantService.getImages({ scope: req.scope })));
  }

  async saveImage(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const data = await assistantService.saveImage(asPlainObject(req.body), { scope: req.scope });
      res.json(successEnvelope(data));
    } catch (error) {
      next(error);
    }
  }

  async clearImages(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      await assistantService.clearImages({ scope: req.scope });
      res.json(successEnvelope(null));
    } catch (error) {
      next(error);
    }
  }

  async deleteImage(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      await assistantService.deleteImage(req.params?.id ?? '', { scope: req.scope });
      res.json(successEnvelope(null));
    } catch (error) {
      next(error);
    }
  }

  getVideos(req: RequestLike, res: ResponseLike) {
    res.json(successEnvelope(assistantService.getVideos({ scope: req.scope })));
  }

  async saveVideo(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const data = await assistantService.saveVideo(asPlainObject(req.body), { scope: req.scope });
      res.json(successEnvelope(data));
    } catch (error) {
      next(error);
    }
  }

  async clearVideos(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      await assistantService.clearVideos({ scope: req.scope });
      res.json(successEnvelope(null));
    } catch (error) {
      next(error);
    }
  }

  async deleteVideo(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      await assistantService.deleteVideo(req.params?.id ?? '', { scope: req.scope });
      res.json(successEnvelope(null));
    } catch (error) {
      next(error);
    }
  }

  getSettings(req: RequestLike, res: ResponseLike) {
    res.json(successEnvelope(settingsService.getStudioSettings(req.scope)));
  }

  updateSettings(req: RequestLike, res: ResponseLike) {
    settingsService.updateStudioSettings(asPlainObject(req.body), req.scope);
    res.json(successEnvelope(null));
  }

  streamFile(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const file = assistantService.openGeneratedFile(req.params?.filePath ?? '', { scope: req.scope });
      const isActiveMarkup = /svg|html|xml/i.test(file.contentType);
      const expressRes = res as unknown as {
        setHeader: (name: string, value: string) => void;
        sendFile?: (filePath: string, cb: (error?: unknown) => void) => void;
      };
      if (typeof expressRes.sendFile === 'function') {
        expressRes.setHeader('Content-Type', file.contentType);
        expressRes.setHeader('X-Content-Type-Options', 'nosniff');
        if (isActiveMarkup) {
          expressRes.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
          expressRes.setHeader('Content-Disposition', 'attachment');
        }
        expressRes.sendFile(file.filePath, (sendError) => {
          if (sendError && !res.writableEnded) {
            next(sendError);
          }
        });
        return;
      }
      res.writeHead(200, {
        'Content-Type': file.contentType,
        'X-Content-Type-Options': 'nosniff',
        ...(isActiveMarkup
          ? {
              'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
              'Content-Disposition': 'attachment',
            }
          : {}),
      });
      const stream = fs.createReadStream(file.filePath);
      stream.on('error', (streamError) => {
        if (!res.writableEnded) {
          res.end();
        }
        next(streamError);
      });
      res.on('close', () => {
        if (!stream.destroyed) {
          stream.destroy();
        }
      });
      stream.pipe(res as unknown as NodeJS.WritableStream);
    } catch (error) {
      next(error);
    }
  }
}

export const assistantController = new AssistantController();
