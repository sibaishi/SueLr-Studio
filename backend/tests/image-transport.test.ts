import { collectInputs } from '../src/engine/executor-helpers.ts';
import { execute as executeAi } from '../src/engine/nodes/ai/index.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { createImageTimeout } from '../src/platform/http/image-timeout.ts';
import { resolveRuntimeApiConfig } from '../src/engine/helpers/apiConfig.ts';
import { executeImageMode } from '../src/engine/nodes/ai/image.ts';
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
    const parsed = (await parseImageApiResponse(new Response(partial), 'test', undefined)) as { outputs: string[] };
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

test('an 8K Gemini response can stream past the configured header and idle intervals without resubmission', async (t) => {
  const png = await sharp({ create: { width: 48, height: 36, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const base64 = png.toString('base64');
  const model = 'gemini-nano-banana-3';
  let calls = 0;
  const config = await relay(t, async (req, res) => {
    calls++;
    req.resume();
    await delay(100);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"');
    for (let i = 0; i < 5; i++) {
      await delay(110);
      res.write(base64.slice(i * 20, i * 20 + 20));
    }
    res.end(base64.slice(100) + '"}}]}}]}');
  });
  config.projectModels[0].modelId = model;
  config.projectModels[0].endpointCategory = 'gemini-generate-content';
  config.providerConfig.imageTimeoutMs = 400;
  const progress: string[] = [];
  const output = await generateImages({ model, prompt: '海景', resolution: '8k', ratio: '16:9' }, config, (m) =>
    progress.push(m),
  );
  assert.equal(calls, 1);
  assert.deepEqual(output.images, [`data:image/png;base64,${base64}`]);
  assert.match(progress.join('\n'), /Gemini 生图响应头已收到.*接收空闲上限 0.4 秒.*总时限 1200 秒/);
});

test('Gemini sends resized references in their original order and supports opting out per connection', async (t) => {
  const png = async (width: number, height: number) =>
    sharp({ create: { width, height, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.4 } } })
      .png()
      .toBuffer();
  const large = (await png(2560, 1280)).toString('base64');
  const small = (await png(32, 32)).toString('base64');
  const model = 'nano-banana-2.1';
  const requests: Array<Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>> = [];
  const config = await relay(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push(body.contents[0].parts);
    res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: small } }] } }],
      }),
    );
  });
  Object.assign(config.projectModels[0], { modelId: model, endpointCategory: 'gemini-generate-content' });
  const request = {
    model,
    prompt: '保留第1张参考图的人物',
    image: [large, small].map((data) => `data:image/png;base64,${data}`),
  };
  const progress: string[] = [];
  await generateImages(request, { ...config, numberImages: true }, (message) => progress.push(message));
  await generateImages(request, {
    ...config,
    providerConfig: { ...config.providerConfig, optimizeImageReferences: false },
  });
  assert.equal(requests.length, 2);
  assert.deepEqual(
    requests[0].filter((part) => part.text).map((part) => part.text),
    [request.prompt, '第1张参考图', '第2张参考图'],
  );
  const resized = requests[0][2].inlineData!;
  assert.equal(resized.mimeType, 'image/png');
  const { width, height, hasAlpha } = await sharp(Buffer.from(resized.data, 'base64')).metadata();
  assert.deepEqual({ width, height, hasAlpha }, { width: 2048, height: 1024, hasAlpha: true });
  assert.equal(requests[0][4].inlineData?.data, small);
  assert.equal(requests[1][1].inlineData?.data, large);
  assert.match(progress.join('\n'), /参考图 1 发送前已优化.*2560×1280.*2048×1024/);
});

