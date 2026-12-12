import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import sharp from 'sharp';
import { generateImages } from '../src/engine/helpers/imageGeneration.ts';
import { parseImageApiResponse } from '../src/engine/helpers/imageGenShared.ts';
import { configureOutboundProxy } from '../src/platform/http/proxy-aware-fetch.ts';

async function relay(t: TestContext, handle: RequestListener) {
  const server = createServer(handle);
  await once(server.listen(0, '127.0.0.1'), 'listening');
  configureOutboundProxy({ mode: 'direct' });
  t.after(() => {
    server.close();
    server.closeAllConnections();
    configureOutboundProxy({ mode: 'system' });
  });
  return {
    apiKey: 'test-secret',
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    providerConfig: {
      imageEndpoint: '/v1/images/generations',
      imageEditEndpoint: '/v1/images/edits',
      imageTimeoutMs: 3000,
    },
    persistGeneratedOutputs: false,
    projectModels: [
      { modelId: 'test', type: 'image', enabled: true, endpointMode: 'category', endpointCategory: 'image' },
    ],
  };
}

test('image transport keeps multipart order on HTTP/1.1 and never resubmits after a socket closes', async (t) => {
  const bodies: FormData[] = [];
  const config = await relay(t, async (req) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const response = new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } });
    bodies.push(await response.formData());
    req.socket.destroy();
  });
  const progress: string[] = [];
  const image = ['data:image/png;base64,YQ==', 'data:image/png;base64,Yg=='];
  await assert.rejects(
    generateImages({ model: 'test', prompt: 'edit', image }, config, (message) => progress.push(message)),
    /未收到 HTTP 响应.*可能已完成并扣费/,
  );
  assert.equal(bodies.length, 1);
  const files = bodies[0].getAll('image') as File[];
  assert.deepEqual(await Promise.all(files.map((file) => file.text())), ['a', 'b']);
  assert.match(progress.join('\n'), /HTTP\/1.1.*请求体已发出.*等待响应头/);
  assert.doesNotMatch(progress.join('\n'), /test-secret/);
});

test('ambiguous gateway failures do not trigger parameter fallback or another billable POST', async (t) => {
  let calls = 0;
  const config = await relay(t, (req, res) => {
    calls++;
    req.resume();
    res.writeHead(502).end('Bad Gateway');
  });
  await assert.rejects(generateImages({ model: 'test', prompt: 'draw', output_format: 'png' }, config), /502/);
  assert.equal(calls, 1);
});

test('an incomplete JSON envelope preserves intact Seedream and Gemini images but rejects missing pixels', async () => {
  const png = await sharp({ create: { width: 30, height: 30, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const data = png.toString('base64');
  for (const partial of [
    `{"data":[{"b64_json":"${data}`,
    `{"candidates":[{"content":{"parts":[{"inlineData":{"data":"${data}","mimeType":"image/png"}`,
  ]) {
    const parsed = await parseImageApiResponse(new Response(partial), 'test', undefined);
    assert.deepEqual(parsed.outputs, [`data:image/png;base64,${data}`]);
  }
  const incomplete = png.subarray(0, -16);
  assert.equal((await sharp(incomplete).metadata()).width, 30);
  const broken = `{"data":[{"b64_json":"${incomplete.toString('base64')}"}`;
  await assert.rejects(parseImageApiResponse(new Response(broken), 'test', undefined), /响应解析失败/);
});

test('the image deadline still ends a silent request without replaying it', async (t) => {
  let calls = 0;
  const config = await relay(t, (req) => {
    calls++;
    req.resume();
  });
  config.providerConfig.imageTimeoutMs = 350;
  await assert.rejects(
    generateImages({ model: 'test', prompt: 'draw' }, config),
    /未收到 HTTP 响应.*可能已完成并扣费.*超时设置 0.35 秒/,
  );
  assert.equal(calls, 1);
});
