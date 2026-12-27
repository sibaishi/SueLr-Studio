// @ts-nocheck

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import sharp from 'sharp';
import { resolveRuntimeApiConfig } from '../src/engine/helpers/apiConfig.ts';
import { buildImageTaskPrompt, executeImageMode } from '../src/engine/nodes/ai/image.ts';
import { validateImageBody } from '../src/modules/capabilities/capabilities.schema.ts';
import { buildGeminiImageGenerationConfig, buildGeminiImageParts } from '../src/platform/ai/image/gemini.ts';
import { buildGenericImageRequestBody } from '../src/platform/ai/image/generic.ts';
import { generateImages } from '../src/platform/ai/image/index.ts';
import { normalizeImageGenerationRequest, SUPPORTED_RATIOS } from '../src/platform/ai/image/normalization.ts';
import { extractImagesFromResponse } from '../src/platform/ai/image/shared.ts';
import {
  assertEnvelopeShape,
  createTestServer as createRuntimeTestServer,
  requestJson,
} from './helpers/runtime-test.ts';

const createTestServer = (name, options = {}) =>
  createRuntimeTestServer(name, { prefix: 'image-ext', queryKey: 'imageExt', ...options });

async function makeSolidPng(width, height, background) {
  return sharp({ create: { width, height, channels: 4, background } })
    .png()
    .toBuffer();
}

async function makeDataUrl(width, height, background) {
  const buf = await makeSolidPng(width, height, background);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function startMockRelay(t, handler) {
  const server = createServer(handler);
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
  };
}

test('POST /api/images/split-grid slices 2x2 and 3x3 grids accurately in row-major order', async (t) => {
  const { server, baseUrl, restoreEnv } = await createTestServer('split-grid');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    restoreEnv();
  });

  // Create a 2x2 quadrant image (40x20 -> four 20x10 tiles): R, G, B, Y
  const red = await makeSolidPng(20, 10, { r: 255, g: 0, b: 0, alpha: 1 });
  const green = await makeSolidPng(20, 10, { r: 0, g: 255, b: 0, alpha: 1 });
  const blue = await makeSolidPng(20, 10, { r: 0, g: 0, b: 255, alpha: 1 });
  const yellow = await makeSolidPng(20, 10, { r: 255, g: 255, b: 0, alpha: 1 });
  const quadBuf = await sharp({
    create: { width: 40, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
  })
    .composite([
      { input: red, left: 0, top: 0 },
      { input: green, left: 20, top: 0 },
      { input: blue, left: 0, top: 10 },
      { input: yellow, left: 20, top: 10 },
    ])
    .png()
    .toBuffer();

  const split2x2 = await requestJson(baseUrl, '/api/images/split-grid', {
    method: 'POST',
    body: JSON.stringify({
      image: `data:image/png;base64,${quadBuf.toString('base64')}`,
      rows: 2,
      cols: 2,
      format: 'png',
    }),
  });
  assert.equal(split2x2.status, 200, JSON.stringify(split2x2.body));
  assertEnvelopeShape(split2x2.body);
  assert.equal(split2x2.body.data.rows, 2);
  assert.equal(split2x2.body.data.cols, 2);
  assert.equal(split2x2.body.data.tileWidth, 20);
  assert.equal(split2x2.body.data.tileHeight, 10);
  assert.equal(split2x2.body.data.images.length, 4);

  const expectedColors = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 0],
  ];
  for (let i = 0; i < 4; i += 1) {
    const url = split2x2.body.data.images[i];
    assert.match(url, /^\/api\/files\/.+\.png$/);
    const resp = await fetch(`${baseUrl}${url}`);
    assert.equal(resp.status, 200);
    const tileBuf = Buffer.from(await resp.arrayBuffer());
    const meta = await sharp(tileBuf).metadata();
    assert.equal(meta.width, 20);
    assert.equal(meta.height, 10);
    const { data } = await sharp(tileBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([data[0], data[1], data[2]], expectedColors[i]);
  }

  // 3x3 slicing using a persisted /api/files/... image or data URL (90x60 -> nine 30x20 tiles)
  const grid3x3DataUrl = await makeDataUrl(90, 60, { r: 10, g: 20, b: 30, alpha: 1 });
  const split3x3 = await requestJson(baseUrl, '/api/images/split-grid', {
    method: 'POST',
    body: JSON.stringify({
      image: grid3x3DataUrl,
      rows: 3,
      cols: 3,
      format: 'webp',
    }),
  });
  assert.equal(split3x3.status, 200, JSON.stringify(split3x3.body));
  assert.equal(split3x3.body.data.images.length, 9);
  assert.equal(split3x3.body.data.tileWidth, 30);
  assert.equal(split3x3.body.data.tileHeight, 20);
  assert.match(split3x3.body.data.images[0], /^\/api\/files\/.+\.webp$/);

  // Validation: rows * cols < 2 and path traversal rejected with 400
  const invalidSingle = await requestJson(baseUrl, '/api/images/split-grid', {
    method: 'POST',
    body: JSON.stringify({ image: grid3x3DataUrl, rows: 1, cols: 1 }),
  });
  assert.equal(invalidSingle.status, 400);
  assertEnvelopeShape(invalidSingle.body);

  const traversal = await requestJson(baseUrl, '/api/images/split-grid', {
    method: 'POST',
    body: JSON.stringify({ image: '/api/files/../../etc/passwd', rows: 2, cols: 2 }),
  });
  assert.equal(traversal.status, 400);
  assertEnvelopeShape(traversal.body);
});

