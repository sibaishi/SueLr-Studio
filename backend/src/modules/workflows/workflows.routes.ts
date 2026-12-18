import { type RequestHandler, Router } from 'express';
import { validateBody, validateParam, validateQuery } from '../../app/middleware/validate-request.ts';
import { zodValidator } from '../../app/middleware/zod-validator.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';
import { workflowsController } from './workflows.controller.ts';
import { ensureWorkflowBody, validateWorkflowId, workflowImportQuerySchema } from './workflows.schema.ts';

const router = Router();

const toHandler =
  (fn: (req: RequestLike, res: ResponseLike, next: NextFunctionLike) => void | Promise<void>): RequestHandler =>
  (req, res, next) =>
    fn(req as unknown as RequestLike, res as unknown as ResponseLike, next);

router.get('/', toHandler(workflowsController.list.bind(workflowsController)));
router.post(
  '/import',
  validateQuery(zodValidator(workflowImportQuerySchema)),
  validateBody(ensureWorkflowBody),
  toHandler(workflowsController.import.bind(workflowsController)),
);
router.post(
  '/import/draft',
  validateBody(ensureWorkflowBody),
  toHandler(workflowsController.importDraft.bind(workflowsController)),
);
router.get(
  '/:id',
  validateParam('id', validateWorkflowId),
  toHandler(workflowsController.get.bind(workflowsController)),
);
router.get(
  '/:id/export',
  validateParam('id', validateWorkflowId),
  toHandler(workflowsController.export.bind(workflowsController)),
);
router.post('/', validateBody(ensureWorkflowBody), toHandler(workflowsController.create.bind(workflowsController)));
router.put(
  '/:id',
  validateParam('id', validateWorkflowId),
  validateBody(ensureWorkflowBody),
  toHandler(workflowsController.update.bind(workflowsController)),
);
router.delete(
  '/:id',
  validateParam('id', validateWorkflowId),
  toHandler(workflowsController.remove.bind(workflowsController)),
);
router.post(
  '/:id/duplicate',
  validateParam('id', validateWorkflowId),
  toHandler(workflowsController.duplicate.bind(workflowsController)),
);

export default router;
