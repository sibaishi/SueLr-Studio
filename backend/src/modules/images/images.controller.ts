import { successEnvelope } from '../../app/http/envelope.ts';
import { createRequestAbortSignal } from '../../app/http/request-abort.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';
import type { ExtractControlInput, SplitGridInput, StitchInput } from './image-ops.ts';
import { imagesService } from './images.service.ts';

export class ImagesController {
  async generate(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const result = await imagesService.generate(req.body, {
        signal: createRequestAbortSignal(req, res),
        scope: req.scope,
      });
      res.json(successEnvelope(result));
    } catch (error) {
      next(error);
    }
  }

  async splitGrid(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const result = await imagesService.splitGrid(req.body as SplitGridInput, {
        scope: req.scope,
      });
      res.json(successEnvelope(result));
    } catch (error) {
      next(error);
    }
  }

  async stitch(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const result = await imagesService.stitch(req.body as StitchInput, {
        scope: req.scope,
      });
      res.json(successEnvelope(result));
    } catch (error) {
      next(error);
    }
  }

  async extractControl(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const result = await imagesService.extractControl(req.body as ExtractControlInput, {
        scope: req.scope,
      });
      res.json(successEnvelope(result));
    } catch (error) {
      next(error);
    }
  }
}

export const imagesController = new ImagesController();