test('POST /api/images/stitch composes horizontal, vertical, and grid layouts cleanly', async (t) => {
  const { server, baseUrl, restoreEnv } = await createTestServer('stitch');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    restoreEnv();
  });

  const tile1 = await makeDataUrl(24, 16, { r: 220, g: 30, b: 30, alpha: 1 });
  const tile2 = await makeDataUrl(24, 16, { r: 30, g: 220, b: 30, alpha: 1 });
  const tile3 = await makeDataUrl(24, 16, { r: 30, g: 30, b: 220, alpha: 1 });
  const tile4 = await makeDataUrl(24, 16, { r: 220, g: 220, b: 30, alpha: 1 });

  // Horizontal with gap=4: width = 24*3 + 4*2 = 80, height = 16
  const horiz = await requestJson(baseUrl, '/api/images/stitch', {
    method: 'POST',
    body: JSON.stringify({
      images: [tile1, tile2, tile3],
      layout: 'horizontal',
      gap: 4,
      format: 'png',
    }),
  });
  assert.equal(horiz.status, 200, JSON.stringify(horiz.body));
  assertEnvelopeShape(horiz.body);
  assert.equal(horiz.body.data.width, 80);
  assert.equal(horiz.body.data.height, 16);
  assert.equal(horiz.body.data.count, 3);
  assert.match(horiz.body.data.image, /^\/api\/files\/.+\.png$/);

  const horizResp = await fetch(`${baseUrl}${horiz.body.data.image}`);
  assert.equal(horizResp.status, 200);
  const horizMeta = await sharp(Buffer.from(await horizResp.arrayBuffer())).metadata();
  assert.equal(horizMeta.width, 80);
  assert.equal(horizMeta.height, 16);

  // Vertical with gap=5: width = 24, height = 16*3 + 5*2 = 58
  const vert = await requestJson(baseUrl, '/api/images/stitch', {
    method: 'POST',
    body: JSON.stringify({
      images: [tile1, tile2, tile3],
      layout: 'vertical',
      gap: 5,
      background: '#ffffff',
      format: 'jpeg',
    }),
  });
  assert.equal(vert.status, 200, JSON.stringify(vert.body));
  assert.equal(vert.body.data.width, 24);
  assert.equal(vert.body.data.height, 58);
  assert.equal(vert.body.data.count, 3);
  assert.match(vert.body.data.image, /^\/api\/files\/.+\.jpg$/);

  // Grid 2x2 with cols=2, gap=6: width = 24*2 + 6 = 54, height = 16*2 + 6 = 38
  // Also test reading back a previously saved /api/files/... URL in the stitch input!
  const grid = await requestJson(baseUrl, '/api/images/stitch', {
    method: 'POST',
    body: JSON.stringify({
      images: [tile1, tile2, tile3, tile4],
      layout: 'grid',
      cols: 2,
      gap: 6,
      background: '#112233',
      format: 'png',
    }),
  });
  assert.equal(grid.status, 200, JSON.stringify(grid.body));
  assert.equal(grid.body.data.width, 54);
  assert.equal(grid.body.data.height, 38);
  assert.equal(grid.body.data.count, 4);

  // Split the stitched grid back using its /api/files/... URL to confirm end-to-end storage interop
  const resplit = await requestJson(baseUrl, '/api/images/split-grid', {
    method: 'POST',
    body: JSON.stringify({
      image: grid.body.data.image,
      rows: 2,
      cols: 2,
    }),
  });
  assert.equal(resplit.status, 200, JSON.stringify(resplit.body));
  assert.equal(resplit.body.data.images.length, 4);

  // Validation: fewer than 2 images rejected
  const tooFew = await requestJson(baseUrl, '/api/images/stitch', {
    method: 'POST',
    body: JSON.stringify({ images: [tile1] }),
  });
  assert.equal(tooFew.status, 400);
  assertEnvelopeShape(tooFew.body);
});

test('Gemini config, mask parts, and multi-layer inlineData extraction work in order', async () => {
  const transparentConfig = buildGeminiImageGenerationConfig(
    { ratio: '16:9', resolution: '2k', background: 'transparent', output_format: 'png' },
    SUPPORTED_RATIOS,
  );
  assert.equal(transparentConfig.imageConfig.background, 'TRANSPARENT');
  assert.equal(transparentConfig.imageConfig.aspectRatio, '16:9');
  assert.equal(transparentConfig.imageConfig.imageSize, '2K');

  const opaqueConfig = buildGeminiImageGenerationConfig({ background: 'opaque' }, SUPPORTED_RATIOS);
  assert.equal(opaqueConfig.imageConfig, undefined);

  const srcDataUrl = await makeDataUrl(8, 8, { r: 255, g: 0, b: 0, alpha: 1 });
  const maskDataUrl = await makeDataUrl(8, 8, { r: 255, g: 255, b: 255, alpha: 1 });
  const parts = buildGeminiImageParts('修改蒙版区域', [srcDataUrl], { mask: maskDataUrl });
  assert.equal(parts.length, 4);
  assert.equal(parts[0].text, '修改蒙版区域');
  assert.equal(parts[1].inlineData.mimeType, 'image/png');
  assert.match(parts[2].text, /蒙版|Mask/);
  assert.equal(parts[3].inlineData.mimeType, 'image/png');
  assert.equal(parts[3].inlineData.data, maskDataUrl.split(',')[1]);

  // Multi-layer Gemini response with 4 distinct inlineData RGBA PNG layers in order
  const l1 = (await makeSolidPng(4, 4, { r: 10, g: 0, b: 0, alpha: 1 })).toString('base64');
  const l2 = (await makeSolidPng(4, 4, { r: 0, g: 20, b: 0, alpha: 0.8 })).toString('base64');
  const l3 = (await makeSolidPng(4, 4, { r: 0, g: 0, b: 30, alpha: 0.6 })).toString('base64');
  const l4 = (await makeSolidPng(4, 4, { r: 40, g: 40, b: 0, alpha: 0.4 })).toString('base64');

  const geminiResponse = {
    candidates: [
      {
        content: {
          parts: [
            { text: 'Layer 1: Background' },
            { inlineData: { mimeType: 'image/png', data: l1 } },
            { text: 'Layer 2: Midground' },
            { inline_data: { mime_type: 'image/png', data: l2 } },
            { inlineData: { mimeType: 'IMAGE/PNG', data: l3 } },
            { inlineData: { mimeType: 'image/png', data: l4 } },
          ],
        },
      },
    ],
  };

  const extracted = extractImagesFromResponse(geminiResponse);
  assert.deepEqual(extracted, [
    `data:image/png;base64,${l1}`,
    `data:image/png;base64,${l2}`,
    `data:image/png;base64,${l3}`,
    `data:image/png;base64,${l4}`,
  ]);
});