test('stalled body stops at the idle limit and does not replay the POST', async (t) => {
  let calls = 0;
  const config = await relay(t, (req, res) => {
    calls++;
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"data":[{"b64_json":"YWJj');
  });
  config.providerConfig.imageTimeoutMs = 350;
  await assert.rejects(
    generateImages({ model: 'test', prompt: 'draw' }, config),
    /bytesRead=\d+.*incomplete base64.*接收超时/,
  );
  assert.equal(calls, 1);
});

test('cancelling during receipt does not turn a partial response into a successful run', async (t) => {
  const controller = new AbortController();
  let calls = 0;
  const config = await relay(t, (req, res) => {
    calls++;
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"data":[{"url":"https://example.invalid/image.png"}');
  });
  await assert.rejects(
    generateImages({ model: 'test', prompt: 'draw' }, { ...config, abortSignal: controller.signal }, (message) => {
      if (message.includes('响应头已收到')) controller.abort(new Error('用户取消'));
    }),
    /用户取消/,
  );
  assert.equal(calls, 1);
});

test('the former five-minute cutoff does not interrupt active transfers, but the total limit still applies', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // Node 22's mock timer implements refresh() as a no-op. The real relay test covers repeated chunks.
  const finished = createImageTimeout(300_000);
  t.mock.timers.tick(162_000);
  finished.startReceiving();
  t.mock.timers.tick(200_000);
  assert.equal(finished.signal.aborted, false);
  finished.dispose();
  t.mock.timers.tick(1_200_000);
  assert.equal(finished.signal.aborted, false);

  const timeout = createImageTimeout(1_200_000);
  t.mock.timers.tick(1_199_000);
  timeout.startReceiving();
  t.mock.timers.tick(1_000);
  assert.match(timeout.signal.reason.message, /总耗时达到 1200 秒/);
  timeout.dispose();
});

test('Seedream 5.5 sends the tier and ratio independently and keeps both ordered references', async (t) => {
  const png = await sharp({ create: { width: 2576, height: 1472, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const jpeg = await sharp(png).resize(32).jpeg().toBuffer();
  const b64 = png.toString('base64');
  const requests: { path?: string; body: FormData }[] = [];
  const config = await relay(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const contentType = req.headers['content-type']!;
    const body = contentType.startsWith('multipart/')
      ? await new Response(raw, { headers: { 'content-type': contentType } }).formData()
      : JSON.parse(raw.toString('utf8'));
    requests.push({ path: req.url, body });
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ b64_json: b64 }] }));
  });
  const model = 'seedream-5.5';
  config.projectModels[0].modelId = model;
  const prompt = '参考两张图片';
  const progress: string[] = [];
  const image = [`data:image/png;base64,${b64}`, `data:image/jpeg;base64,${jpeg.toString('base64')}`];
  const result = await generateImages(
    { model, prompt, image, ratio: '16:9', resolution: '4k', output_format: 'png', quality: 'high' },
    config,
    (message) => progress.push(message),
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/v1/images/edits');
  const form = requests[0].body;
  assert.deepEqual(Object.fromEntries([...form].filter(([, v]) => typeof v === 'string')), {
    model,
    prompt,
    size: '4K',
    ratio: '16:9',
    response_format: 'b64_json',
    n: '1',
  });
  assert.equal(form.has('image'), false);
  const files = form.getAll('image[]') as File[];
  assert.deepEqual(files.map((file) => file.type), ['image/png', 'image/jpeg']);
  const resized = await sharp(Buffer.from(await files[0].arrayBuffer())).metadata();
  assert.equal(resized.width, 2048);
  assert.equal(resized.height, 1170);
  assert.deepEqual(Buffer.from(await files[1].arrayBuffer()), jpeg);
  assert.deepEqual(result.images, [image[0]]);
  assert.equal(result.request.size, '4K');
  assert.match(progress.join('\n'), /尺寸警告.*4K.*16:9.*2576×1472.*比例偏差.*长边不足/);
  assert.doesNotMatch(progress.join('\n'), /1792x1024/);

  await generateImages({ model, prompt, ratio: '4:3', resolution: '2k', n: 2 }, config);
  assert.equal(requests.length, 3);
  for (const request of requests.slice(1)) {
    assert.equal(request.path, '/v1/images/generations');
    assert.deepEqual(request.body, { model, prompt, size: '2K', ratio: '4:3', n: 1, response_format: 'b64_json' });
  }
  await generateImages({ model, prompt: '海景 1920x1080' }, config);
  assert.deepEqual(requests[3].body, {
    model,
    prompt: '海景',
    size: '1.5K',
    ratio: '16:9',
    n: 1,
    response_format: 'b64_json',
  });
  await assert.rejects(generateImages({ model, prompt, resolution: '8k' }, config), /输出档位/);
  await assert.rejects(generateImages({ model, prompt, mask: image[0] }, config), /蒙版/);
  await assert.rejects(generateImages({ model, prompt, image: Array(11).fill(image[0]) }, config), /10 张/);
  assert.equal(requests.length, 4);
});

