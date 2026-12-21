import type { WorkflowProgressHandler } from '../../../../src/shared/workflow/execution-progress.ts';
import { generateImages } from './image/index.ts';

type ProgressHandler = WorkflowProgressHandler;

export async function runImageGeneration(
  request: Record<string, unknown>,
  runtimeConfig: Record<string, unknown>,
  sendProgress?: ProgressHandler,
): Promise<unknown> {
  return generateImages(request, runtimeConfig, sendProgress);
}