test('Normalization and capabilities schema accept new image extension fields', () => {
  const normalized = normalizeImageGenerationRequest({
    prompt: 'test',
    imageTaskMode: 'decompose',
    background: 'transparent',
    upscaleMode: 'creative',
    upscaleScale: '4x',
    layerCount: 5,
  });
  assert.equal(normalized.imageTaskMode, 'decompose');
  assert.equal(normalized.background, 'transparent');
  assert.equal(normalized.upscaleMode, 'creative');
  assert.equal(normalized.upscaleScale, '4x');
  assert.equal(normalized.layerCount, 5);

  const validated = validateImageBody({
    prompt: 'test',
    imageTaskMode: 'remove-bg',
    background: 'transparent',
    upscaleMode: 'faithful',
    upscaleScale: '2x',
    layerCount: 4,
  });
  assert.equal(validated.imageTaskMode, 'remove-bg');
  assert.equal(validated.background, 'transparent');
  assert.equal(validated.layerCount, 4);

  const genericBody = buildGenericImageRequestBody(
    { model: 'gpt-image-2', prompt: 'icon', background: 'transparent', output_format: 'png' },
    false,
  );
  assert.equal(genericBody.background, 'transparent');
  const autoGenericBody = buildGenericImageRequestBody(
    { model: 'gpt-image-2', prompt: 'icon', background: 'auto' },
    false,
  );
  assert.equal('background' in autoGenericBody, false);
});

test('GPT Image edit & generation endpoints retry cleanly when upstream rejects background', async (t) => {
  const outPng = (await makeSolidPng(8, 8, { r: 0, g: 128, b: 255, alpha: 1 })).toString('base64');
  const srcDataUrl = await makeDataUrl(8, 8, { r: 255, g: 0, b: 0, alpha: 1 });
  const editCalls = [];
  const genCalls = [];

  const { baseUrl } = await startMockRelay(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const contentType = req.headers['content-type'] || '';

    if (req.url === '/v1/images/edits') {
      const form = await new Response(raw, { headers: { 'Content-Type': contentType } }).formData();
      const bg = form.get('background');
      editCalls.push({ background: bg });
      if (bg) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Unknown parameter: background is not supported' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: outPng }] }));
      return;
    }

    const body = JSON.parse(raw.toString('utf8'));
    genCalls.push(body);
    if (body.background) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Unsupported parameter: background' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ b64_json: outPng }] }));
  });

  const runtimeConfig = {
    apiKey: 'test-key',
    baseUrl,
    persistGeneratedOutputs: false,
    projectModels: [{ modelId: 'gpt-image-2', type: 'image', endpointMode: 'category', endpointCategory: 'image' }],
  };

  const editRes = await generateImages(
    {
      model: 'gpt-image-2',
      prompt: 'remove background',
      image: [srcDataUrl],
      background: 'transparent',
      output_format: 'png',
    },
    runtimeConfig,
  );
  assert.equal(editRes.images.length, 1);
  assert.deepEqual(editCalls, [{ background: 'transparent' }, { background: null }]);

  const genRes = await generateImages(
    {
      model: 'gpt-image-2',
      prompt: 'transparent sticker',
      background: 'transparent',
      output_format: 'png',
    },
    runtimeConfig,
  );
  assert.equal(genRes.images.length, 1);
  assert.equal(genCalls.length, 2);
  assert.equal(genCalls[0].background, 'transparent');
  assert.equal('background' in genCalls[1], false);
});