test('Seedream workflow resolves the connection prefix and checks downloaded URL images without re-encoding', async (t) => {
  const jpeg = await sharp({ create: { width: 3840, height: 2160, channels: 3, background: 'green' } })
    .jpeg()
    .toBuffer();
  const paths: string[] = [];
  let body: Record<string, unknown> = {};
  const config = await relay(t, async (req, res) => {
    paths.push(`${req.method} ${req.url}`);
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'image/jpeg; charset=binary' }).end(jpeg);
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ data: [{ url: `http://${req.headers.host}/result.jpg` }] }));
  });
  config.projectModels[0].modelId = 'seedream-5.5';
  const node = { model: 'default::seedream-5.5', ratio: '16:9', imageResolution: '4k', output_format: 'png' };
  const runtime = resolveRuntimeApiConfig({}, { configs: [{ ...config, id: 'default' }] }, node.model);
  const progress: string[] = [];
  const output = await executeImageMode('海景', [], node, runtime, {}, (message) => progress.push(message));
  assert.deepEqual(paths, ['POST /v1/images/generations', 'GET /result.jpg']);
  assert.deepEqual(body, {
    model: 'seedream-5.5',
    prompt: '海景',
    size: '4K',
    ratio: '16:9',
    n: 1,
    response_format: 'b64_json',
  });
  assert.deepEqual(output.result, [`data:image/jpeg;base64,${jpeg.toString('base64')}`]);
  assert.match(progress.join('\n'), /4K.*16:9.*3840×2160/);
  assert.doesNotMatch(progress.join('\n'), /尺寸警告/);
});

test('workflow sends bound references in multipart order after edge reorder, without re-uploading repeated tags', async (t) => {
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const jpeg = await sharp(png).jpeg().toBuffer();
  const requests: FormData[] = [];
  const config = await relay(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const response = new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } });
    requests.push(await response.formData());
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }));
  });
  config.projectModels[0].modelId = 'seedream-5.5';
  const target = {
    id: 'generate',
    type: 'ai',
    data: {
      mode: 'image',
      model: 'default::seedream-5.5',
      imageResolution: '4k',
      ratio: '16:9',
      inputOrder: { image: ['b', 'a'] },
      prompt: '@image1和@image2，保留@image1',
      promptImageRefs: [
        { offset: 0, id: 'a/f11' },
        { offset: 8, id: 'b/f22' },
        { offset: 18, id: 'a/f11' },
      ],
    },
  };
  const sources = ['a', 'b'].map((id, i) => ({ id, type: 'io', data: { _rawImageIds: [i ? 22 : 11] } }));
  const edges = sources.map(({ id }) => ({
    id,
    source: id,
    sourceHandle: 'result',
    target: 'generate',
    targetHandle: 'input',
  }));
  const inputs = collectInputs(
    target,
    edges,
    {
      a: { result: ['上游文本', `data:image/png;base64,${png.toString('base64')}`] },
      b: { result: `data:image/jpeg;base64,${jpeg.toString('base64')}` },
    },
    [target, ...sources],
  );
  await executeAi(target, inputs, { configs: [{ ...config, id: 'default' }] }, undefined);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].get('prompt'), '上游文本\r\n第2张参考图和第1张参考图，保留第2张参考图');
  assert.equal(requests[0].get('size'), '4K');
  assert.equal(requests[0].get('ratio'), '16:9');
  const files = requests[0].getAll('image[]') as File[];
  assert.deepEqual(await Promise.all(files.map(async (file) => Buffer.from(await file.arrayBuffer()))), [jpeg, png]);
});
