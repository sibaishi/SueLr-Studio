import { successEnvelope } from '../../app/http/envelope.ts';
import { createRequestAbortSignal } from '../../app/http/request-abort.ts';
import type { NextFunctionLike, PlainObject, RequestLike, ResponseLike } from '../types.ts';
import { capabilitiesService } from './capabilities.service.ts';

function asPlainObject(value: unknown): PlainObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as PlainObject) : {};
}

export class CapabilitiesController {
  runtime(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    void req;
    try {
      res.json(successEnvelope(capabilitiesService.getRuntimeCapabilities()));
    } catch (error) {
      next(error);
    }
  }

  async chat(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const options = { scope: req.scope, signal: createRequestAbortSignal(req, res) };
      const body = asPlainObject(req.body);
      if (req.query?.stream === 'true' || body.stream === true) {
        const upstream = await capabilitiesService.chatStream(req.body, options);
        const contentType = upstream.headers.get('content-type') || '';

        res.writeHead(200, {
          'Content-Type': contentType.includes('text/event-stream') ? contentType : 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });

        if (!upstream.body || contentType.includes('application/json')) {
          const payload = await upstream.json();
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }

        const reader = upstream.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (res.writableEnded || res.destroyed) {
              await reader.cancel().catch(() => {});
              break;
            }
            res.write(Buffer.from(value));
          }
        } finally {
          reader.releaseLock();
        }

        res.end();
        return;
      }

      res.json(successEnvelope(await capabilitiesService.chat(req.body, options)));
    } catch (error) {
      next(error);
    }
  }

  async image(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(
        successEnvelope(
          await capabilitiesService.image(req.body, {
            signal: createRequestAbortSignal(req, res),
            scope: req.scope,
          }),
        ),
      );
    } catch (error) {
      next(error);
    }
  }

  async submitVideo(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(await capabilitiesService.submitVideo(req.body, { scope: req.scope })));
    } catch (error) {
      next(error);
    }
  }

  async getVideoStatus(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      const taskId = req.params?.taskId ?? '';
      const apiConfig = asPlainObject(asPlainObject(req.body).apiConfig);
      res.json(successEnvelope(await capabilitiesService.getVideoStatus(taskId, apiConfig, { scope: req.scope })));
    } catch (error) {
      next(error);
    }
  }

  async fetchUrl(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(
        successEnvelope(
          await capabilitiesService.fetchUrl(req.body, {
            signal: createRequestAbortSignal(req, res),
            scope: req.scope,
          }),
        ),
      );
    } catch (error) {
      next(error);
    }
  }

  async webSearch(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(
        successEnvelope(
          await capabilitiesService.webSearch(req.body, {
            signal: createRequestAbortSignal(req, res),
            scope: req.scope,
          }),
        ),
      );
    } catch (error) {
      next(error);
    }
  }

  async optimizePrompt(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(
        successEnvelope(
          await capabilitiesService.optimizePrompt(req.body, {
            signal: createRequestAbortSignal(req, res),
            scope: req.scope,
          }),
        ),
      );
    } catch (error) {
      next(error);
    }
  }

  async parseDocument(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(successEnvelope(capabilitiesService.parseDocument(req.body)));
    } catch (error) {
      next(error);
    }
  }

  async transcribeAudio(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(
        successEnvelope(
          await capabilitiesService.transcribeAudio(req.body, {
            signal: createRequestAbortSignal(req, res),
            scope: req.scope,
          }),
        ),
      );
    } catch (error) {
      next(error);
    }
  }

  async promptVariations(req: RequestLike, res: ResponseLike, next: NextFunctionLike) {
    try {
      res.json(
        successEnvelope(
          await capabilitiesService.promptVariations(req.body, {
            signal: createRequestAbortSignal(req, res),
            scope: req.scope,
          }),
        ),
      );
    } catch (error) {
      next(error);
    }
  }
}

export const capabilitiesController = new CapabilitiesController();