test('executeImageMode handles inpaint, erase, outpaint, upscale, remove-bg, and relight modes', async (t) => {
  const srcDataUrl = await makeDataUrl(8, 8, { r: 100, g: 100, b: 100, alpha: 1 });
  const maskDataUrl = async (preserveAlpha) => {
    const pixels = Buffer.alloc(8 * 8 * 4);
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const editing = (offset / 4) % 8 >= 4;
      pixels.fill(editing ? 255 : 0, offset, offset + 3);
      pixels[offset + 3] = preserveAlpha ? (editing ? 96 : 160) : 255;
    }
    const buffer = await sharp(pixels, { raw: { width: 8, height: 8, channels: 4 } })
      .png()
      .toBuffer();
    return `data:image/png;base64,${buffer.toString('base64')}`;
  };
  const outPng = (await makeSolidPng(8, 8, { r: 10, g: 20, b: 30, alpha: 1 })).toString('base64');
  const calls = [];

  const { baseUrl } = await startMockRelay(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const contentType = req.headers['content-type'] || '';
    const form = await new Response(raw, { headers: { 'Content-Type': contentType } }).formData();
    const mask = form.get('mask');
    const pixels = mask
      ? await sharp(Buffer.from(await mask.arrayBuffer()))
          .ensureAlpha()
          .raw()
          .toBuffer()
      : null;
    calls.push({
      path: req.url,
      prompt: form.get('prompt'),
      resolution: form.get('resolution'),
      background: form.get('background'),
      output_format: form.get('output_format'),
      maskAlpha: pixels ? [pixels[3], pixels[7 * 4 + 3]] : null,
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ b64_json: outPng }] }));
  });

  const makeRuntime = () =>
    resolveRuntimeApiConfig(
      {},
      {
        configs: [
          {
            id: 'default',
            base: baseUrl,
            apiKey: 'test-key',
            projectModels: [
              { modelId: 'gpt-image-2', type: 'image', endpointMode: 'category', endpointCategory: 'image' },
            ],
          },
        ],
      },
      'default::gpt-image-2',
    );

  // inpaint
  const inpaintOut = await executeImageMode(
    '换成红色帽子',
    [srcDataUrl],
    { model: 'default::gpt-image-2', imageTaskMode: 'inpaint', mask: await maskDataUrl(false) },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(inpaintOut.meta.imageTaskMode, 'inpaint');
  assert.match(calls[0].prompt, /局部重绘|Inpainting/);
  assert.match(calls[0].prompt, /换成红色帽子/);
  assert.deepEqual(calls[0].maskAlpha, [255, 0]);

  // erase
  const eraseOut = await executeImageMode(
    '',
    [srcDataUrl],
    { model: 'default::gpt-image-2', imageTaskMode: 'erase', mask: await maskDataUrl(true) },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(eraseOut.meta.imageTaskMode, 'erase');
  assert.match(calls[1].prompt, /智能消除|Erase/);
  assert.deepEqual(calls[1].maskAlpha, [160, 96]);

  // outpaint
  const outpaintOut = await executeImageMode(
    '延伸蓝天白云',
    [srcDataUrl],
    { model: 'default::gpt-image-2', imageTaskMode: 'outpaint', mask: await maskDataUrl(false) },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(outpaintOut.meta.imageTaskMode, 'outpaint');
  assert.match(calls[2].prompt, /画面扩展|Outpainting/);

  // upscale faithful 2x -> auto bumps resolution to 2k
  const upscale2x = await executeImageMode(
    '',
    [srcDataUrl],
    { model: 'default::gpt-image-2', imageTaskMode: 'upscale', upscaleMode: 'faithful', upscaleScale: '2x' },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(upscale2x.meta.imageTaskMode, 'upscale');
  assert.match(calls[3].prompt, /忠实高清放大|Faithful Upscale 2x/);
  assert.equal(calls[3].resolution, '2k');

  // upscale creative 4x -> auto bumps resolution to 4k
  const upscale4x = await executeImageMode(
    '强化皮肤质感',
    [srcDataUrl],
    { model: 'default::gpt-image-2', imageTaskMode: 'upscale', upscaleMode: 'creative', upscaleScale: '4x' },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(upscale4x.meta.imageTaskMode, 'upscale');
  assert.match(calls[4].prompt, /创意超清放大|Creative Upscale 4x/);
  assert.equal(calls[4].resolution, '4k');

  // remove-bg -> forces transparent + png
  const removeBgOut = await executeImageMode(
    '',
    [srcDataUrl],
    { model: 'default::gpt-image-2', imageTaskMode: 'remove-bg', output_format: 'jpeg' },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(removeBgOut.meta.imageTaskMode, 'remove-bg');
  assert.equal(calls[5].background, 'transparent');
  assert.equal(calls[5].output_format, 'png');
  assert.match(calls[5].prompt, /智能抠图去背景|Remove Background/);

  // relight
  const relightOut = await executeImageMode(
    '日落暖光',
    [srcDataUrl],
    { model: 'default::gpt-image-2', imageTaskMode: 'relight' },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(relightOut.meta.imageTaskMode, 'relight');
  assert.match(calls[6].prompt, /智能重打光|Relight/);
  assert.match(calls[6].prompt, /日落暖光/);
});

test('executeImageMode decompose supports Nano Banana 3 multi-layer single response and 1-layer fallback', async (t) => {
  const srcDataUrl = await makeDataUrl(8, 8, { r: 80, g: 80, b: 80, alpha: 1 });
  const l1 = (await makeSolidPng(8, 8, { r: 10, g: 10, b: 10, alpha: 1 })).toString('base64');
  const l2 = (await makeSolidPng(8, 8, { r: 20, g: 20, b: 20, alpha: 0.7 })).toString('base64');
  const l3 = (await makeSolidPng(8, 8, { r: 30, g: 30, b: 30, alpha: 0.7 })).toString('base64');
  const l4 = (await makeSolidPng(8, 8, { r: 40, g: 40, b: 40, alpha: 0.7 })).toString('base64');
  const requests = [];
  let mode = 'multi';

  const { baseUrl } = await startMockRelay(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json' });

    if (mode === 'multi') {
      res.end(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { inlineData: { mimeType: 'image/png', data: l1 } },
                  { inlineData: { mimeType: 'image/png', data: l2 } },
                  { inlineData: { mimeType: 'image/png', data: l3 } },
                  { inlineData: { mimeType: 'image/png', data: l4 } },
                ],
              },
            },
          ],
        }),
      );
      return;
    }

    // Fallback mode: pass 1 returns only foreground layer (l3), pass 2 returns background plate (l1)
    const isBgPass = !body.generationConfig?.imageConfig?.background;
    res.end(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: 'image/png', data: isBgPass ? l1 : l3 } }],
            },
          },
        ],
      }),
    );
  });

  const runtime = resolveRuntimeApiConfig(
    {},
    {
      configs: [
        {
          id: 'default',
          base: baseUrl,
          apiKey: 'test-key',
          projectModels: [
            {
              modelId: 'nano-banana-3',
              type: 'image',
              endpointMode: 'category',
              endpointCategory: 'gemini-generate-content',
            },
          ],
        },
      ],
    },
    'default::nano-banana-3',
  );

  // Case 1: single response returns all 4 layers
  const multiOut = await executeImageMode(
    '拆分海报元素',
    [srcDataUrl],
    { model: 'default::nano-banana-3', imageTaskMode: 'decompose', layerCount: 4 },
    runtime,
    {},
    () => {},
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].generationConfig.imageConfig.background, 'TRANSPARENT');
  assert.equal(multiOut.result.length, 4);
  assert.deepEqual(multiOut.result, [
    `data:image/png;base64,${l1}`,
    `data:image/png;base64,${l2}`,
    `data:image/png;base64,${l3}`,
    `data:image/png;base64,${l4}`,
  ]);
  assert.equal(multiOut.meta.imageTaskMode, 'decompose');
  assert.deepEqual(multiOut.meta.layerLabels, ['背景层', '中景层', '主体层', '前景与文字层']);

  // Case 2: fallback when Nano Banana returns only 1 image in pass 1
  mode = 'single-fallback';
  requests.length = 0;
  const fallbackOut = await executeImageMode(
    '',
    [srcDataUrl],
    { model: 'default::nano-banana-3', imageTaskMode: 'decompose', layerCount: 4 },
    runtime,
    {},
    () => {},
  );
  assert.equal(requests.length, 2);
  assert.equal(requests[0].generationConfig.imageConfig.background, 'TRANSPARENT');
  assert.equal(requests[1].generationConfig.imageConfig?.background, undefined);
  assert.deepEqual(fallbackOut.result, [`data:image/png;base64,${l1}`, `data:image/png;base64,${l3}`]);
  assert.deepEqual(fallbackOut.meta.layerLabels, ['背景层', '主体层']);
});

