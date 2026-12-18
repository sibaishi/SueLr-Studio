import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe } from 'node:diagnostics_channel';
import { assertSafeProviderBaseUrl } from '../security/network-guards.ts';
import { getOutboundProxySummary, IMAGE_PING_MS, imageTransport } from './proxy-aware-fetch.ts';

type Timing = { protocol?: string; sentAt?: number };
const current = new AsyncLocalStorage<Timing>();
const timings = new WeakMap<object, Timing>();

// A pooled socket can service concurrent images. Associate events by request object,
// never by hostname, and keep credentials and request bodies out of diagnostics.
subscribe('undici:request:create', (message) => {
  const { request } = message as { request: { method: string } };
  const timing = current.getStore();
  if (timing && request.method === 'POST') timings.set(request, timing);
});
subscribe('undici:client:sendHeaders', (message) => {
  const { request, socket } = message as { request: object; socket: { alpnProtocol?: string } };
  const timing = timings.get(request);
  if (timing) timing.protocol = socket.alpnProtocol === 'h2' ? 'HTTP/2' : 'HTTP/1.1';
});
subscribe('undici:request:bodySent', (message) => {
  const { request } = message as { request: object };
  const timing = timings.get(request);
  if (timing) timing.sentAt = Date.now();
});

export async function fetchImageRequest(url: string, options: RequestInit, progress?: (message: string) => void) {
  await assertSafeProviderBaseUrl(url, '生图请求地址');
  const timing: Timing = {};
  const start = Date.now();
  const { mode } = getOutboundProxySummary(url);
  try {
    return await current.run(timing, () => imageTransport.fetch(url, options));
  } finally {
    const ping = timing.protocol === 'HTTP/2' ? `，PING 间隔 ${IMAGE_PING_MS / 1000} 秒` : '';
    const upload = timing.sentAt
      ? `请求体已发出，用时 ${timing.sentAt - start} ms，等待响应头 ${Date.now() - timing.sentAt} ms`
      : `未确认请求体发送完成，已用时 ${Date.now() - start} ms`;
    progress?.(`生图连接 ${timing.protocol ?? '协议未知'}（${mode}${ping}），${upload}`);
  }
}
