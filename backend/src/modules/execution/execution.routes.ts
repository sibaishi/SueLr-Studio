import { type RequestHandler, Router } from 'express';
import { validateBody, validateParam } from '../../app/middleware/validate-request.ts';
import type { NextFunctionLike, RequestLike, ResponseLike } from '../types.ts';
import { executionController } from './execution.controller.ts';
import { validateExecutionBody, validateExecutionRunId, validateExecutionWorkflowId } from './execution.schema.ts';

const router = Router();

const toHandler =
  (fn: (req: RequestLike, res: ResponseLike, next: NextFunctionLike) => void | Promise<void>): RequestHandler =>
  (req, res, next) =>
    fn(req as unknown as RequestLike, res as unknown as ResponseLike, next);

router.post(
  '/:id',
  validateParam('id', validateExecutionWorkflowId),
  validateBody(validateExecutionBody),
  toHandler(executionController.execute.bind(executionController)),
);

router.get(
  '/:id/history',
  validateParam('id', validateExecutionWorkflowId),
  toHandler(executionController.listHistory.bind(executionController)),
);
router.get(
  '/runs/:runId/status',
  validateParam('runId', validateExecutionRunId),
  toHandler(executionController.getStatus.bind(executionController)),
);
router.post(
  '/runs/:runId/cancel',
  validateParam('runId', validateExecutionRunId),
  toHandler(executionController.cancel.bind(executionController)),
);

router.post(
  '/runs/:runId/videos/:recoveryId/recover',
  validateParam('runId', validateExecutionRunId),
  validateParam('recoveryId', validateExecutionRunId),
  toHandler(executionController.recoverVideo.bind(executionController)),
);

export default router;