test('executeImageMode decompose executes clean multi-pass decomposition for GPT Image models', async (t) => {
  const srcDataUrl = await makeDataUrl(8, 8, { r: 80, g: 80, b: 80, alpha: 1 });
  const passImgs = [
    (await makeSolidPng(8, 8, { r: 100, g: 0, b: 0, alpha: 1 })).toString('base64'),
    (await makeSolidPng(8, 8, { r: 0, g: 100, b: 0, alpha: 0.9 })).toString('base64'),
    (await makeSolidPng(8, 8, { r: 0, g: 0, b: 100, alpha: 0.9 })).toString('base64'),
  ];
  const calls = [];
  const progress = [];

  const { baseUrl } = await startMockRelay(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const form = await new Response(raw, { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
    const index = calls.length;
    calls.push({
      background: form.get('background'),
      output_format: form.get('output_format'),
      prompt: form.get('prompt'),
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ b64_json: passImgs[index] }] }));
  });

  const runtime = resolveRuntimeApiConfig(
    {},
    {
      configs: [
        {
          id: 'default',
          base: baseUrl,
          apiKey: 'test-key',
          projectModels: [
            { modelId: 'gpt-image-2', type: 'image', endpointMode: 'category', endpointCategory: 'image' },
          ],
        },
      ],
    },
    'default::gpt-image-2',
  );

  const out = await executeImageMode(
    '包含标题文字',
    [srcDataUrl],
    { model: 'default::gpt-image-2', imageTaskMode: 'decompose', layerCount: 3 },
    runtime,
    {},
    (msg) => progress.push(msg),
  );

  assert.equal(calls.length, 3);
  assert.equal(calls[0].background, 'opaque');
  assert.equal(calls[1].background, 'transparent');
  assert.equal(calls[2].background, 'transparent');
  assert.equal(calls[0].output_format, 'png');
  assert.equal(calls[1].output_format, 'png');
  assert.equal(calls[2].output_format, 'png');
  assert.deepEqual(
    out.result,
    passImgs.map((b64) => `data:image/png;base64,${b64}`),
  );
  assert.equal(out.meta.imageTaskMode, 'decompose');
  assert.deepEqual(out.meta.layerLabels, ['背景层', '主体层', '前景元素层']);
  assert.match(progress.join('\n'), /图层拆分 \[1\/3\]/);
  assert.match(progress.join('\n'), /图层拆分 \[2\/3\]/);
  assert.match(progress.join('\n'), /图层拆分 \[3\/3\]/);
});

