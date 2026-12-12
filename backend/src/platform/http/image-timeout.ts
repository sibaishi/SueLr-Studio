import timers from 'node:timers';
import { DEFAULT_IMAGE_TIMEOUT_MS, IMAGE_READ_IDLE_MS } from '../../../../src/shared/workflow/image-timeouts.ts';

// The signal passed to fetch also controls its response body. Retire the header timer
// when the response arrives, without detaching cancellation or extending the hard limit.
export function createImageTimeout(waitMs: number, externalSignal?: AbortSignal) {
  const controller = new AbortController();
  const signal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal;
  const totalMs = Math.max(DEFAULT_IMAGE_TIMEOUT_MS, waitMs);
  const idleMs = Math.min(IMAGE_READ_IDLE_MS, waitMs);
  const expire = (message: string) => controller.abort(new DOMException(message, 'TimeoutError'));
  const total = timers.setTimeout(() => expire(`请求总耗时达到 ${totalMs / 1000} 秒`), totalMs).unref();
  const headers =
    waitMs < totalMs
      ? timers.setTimeout(() => expire(`等待响应头超过 ${waitMs / 1000} 秒`), waitMs).unref()
      : undefined;
  let idle: NodeJS.Timeout | undefined;

  return {
    signal,
    totalMs,
    idleMs,
    startReceiving() {
      timers.clearTimeout(headers);
      idle = timers.setTimeout(() => expire(`接收超时，连续 ${idleMs / 1000} 秒未收到数据`), idleMs).unref();
    },
    onChunk() {
      idle?.refresh();
    },
    dispose() {
      timers.clearTimeout(headers);
      timers.clearTimeout(idle);
      timers.clearTimeout(total);
    },
  };
}