test('POST /api/images/extract-control extracts all 5 control maps and validates inputs', async (t) => {
  const { server, baseUrl, restoreEnv } = await createTestServer('extract-control');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    restoreEnv();
  });

  // Build a multi-color geometric scene (120x90) with clear subject silhouette & edges on a uniform border
  const svgScene = [
    '<svg width="120" height="90" viewBox="0 0 120 90" xmlns="http://www.w3.org/2000/svg">',
    '<rect width="120" height="90" fill="#1E293B" />',
    '<rect x="18" y="14" width="38" height="32" fill="#EF4444" />',
    '<rect x="64" y="14" width="38" height="32" fill="#10B981" />',
    '<rect x="18" y="50" width="38" height="28" fill="#F59E0B" />',
    '<circle cx="83" cy="64" r="15" fill="#3B82F6" stroke="#FFFFFF" stroke-width="3" />',
    '</svg>',
  ].join('');
  const sceneBuf = await sharp(Buffer.from(svgScene, 'utf8')).png().toBuffer();
  const sceneDataUrl = `data:image/png;base64,${sceneBuf.toString('base64')}`;

  // 1. lineart (default black-on-white + inverted white-on-black)
  const lineartRes = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: sceneDataUrl, kind: 'lineart', strength: 60 }),
  });
  assert.equal(lineartRes.status, 200, JSON.stringify(lineartRes.body));
  assertEnvelopeShape(lineartRes.body);
  assert.equal(lineartRes.body.data.kind, 'lineart');
  assert.equal(lineartRes.body.data.width, 120);
  assert.equal(lineartRes.body.data.height, 90);
  assert.match(lineartRes.body.data.image, /^\/api\/files\/.+\.png$/);

  const lineartResp = await fetch(`${baseUrl}${lineartRes.body.data.image}`);
  assert.equal(lineartResp.status, 200);
  const lineartRaw = await sharp(Buffer.from(await lineartResp.arrayBuffer()))
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(lineartRaw.info.width, 120);
  assert.equal(lineartRaw.info.height, 90);
  // Corner (flat background) should be near white (255), while edges contain dark ink pixels (< 120)
  assert.ok(lineartRaw.data[0] >= 230, `expected bright lineart background, got ${lineartRaw.data[0]}`);
  let darkLinePixels = 0;
  for (let i = 0; i < lineartRaw.data.length; i += lineartRaw.info.channels) {
    if (lineartRaw.data[i] < 120) darkLinePixels += 1;
  }
  assert.ok(darkLinePixels > 50, `expected visible dark lineart strokes, got ${darkLinePixels}`);

  const lineartInverted = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: sceneDataUrl, kind: 'lineart', invert: true }),
  });
  assert.equal(lineartInverted.status, 200, JSON.stringify(lineartInverted.body));
  const invBuf = Buffer.from(await (await fetch(`${baseUrl}${lineartInverted.body.data.image}`)).arrayBuffer());
  const invRaw = await sharp(invBuf).raw().toBuffer({ resolveWithObject: true });
  assert.ok(invRaw.data[0] <= 25, `expected dark inverted lineart background, got ${invRaw.data[0]}`);

  // 2. canny (crisp white edges on pure black background)
  const cannyRes = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: sceneDataUrl, kind: 'canny', strength: 55 }),
  });
  assert.equal(cannyRes.status, 200, JSON.stringify(cannyRes.body));
  assert.equal(cannyRes.body.data.kind, 'canny');
  assert.equal(cannyRes.body.data.width, 120);
  assert.equal(cannyRes.body.data.height, 90);
  const cannyBuf = Buffer.from(await (await fetch(`${baseUrl}${cannyRes.body.data.image}`)).arrayBuffer());
  const cannyRaw = await sharp(cannyBuf).raw().toBuffer({ resolveWithObject: true });
  let whiteEdgeCount = 0;
  let blackBgCount = 0;
  for (let i = 0; i < cannyRaw.data.length; i += cannyRaw.info.channels) {
    const v = cannyRaw.data[i];
    if (v === 255) whiteEdgeCount += 1;
    else if (v === 0) blackBgCount += 1;
  }
  assert.ok(whiteEdgeCount > 40, `expected crisp Canny white edges, got ${whiteEdgeCount}`);
  assert.ok(blackBgCount > whiteEdgeCount, 'expected mostly black background for Canny edges');

  // 3. depth (grayscale pseudo-depth map with stretched dynamic range)
  const depthRes = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: sceneDataUrl, kind: 'depth', strength: 50 }),
  });
  assert.equal(depthRes.status, 200, JSON.stringify(depthRes.body));
  assert.equal(depthRes.body.data.kind, 'depth');
  assert.equal(depthRes.body.data.width, 120);
  assert.equal(depthRes.body.data.height, 90);
  const depthBuf = Buffer.from(await (await fetch(`${baseUrl}${depthRes.body.data.image}`)).arrayBuffer());
  const depthRaw = await sharp(depthBuf).raw().toBuffer({ resolveWithObject: true });
  let minDepth = 255;
  let maxDepth = 0;
  for (let i = 0; i < depthRaw.data.length; i += depthRaw.info.channels) {
    const v = depthRaw.data[i];
    if (v < minDepth) minDepth = v;
    if (v > maxDepth) maxDepth = v;
  }
  assert.ok(maxDepth - minDepth >= 180, `expected stretched depth range, got ${minDepth}..${maxDepth}`);

  // 4. pose-guide (bright silhouette & contour guide on dark background)
  const poseRes = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: sceneDataUrl, kind: 'pose-guide', strength: 60 }),
  });
  assert.equal(poseRes.status, 200, JSON.stringify(poseRes.body));
  assert.equal(poseRes.body.data.kind, 'pose-guide');
  assert.equal(poseRes.body.data.width, 120);
  assert.equal(poseRes.body.data.height, 90);
  const poseBuf = Buffer.from(await (await fetch(`${baseUrl}${poseRes.body.data.image}`)).arrayBuffer());
  const poseRaw = await sharp(poseBuf).raw().toBuffer({ resolveWithObject: true });
  assert.ok(poseRaw.data[0] < 40, `expected dark backdrop for pose-guide, got ${poseRaw.data[0]}`);
  let brightContourPixels = 0;
  for (let i = 0; i < poseRaw.data.length; i += poseRaw.info.channels) {
    if (poseRaw.data[i + 1] > 160 || poseRaw.data[i + 2] > 180) brightContourPixels += 1;
  }
  assert.ok(brightContourPixels > 40, `expected bright pose-guide contours, got ${brightContourPixels}`);

  // 5. palette (K-Means++ swatch card 1200x420 PNG + dominant colors array)
  const paletteRes = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: sceneDataUrl, kind: 'palette', colorCount: 6, format: 'png' }),
  });
  assert.equal(paletteRes.status, 200, JSON.stringify(paletteRes.body));
  assertEnvelopeShape(paletteRes.body);
  assert.equal(paletteRes.body.data.kind, 'palette');
  assert.equal(paletteRes.body.data.width, 1200);
  assert.equal(paletteRes.body.data.height, 420);
  assert.match(paletteRes.body.data.image, /^\/api\/files\/.+\.png$/);
  assert.ok(Array.isArray(paletteRes.body.data.colors));
  assert.ok(paletteRes.body.data.colors.length >= 4, `expected >= 4 colors, got ${paletteRes.body.data.colors.length}`);
  let ratioSum = 0;
  for (const entry of paletteRes.body.data.colors) {
    assert.match(entry.hex, /^#[0-9A-F]{6}$/);
    assert.ok(entry.ratio > 0 && entry.ratio <= 1);
    ratioSum += entry.ratio;
  }
  assert.ok(Math.abs(ratioSum - 1) < 0.02, `expected color ratios to sum near 1, got ${ratioSum}`);

  const cardResp = await fetch(`${baseUrl}${paletteRes.body.data.image}`);
  assert.equal(cardResp.status, 200);
  const cardMeta = await sharp(Buffer.from(await cardResp.arrayBuffer())).metadata();
  assert.equal(cardMeta.width, 1200);
  assert.equal(cardMeta.height, 420);

  // Validation 400 checks
  const invalidKind = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: sceneDataUrl, kind: 'unknown-kind' }),
  });
  assert.equal(invalidKind.status, 400);
  assertEnvelopeShape(invalidKind.body);

  const invalidStrength = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: sceneDataUrl, kind: 'canny', strength: 150 }),
  });
  assert.equal(invalidStrength.status, 400);
  assertEnvelopeShape(invalidStrength.body);

  const invalidColorCount = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: sceneDataUrl, kind: 'palette', colorCount: 2 }),
  });
  assert.equal(invalidColorCount.status, 400);
  assertEnvelopeShape(invalidColorCount.body);

  const traversal = await requestJson(baseUrl, '/api/images/extract-control', {
    method: 'POST',
    body: JSON.stringify({ image: '/api/files/../../etc/passwd', kind: 'lineart' }),
  });
  assert.equal(traversal.status, 400);
  assertEnvelopeShape(traversal.body);
});

test('Advanced AI image modes normalize, validate, and compose structured prompts', async (t) => {
  // Normalization + capabilities schema checks
  const multiViewNorm = normalizeImageGenerationRequest({
    prompt: '机甲角色设定',
    imageTaskMode: 'multi-view',
    multiViewPreset: 'turnaround',
  });
  assert.equal(multiViewNorm.imageTaskMode, 'multi-view');
  assert.equal(multiViewNorm.multiViewPreset, 'turnaround');

  const sceneSwapNorm = normalizeImageGenerationRequest({
    prompt: '高端护肤品',
    imageTaskMode: 'scene-swap',
    sceneSwapMode: 'virtual-tryon',
  });
  assert.equal(sceneSwapNorm.imageTaskMode, 'scene-swap');
  assert.equal(sceneSwapNorm.sceneSwapMode, 'virtual-tryon');

  const faceEditNorm = normalizeImageGenerationRequest({
    prompt: '更自然一点',
    imageTaskMode: 'face-edit',
    faceEditMode: 'expression',
    expressionPreset: 'smile',
  });
  assert.equal(faceEditNorm.imageTaskMode, 'face-edit');
  assert.equal(faceEditNorm.faceEditMode, 'expression');
  assert.equal(faceEditNorm.expressionPreset, 'smile');

  const relightNorm = normalizeImageGenerationRequest({
    prompt: '胶片人像',
    imageTaskMode: 'relight',
    relightConfig: {
      azimuth: 180,
      elevation: 35,
      colorTemp: 3200,
      intensity: 85,
      preset: 'rim',
    },
  });
  assert.equal(relightNorm.imageTaskMode, 'relight');
  assert.deepEqual(relightNorm.relightConfig, {
    azimuth: 180,
    elevation: 35,
    colorTemp: 3200,
    intensity: 85,
    preset: 'rim',
  });

  const schemaValidated = validateImageBody({
    prompt: '测试高级模式',
    imageTaskMode: 'relight',
    multiViewPreset: 'multi-angle',
    sceneSwapMode: 'ecommerce-studio',
    faceEditMode: 'face-swap',
    expressionPreset: 'look-camera',
    relightConfig: {
      azimuth: 90,
      elevation: 20,
      colorTemp: 6800,
      intensity: 65,
      preset: 'neon-dual',
    },
  });
  assert.equal(schemaValidated.imageTaskMode, 'relight');
  assert.equal(schemaValidated.multiViewPreset, 'multi-angle');
  assert.equal(schemaValidated.sceneSwapMode, 'ecommerce-studio');
  assert.equal(schemaValidated.faceEditMode, 'face-swap');
  assert.equal(schemaValidated.expressionPreset, 'look-camera');
  assert.deepEqual(schemaValidated.relightConfig, {
    azimuth: 90,
    elevation: 20,
    colorTemp: 6800,
    intensity: 65,
    preset: 'neon-dual',
  });

  assert.throws(
    () =>
      normalizeImageGenerationRequest({
        prompt: 'invalid',
        imageTaskMode: 'relight',
        relightConfig: { intensity: 150 },
      }),
    /intensity/,
  );

  // Direct prompt builder checks
  const threeViewPrompt = buildImageTaskPrompt('multi-view', '科幻宇航员', { multiViewPreset: 'three-view' });
  assert.match(threeViewPrompt, /三视图|Three-View/);
  assert.match(threeViewPrompt, /科幻宇航员/);

  const turnaroundPrompt = buildImageTaskPrompt('multi-view', '', { multiViewPreset: 'turnaround' });
  assert.match(turnaroundPrompt, /四视角转面|Turnaround/);

  const multiAnglePrompt = buildImageTaskPrompt('multi-view', '', { multiViewPreset: 'multi-angle' });
  assert.match(multiAnglePrompt, /2×2|Multi-Angle/);

  const replaceBgPrompt = buildImageTaskPrompt('scene-swap', '巴黎街头夕阳', { sceneSwapMode: 'replace-bg' });
  assert.match(replaceBgPrompt, /场景与背景替换|Background Swap/);
  assert.match(replaceBgPrompt, /巴黎街头夕阳/);

  const ecommercePrompt = buildImageTaskPrompt('scene-swap', '大理石台面', { sceneSwapMode: 'ecommerce-studio' });
  assert.match(ecommercePrompt, /商业电商棚拍|E-Commerce Studio/);
  assert.match(ecommercePrompt, /softbox/i);

  const tryonPrompt = buildImageTaskPrompt('scene-swap', '', { sceneSwapMode: 'virtual-tryon' });
  assert.match(tryonPrompt, /虚拟试穿|Virtual Try-On/);
  assert.match(tryonPrompt, /参考图1/);
  assert.match(tryonPrompt, /参考图2/);

  const faceSwapPrompt = buildImageTaskPrompt('face-edit', '', { faceEditMode: 'face-swap' });
  assert.match(faceSwapPrompt, /人脸身份替换|Identity Face Swap/);
  assert.match(faceSwapPrompt, /参考图2/);

  const exprPrompt = buildImageTaskPrompt('face-edit', '嘴角更柔和', {
    faceEditMode: 'expression',
    expressionPreset: 'side-glance',
  });
  assert.match(exprPrompt, /微表情与视线调整|Expression & Gaze/);
  assert.match(exprPrompt, /side glance|侧目/);
  assert.match(exprPrompt, /嘴角更柔和/);

  const relightPrompt = buildImageTaskPrompt('relight', '电影感', {
    relightConfig: {
      azimuth: 270,
      elevation: 45,
      colorTemp: 3000,
      intensity: 80,
      preset: 'rembrandt',
    },
  });
  assert.match(relightPrompt, /伦勃朗|Rembrandt/);
  assert.match(relightPrompt, /左侧主光|left-side/);
  assert.match(relightPrompt, /高位斜射|high-angle/);
  assert.match(relightPrompt, /3000K/);
  assert.match(relightPrompt, /80%/);
  assert.match(relightPrompt, /电影感/);

  // End-to-end executeImageMode verification with mock relay
  const ref1 = await makeDataUrl(8, 8, { r: 200, g: 120, b: 80, alpha: 1 });
  const ref2 = await makeDataUrl(8, 8, { r: 40, g: 160, b: 220, alpha: 1 });
  const outPng = (await makeSolidPng(8, 8, { r: 60, g: 60, b: 60, alpha: 1 })).toString('base64');
  const capturedPrompts = [];

  const { baseUrl } = await startMockRelay(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const form = await new Response(raw, { headers: { 'Content-Type': req.headers['content-type'] || '' } }).formData();
    capturedPrompts.push(String(form.get('prompt') || ''));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ b64_json: outPng }] }));
  });

  const makeRuntime = () =>
    resolveRuntimeApiConfig(
      {},
      {
        configs: [
          {
            id: 'default',
            base: baseUrl,
            apiKey: 'test-key',
            projectModels: [
              { modelId: 'gpt-image-2', type: 'image', endpointMode: 'category', endpointCategory: 'image' },
            ],
          },
        ],
      },
      'default::gpt-image-2',
    );

  const mvOut = await executeImageMode(
    '',
    [ref1],
    { model: 'default::gpt-image-2', imageTaskMode: 'multi-view', multiViewPreset: 'three-view' },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(mvOut.meta.imageTaskMode, 'multi-view');
  assert.match(capturedPrompts[0], /三视图|Three-View/);

  const tryonOut = await executeImageMode(
    '保留自然折痕',
    [ref1, ref2],
    { model: 'default::gpt-image-2', imageTaskMode: 'scene-swap', sceneSwapMode: 'virtual-tryon' },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(tryonOut.meta.imageTaskMode, 'scene-swap');
  assert.match(capturedPrompts[1], /虚拟试穿|Virtual Try-On/);
  assert.match(capturedPrompts[1], /保留自然折痕/);

  const faceOut = await executeImageMode(
    '',
    [ref1, ref2],
    { model: 'default::gpt-image-2', imageTaskMode: 'face-edit', faceEditMode: 'face-swap' },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(faceOut.meta.imageTaskMode, 'face-edit');
  assert.match(capturedPrompts[2], /人脸身份替换|Identity Face Swap/);

  const relightOut = await executeImageMode(
    '柔和肤色',
    [ref1],
    {
      model: 'default::gpt-image-2',
      imageTaskMode: 'relight',
      relightConfig: { azimuth: 180, elevation: 10, colorTemp: 7200, intensity: 75, preset: 'golden-hour' },
    },
    makeRuntime(),
    {},
    () => {},
  );
  assert.equal(relightOut.meta.imageTaskMode, 'relight');
  assert.match(capturedPrompts[3], /黄金时刻|Golden-hour/);
  assert.match(capturedPrompts[3], /180°/);
  assert.match(capturedPrompts[3], /7200K/);
  assert.match(capturedPrompts[3], /柔和肤色/);
});
