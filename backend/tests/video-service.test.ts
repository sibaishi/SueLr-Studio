// @ts-nocheck

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { collectInputs } from '../src/engine/executor-helpers.ts';
import { execute as executeAi } from '../src/engine/nodes/ai/index.ts';
import {
  executeVideoGeneration,
  pollVideoTask,
  submitVideoGeneration,
  waitForVideoTask,
} from '../src/platform/ai/video-service.ts';
import { ensureStorageDirectories, STORAGE_PATHS } from '../src/platform/storage/index.ts';

function withTempStorage() {
  const previous = process.env.APP_CONFIG_DIR;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suelr-video-service-'));
  process.env.APP_CONFIG_DIR = root;
  ensureStorageDirectories();
  return () => {
    if (previous === undefined) {
      delete process.env.APP_CONFIG_DIR;
    } else {
      process.env.APP_CONFIG_DIR = previous;
    }
    fs.rmSync(root, { recursive: true, force: true });
  };
}

function createRuntime(overrides = {}) {
  return {
    apiKey: 'demo-key',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    providerConfig: {
      authType: 'bearer',
      videoEndpoint: '/v1/video/generations',
      ...overrides.providerConfig,
    },
    projectModels: [
      {
        id: 'doubao-seedance-2-0-260128',
        modelId: 'doubao-seedance-2-0-260128',
        type: 'video',
        enabled: true,
        endpointMode: 'category',
        endpointCategory: 'video',
        configured: true,
      },
    ],
    ...overrides,
  };
}

test('submitVideoGeneration uses Ark contents generation tasks endpoint and payload', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  let requestBody = null;
  const progress = [];

  globalThis.fetch = async (url, options = {}) => {
    requestUrl = String(url);
    requestBody = JSON.parse(String(options.body));

    return new Response(
      JSON.stringify({
        id: 'cgt-test-123',
        object: 'content_generation.task',
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );
  };

  try {
    const runtime = createRuntime();
    const result = await submitVideoGeneration({
      ...runtime,
      model: 'doubao - seedance - 2 - 0 - 260128',
      prompt: 'a cinematic sunrise',
      duration: '10',
      aspect_ratio: '16:9',
      image_url: 'data:image/png;base64,YWJj',
      sendProgress: (message) => progress.push(message),
    });

    assert.equal(requestUrl, 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks');
    assert.equal(result.mode, 'poll');
    assert.equal(result.taskId, 'cgt-test-123');
    assert.equal(result.endpoint, '/contents/generations/tasks');
    assert.match(progress.join('\n'), /taskId=cgt-test-123/);
    assert.equal(requestBody.model, 'doubao-seedance-2-0-260128');
    assert.equal(requestBody.prompt, undefined);
    assert.equal(requestBody.aspect_ratio, undefined);
    assert.equal(requestBody.ratio, '16:9');
    assert.equal(requestBody.duration, 10);
    assert.equal(typeof requestBody.duration, 'number');
    assert.equal(Object.hasOwn(requestBody, 'resolution'), false);
    assert.deepEqual(requestBody.content, [
      { type: 'text', text: 'a cinematic sunrise' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,YWJj' } },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('video generation progress messages remain readable Chinese UTF-8', async () => {
  const originalFetch = globalThis.fetch;
  const progress = [];
  const stages = [];
  let pollCount = 0;

  globalThis.fetch = async (url, options = {}) => {
    if ((options.method || 'GET') === 'POST') {
      return new Response(
        JSON.stringify({
          id: 'cgt-test-progress',
          object: 'content_generation.task',
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    }

    pollCount += 1;
    return new Response(
      JSON.stringify(
        pollCount === 1
          ? {
              status: 'processing',
              progress: 0.25,
            }
          : {
              status: 'succeeded',
              content: {
                video_url: 'https://example.com/result.mp4',
              },
            },
      ),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );
  };

  try {
    const runtime = createRuntime();
    const task = await submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-2-0-260128',
      prompt: 'a cinematic sunrise',
      duration: 10,
      aspect_ratio: '16:9',
      sendProgress: (message, data) => {
        progress.push(message);
        if (data?.nodeProgress) stages.push(data.nodeProgress);
      },
    });

    assert.equal(task.mode, 'poll');
    const videoUrl = await waitForVideoTask({
      baseUrl: runtime.baseUrl,
      apiKey: runtime.apiKey,
      providerConfig: runtime.providerConfig,
      taskId: task.taskId,
      endpoint: task.endpoint,
      sendProgress: (message, data) => {
        progress.push(message);
        if (data?.nodeProgress) stages.push(data.nodeProgress);
      },
    });

    assert.equal(videoUrl, 'https://example.com/result.mp4');
    assert.deepEqual(progress.slice(0, 4), [
      '调用视频生成接口: /contents/generations/tasks; model=doubao-seedance-2-0-260128',
      '视频生成任务已提交: taskId=cgt-test-progress; endpoint=/contents/generations/tasks',
      '正在等待视频生成... (5s)',
      '视频生成进度: 25%',
    ]);
    assert.deepEqual(stages.slice(0, 3), [
      { phase: 'submitting' },
      { phase: 'waiting' },
      { phase: 'generating', percent: 25 },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('pollVideoTask uses Ark task status endpoint even when provider config has legacy video endpoint', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';

  globalThis.fetch = async (url) => {
    requestUrl = String(url);
    return new Response(
      JSON.stringify({
        status: 'succeeded',
        content: {
          video_url: 'https://example.com/result.mp4',
        },
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );
  };

  try {
    const runtime = createRuntime();
    const result = await pollVideoTask({
      baseUrl: runtime.baseUrl,
      apiKey: runtime.apiKey,
      providerConfig: runtime.providerConfig,
      taskId: 'cgt-test-123',
    });

    assert.equal(requestUrl, 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/cgt-test-123');
    assert.equal(result.status, 'succeeded');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('executeVideoGeneration prefers playable media url over provider result_url status endpoints', async () => {
  const cleanupStorage = withTempStorage();
  const originalFetch = globalThis.fetch;
  const requests = [];

  globalThis.fetch = async (url, options = {}) => {
    requests.push(String(url));

    if (String(url).includes('/v1/video/generations')) {
      if ((options.method || 'GET') === 'POST') {
        return new Response(JSON.stringify({ id: 'task-provider-shape' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response(
        JSON.stringify({
          data: {
            status: 'SUCCESS',
            result_url: 'https://example.com/task/result',
            data: {
              status: 'completed',
              metadata: {
                url: 'https://93.184.216.34/final.mp4',
              },
            },
          },
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    }

    if (String(url) === 'https://93.184.216.34/final.mp4') {
      return new Response(Buffer.from('0000ftypisom'), {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
      });
    }

    if (String(url) === 'https://example.com/task/result') {
      return new Response(JSON.stringify({ error: 'should not be used' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const runtime = createRuntime({
      baseUrl: 'https://example.com',
      providerConfig: {
        authType: 'bearer',
        videoEndpoint: '/v1/video/generations',
      },
    });

    const result = await executeVideoGeneration(
      {
        model: 'doubao-seedance-2-0-260128',
        prompt: 'a cinematic sunrise',
        duration: 5,
        aspect_ratio: '16:9',
      },
      runtime,
    );

    assert.match(result.video, /^\/api\/outputs\/videos\/.+\.mp4$/);
    assert.equal(requests.includes('https://93.184.216.34/final.mp4'), true);
    assert.equal(requests.includes('https://example.com/task/result'), false);
  } finally {
    globalThis.fetch = originalFetch;
    cleanupStorage();
  }
});

test('submitVideoGeneration omits image role for Seedance 1.0 first-frame i2v', async () => {
  const originalFetch = globalThis.fetch;
  let requestBody = null;

  globalThis.fetch = async (_url, options = {}) => {
    requestBody = JSON.parse(String(options.body));
    return new Response(JSON.stringify({ id: 'cgt-test-i2v' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const runtime = createRuntime({
      projectModels: [
        {
          id: 'doubao-seedance-1-0-lite-i2v-250428',
          modelId: 'doubao-seedance-1-0-lite-i2v-250428',
          type: 'video',
          enabled: true,
          endpointMode: 'custom',
          customEndpoint: '/contents/generations/tasks',
          configured: true,
        },
      ],
    });
    await submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-1-0-lite-i2v-250428',
      prompt: 'a running cat',
      duration: 5,
      aspect_ratio: '16:9',
      image_url: 'data:image/jpeg;base64,YWJj',
    });

    assert.deepEqual(requestBody.content, [
      { type: 'text', text: 'a running cat' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,YWJj' } },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('submitVideoGeneration preserves automatic Seedance duration sentinel', async () => {
  const originalFetch = globalThis.fetch;
  let requestBody = null;

  globalThis.fetch = async (_url, options = {}) => {
    requestBody = JSON.parse(String(options.body));
    return new Response(JSON.stringify({ id: 'cgt-test-auto-duration' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const runtime = createRuntime();
    await submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-2-0-260128',
      prompt: 'a cinematic sunrise',
      duration: -1,
      aspect_ratio: '16:9',
    });

    assert.equal(requestBody.duration, -1);
    assert.equal(typeof requestBody.duration, 'number');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('executeVideoGeneration stores synchronous video results under generated videos directory', async () => {
  const cleanupStorage = withTempStorage();
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        id: 'synchronous-video-id',
        video_url: 'data:video/mp4;base64,MDAwMGZ0eXBpc29t',
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );

  try {
    const runtime = createRuntime({
      baseUrl: 'https://example.com',
      providerConfig: {
        authType: 'bearer',
        videoEndpoint: '/v1/video/generations',
      },
    });

    const result = await executeVideoGeneration(
      {
        model: 'doubao-seedance-2-0-260128',
        prompt: 'a cinematic sunrise',
        duration: 5,
        aspect_ratio: '16:9',
      },
      runtime,
    );

    assert.match(result.video, /^\/api\/outputs\/videos\/.+\.mp4$/);
    const relativePath = result.video.replace('/api/outputs/', '');
    assert.equal(fs.readFileSync(path.join(STORAGE_PATHS.generatedDir, relativePath), 'utf8'), '0000ftypisom');
  } finally {
    globalThis.fetch = originalFetch;
    cleanupStorage();
  }
});

test('executeVideoGeneration can leave generated video data unpersisted for workflow output nodes', async () => {
  const cleanupStorage = withTempStorage();
  const originalFetch = globalThis.fetch;

  let requestBody = null;
  globalThis.fetch = async (_url, options) => {
    requestBody = JSON.parse(String(options.body));
    return new Response(JSON.stringify({ video_url: 'data:video/mp4;base64,MDAwMGZ0eXBpc29t' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const runtime = createRuntime({
      baseUrl: 'https://example.com',
      providerConfig: {
        authType: 'bearer',
        videoEndpoint: '/v1/video/generations',
      },
      persistGeneratedOutputs: false,
    });

    const result = await executeVideoGeneration(
      {
        model: 'doubao-seedance-2-0-260128',
        prompt: 'a cinematic sunrise',
        duration: 5,
        aspect_ratio: '16:9',
      },
      runtime,
    );

    assert.equal(requestBody.prompt, 'a cinematic sunrise');
    assert.equal(Object.hasOwn(requestBody, 'resolution'), false);
    assert.equal(result.video, 'data:video/mp4;base64,MDAwMGZ0eXBpc29t');
    const videosDir = path.join(STORAGE_PATHS.generatedDir, 'videos');
    assert.equal(fs.existsSync(videosDir) ? fs.readdirSync(videosDir).length : 0, 0);
  } finally {
    globalThis.fetch = originalFetch;
    cleanupStorage();
  }
});

test('video submit and polling errors describe the failed phase without echoing upstream content', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('private upstream diagnostic', { status: 400 }));
  const runtime = createRuntime({ baseUrl: 'http://127.0.0.1:3000/v1' });

  for (const [call, phase] of [
    [
      () => submitVideoGeneration({ ...runtime, model: 'doubao-seedance-2-0-260128', prompt: 'test' }),
      '提交视频生成任务',
    ],
    [() => pollVideoTask({ ...runtime, taskId: 'test-task' }), '查询视频生成状态'],
  ]) {
    await assert.rejects(call, (error) => {
      assert.match(error.message, new RegExp(phase));
      assert.match(error.message, /HTTP 400/);
      assert.doesNotMatch(error.message, /private upstream diagnostic/);
      return true;
    });
  }
});

test('video workflow downloads a signed relative provider file and rejects a non-video response', async (t) => {
  const baseUrl = 'https://93.184.216.34/v1';
  const filePath = '/v1/videos/test-video/file?exp=123&sig=a%2Bb';
  const videoBytes = Buffer.from('0000ftypisom');
  let returnVideo = true;
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const requestUrl = String(url);
    if (options.method === 'POST') {
      assert.equal(requestUrl, `${baseUrl}/video/generations`);
      return Response.json({ id: 'test-task' });
    }
    if (requestUrl === `${baseUrl}/video/generations/test-task`) {
      return Response.json({
        data: {
          status: 'SUCCESS',
          result_url: '/v1/video/generations/test-task',
          data: { metadata: { url: filePath } },
        },
      });
    }
    assert.equal(requestUrl, `https://93.184.216.34${filePath}`);
    assert.equal(options.headers, undefined);
    return returnVideo
      ? new Response(videoBytes, { headers: { 'content-type': 'application/octet-stream' } })
      : Response.json({ error: 'not a file' });
  });

  const runtime = createRuntime({ baseUrl, persistGeneratedOutputs: false });
  const request = { model: 'doubao-seedance-2-0-260128', prompt: 'test video' };
  assert.deepEqual(await executeVideoGeneration(request, runtime), {
    video: `data:video/mp4;base64,${videoBytes.toString('base64')}`,
  });
  returnVideo = false;
  await assert.rejects(executeVideoGeneration(request, runtime), { code: 'VIDEO_RESULT_INVALID' });
});

test('video workflow refreshes an expired result link without submitting a second task', async (t) => {
  const baseUrl = 'https://93.184.216.34/v1';
  let submits = 0;
  let polls = 0;
  const videoBytes = Buffer.from('0000ftypisom');
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    if (options.method === 'POST') {
      submits++;
      return Response.json({ id: 'test-task' });
    }
    if (String(url) === `${baseUrl}/video/generations/test-task`) {
      polls++;
      return Response.json({ status: 'SUCCESS', video_url: `${baseUrl}/video-${polls}.mp4` });
    }
    if (String(url) === `${baseUrl}/video-1.mp4`) return new Response('', { status: 403 });
    assert.equal(String(url), `${baseUrl}/video-2.mp4`);
    return new Response(videoBytes, { headers: { 'content-type': 'video/mp4' } });
  });

  const runtime = createRuntime({ baseUrl, persistGeneratedOutputs: false });
  const result = await executeVideoGeneration({ model: 'doubao-seedance-2-0-260128', prompt: 'video' }, runtime);
  assert.match(result.video, /^data:video\/mp4;base64,/);
  assert.equal(submits, 1);
  assert.equal(polls, 2);
});

test('submitVideoGeneration forwards Seedance 2.0 controls to the Ark task payload', async () => {
  const originalFetch = globalThis.fetch;
  let requestBody = null;

  globalThis.fetch = async (_url, options = {}) => {
    requestBody = JSON.parse(String(options.body));
    return Response.json({ id: 'cgt-controls' });
  };

  try {
    await submitVideoGeneration({
      ...createRuntime(),
      model: 'doubao-seedance-2-0-260128',
      prompt: 'a coffee commercial',
      duration: 8,
      aspect_ratio: '21:9',
      resolution: '1080p',
      watermark: false,
      generate_audio: true,
    });

    assert.equal(requestBody.duration, 8);
    assert.equal(requestBody.ratio, '21:9');
    assert.equal(requestBody.resolution, '1080p');
    assert.equal(requestBody.watermark, false);
    assert.equal(requestBody.generate_audio, true);
    assert.equal(Object.hasOwn(requestBody, 'seed'), false);
    assert.equal(Object.hasOwn(requestBody, 'camera_fixed'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('workflow sends both local Seedance frames in order through the New API video endpoint', async (t) => {
  t.after(withTempStorage());
  const model = 'seedance2.5（满血版）';
  const generationRecords = new Map();
  const runtime = createRuntime({
    baseUrl: 'https://example.com/v1',
    projectModels: [{ modelId: model, type: 'video' }],
    generationRecords,
  });
  const urls = ['last.jpg', 'first.jpg'].map((name) => {
    fs.writeFileSync(path.join(STORAGE_PATHS.uploadsDir, name), name);
    return `/api/files/${name}`;
  });
  const node = {
    id: 'ai',
    type: 'ai',
    data: { mode: 'video', model, firstLastFrame: true, prompt: '镜头推进', duration: 8, videoResolution: '720p' },
  };
  const edge = { id: 'edge', source: 'io', sourceHandle: 'result', target: 'ai', targetHandle: 'input' };
  const inputs = collectInputs(node, [edge], { io: { result: urls } }, [node, { id: 'io', type: 'io' }]);
  const requests = [];
  const progress = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return Response.json({ video_url: 'data:video/mp4;base64,MDAwMGZ0eXBpc29t' });
  });
  await executeAi(node, inputs, runtime, (message) => progress.push(message));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://example.com/v1/video/generations');
  const { body } = requests[0];
  const images = ['last.jpg', 'first.jpg'].map(
    (name) => `data:image/jpeg;base64,${Buffer.from(name).toString('base64')}`,
  );
  assert.equal(body.prompt, node.data.prompt);
  assert.deepEqual(body.images, images);
  assert.deepEqual(body.metadata.content, [
    { type: 'image_url', image_url: { url: images[0] }, role: 'first_frame' },
    { type: 'image_url', image_url: { url: images[1] }, role: 'last_frame' },
  ]);
  assert.equal(body.metadata.ratio, 'adaptive');
  assert.equal(body.metadata.duration, 8);
  assert.equal(body.metadata.resolution, '720p');
  assert.equal(body.messages, undefined);
  assert.match(progress.join('\n'), /图片 2.*首帧.*尾帧/);
  assert.deepEqual(
    [...generationRecords.values()][0].references,
    urls.map((url) => ({ kind: 'image', url })),
  );
});

test('Seedance relay distinguishes one image, multiple references and text-only requests', async (t) => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({ id: 'relay-task' });
  });
  const runtime = createRuntime({ baseUrl: 'https://example.com' });
  const images = ['data:image/png;base64,YWJj', 'data:image/png;base64,ZGVm'];
  for (const image_urls of [[images[0]], images, []]) {
    await submitVideoGeneration({ ...runtime, model: runtime.projectModels[0].modelId, prompt: 'test', image_urls });
  }
  assert.deepEqual(bodies[0].images, images.slice(0, 1));
  assert.deepEqual(bodies[1].images, images);
  assert.deepEqual(
    bodies[1].metadata.content,
    images.map((url) => ({
      type: 'image_url',
      image_url: { url },
      role: 'reference_image',
    })),
  );
  assert.equal(bodies[2].images, undefined);
  assert.equal(bodies[2].metadata, undefined);
});

test('a missing workflow image stops video submission even without an @image mention', async (t) => {
  t.after(withTempStorage());
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ video_url: 'data:video/mp4;base64,MDAwMGZ0eXBpc29t' }),
  );
  const runtime = createRuntime({ persistGeneratedOutputs: false });
  const missing = '/api/files/missing.jpg';
  for (const media of [{ reference: [missing] }, { first_frame: 'data:image/png;base64,YWJj', last_frame: missing }]) {
    await assert.rejects(
      executeVideoGeneration({ model: runtime.projectModels[0].modelId, prompt: 'test', ...media }, runtime),
      /图片读取失败/,
    );
  }
  const node = {
    id: 'video',
    type: 'ai',
    data: {
      mode: 'video',
      model: runtime.projectModels[0].modelId,
      prompt: 'test',
      firstLastFrame: true,
    },
  };
  await assert.rejects(executeAi(node, { input: 'data:image/png;base64,YWJj' }, runtime), /首尾帧模式需要两张图片/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('a custom video endpoint keeps its flat image fields', async (t) => {
  const model = 'seedance2.5';
  const runtime = createRuntime({
    baseUrl: 'https://example.com',
    projectModels: [{ modelId: model, type: 'video', endpointMode: 'custom', customEndpoint: '/custom/tasks' }],
  });
  const image = 'data:image/png;base64,YWJj';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), 'https://example.com/custom/tasks');
    assert.deepEqual(JSON.parse(options.body), { model, prompt: 'test', image_url: image });
    return Response.json({ id: 'custom-task' });
  });
  await submitVideoGeneration({ ...runtime, model, prompt: 'test', image_url: image });
});

test('submitVideoGeneration maps first and last frames to Ark content roles', async () => {
  const originalFetch = globalThis.fetch;
  let requestBody = null;
  const firstFrame = 'data:image/png;base64,YWJj';
  const lastFrame = 'data:image/png;base64,ZGVm';

  globalThis.fetch = async (_url, options = {}) => {
    requestBody = JSON.parse(String(options.body));
    return Response.json({ id: 'cgt-first-last' });
  };

  try {
    await submitVideoGeneration({
      ...createRuntime(),
      model: 'doubao-seedance-2-0-260128',
      prompt: 'a sunrise over the sea',
      duration: 5,
      aspect_ratio: '16:9',
      first_frame: firstFrame,
      last_frame: lastFrame,
    });

    assert.deepEqual(requestBody.content, [
      { type: 'text', text: 'a sunrise over the sea' },
      { type: 'image_url', image_url: { url: firstFrame }, role: 'first_frame' },
      { type: 'image_url', image_url: { url: lastFrame }, role: 'last_frame' },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('executeVideoGeneration keeps reference image roles when messages are also built', async (t) => {
  const videoBytes = Buffer.from('0000ftypisom');
  let requestBody = null;
  t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
    requestBody = JSON.parse(String(options.body));
    return Response.json({ video_url: `data:video/mp4;base64,${videoBytes.toString('base64')}` });
  });

  const runtime = createRuntime({ persistGeneratedOutputs: false });
  await executeVideoGeneration(
    {
      model: 'doubao-seedance-2-0-260128',
      prompt: 'two references',
      reference: ['data:image/png;base64,YWJj', 'data:image/png;base64,ZGVm'],
      duration: 5,
      aspect_ratio: '16:9',
    },
    runtime,
  );

  assert.deepEqual(
    requestBody.content.filter((part) => part.type === 'image_url'),
    [
      { type: 'image_url', image_url: { url: 'data:image/png;base64,YWJj' }, role: 'reference_image' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,ZGVm' }, role: 'reference_image' },
    ],
  );
});

test('submitVideoGeneration keeps multiple reference audios for Seedance 2.0', async () => {
  const originalFetch = globalThis.fetch;
  let requestBody = null;

  globalThis.fetch = async (_url, options = {}) => {
    requestBody = JSON.parse(String(options.body));
    return Response.json({ id: 'cgt-audio-refs' });
  };

  try {
    await submitVideoGeneration({
      ...createRuntime(),
      model: 'doubao-seedance-2-0-260128',
      prompt: 'two audio references',
      duration: 5,
      input_audios: [
        { data: 'YXVkaW8x', format: 'mp3' },
        { data: 'YXVkaW8y', format: 'wav' },
      ],
    });

    const audios = requestBody.content.filter((part) => part.type === 'audio_url');
    assert.deepEqual(audios, [
      {
        type: 'audio_url',
        audio_url: { url: 'data:audio/mp3;base64,YXVkaW8x' },
        role: 'reference_audio',
      },
      {
        type: 'audio_url',
        audio_url: { url: 'data:audio/wav;base64,YXVkaW8y' },
        role: 'reference_audio',
      },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('video parameter validation rejects values outside model capabilities', async () => {
  const runtime = createRuntime({
    projectModels: [
      {
        id: 'doubao-seedance-1-0-lite-i2v-250428',
        modelId: 'doubao-seedance-1-0-lite-i2v-250428',
        type: 'video',
        enabled: true,
        endpointMode: 'custom',
        customEndpoint: '/contents/generations/tasks',
        configured: true,
      },
      {
        id: 'doubao-seedance-2-0-260128',
        modelId: 'doubao-seedance-2-0-260128',
        type: 'video',
        enabled: true,
        endpointMode: 'category',
        endpointCategory: 'video',
        configured: true,
      },
    ],
  });
  const lite = 'doubao-seedance-1-0-lite-i2v-250428';

  await assert.rejects(submitVideoGeneration({ ...runtime, model: lite, prompt: 'x', duration: 7 }), {
    code: 'VIDEO_PARAM_UNSUPPORTED',
  });
  await assert.rejects(
    submitVideoGeneration({ ...runtime, model: lite, prompt: 'x', duration: 5, resolution: '1080p' }),
    {
      code: 'VIDEO_PARAM_UNSUPPORTED',
    },
  );
  await assert.rejects(
    submitVideoGeneration({
      ...runtime,
      model: lite,
      prompt: 'x',
      duration: 5,
      first_frame: 'data:image/png;base64,YWJj',
    }),
    { code: 'VIDEO_PARAM_UNSUPPORTED' },
  );
  await assert.rejects(
    submitVideoGeneration({ ...runtime, model: 'doubao-seedance-2-0-260128', prompt: 'x', duration: 16 }),
    { code: 'VIDEO_PARAM_UNSUPPORTED' },
  );
  await assert.rejects(
    submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-2-0-260128',
      prompt: 'x',
      duration: 8,
      last_frame: 'data:image/png;base64,ZGVm',
    }),
    { code: 'VIDEO_PARAM_INVALID' },
  );
  await assert.rejects(
    submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-2-0-260128',
      prompt: 'x',
      duration: 8,
      input_audios: ['a', 'b', 'c', 'd'],
    }),
    { code: 'VIDEO_PARAM_UNSUPPORTED' },
  );
  await assert.rejects(
    submitVideoGeneration({
      ...runtime,
      model: lite,
      prompt: 'x',
      duration: 5,
      input_audio: 'data:audio/mpeg;base64,YWJj',
    }),
    { code: 'VIDEO_PARAM_UNSUPPORTED' },
  );
});

test('aborting a running Ark task asks the provider to cancel it', async (t) => {
  const controller = new AbortController();
  const requests = [];

  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    requests.push(`${options.method || 'GET'} ${String(url)}`);
    if ((options.method || 'GET') === 'POST') {
      controller.abort();
      return Response.json({ id: 'task-abort' });
    }
    return Response.json({ status: 'processing' });
  });

  const runtime = createRuntime({ persistGeneratedOutputs: false });
  await assert.rejects(
    executeVideoGeneration(
      { model: 'doubao-seedance-2-0-260128', prompt: 'aborted video', duration: 5 },
      { ...runtime, abortSignal: controller.signal },
    ),
    /工作流已手动停止|abort/i,
  );

  assert.ok(
    requests.some((request) =>
      request.startsWith('DELETE https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/task-abort'),
    ),
  );
});

test('recognizes Volcengine Ark hosts outside the Beijing region', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  globalThis.fetch = async (url) => {
    requestUrl = String(url);
    return Response.json({ id: 'cgt-region' });
  };

  try {
    await submitVideoGeneration({
      ...createRuntime({ baseUrl: 'https://ark.cn-shanghai.volces.com/api/v3' }),
      model: 'doubao-seedance-2-0-260128',
      prompt: 'regional ark host',
      duration: 5,
    });
    assert.equal(requestUrl, 'https://ark.cn-shanghai.volces.com/api/v3/contents/generations/tasks');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('covers Seedance 2.0 fast and 2.5 variants with their own resolution sets', async () => {
  const originalFetch = globalThis.fetch;
  const requestedBodies = [];
  const runtime = createRuntime({
    projectModels: [
      {
        id: 'doubao-seedance-2-0-fast-260128',
        modelId: 'doubao-seedance-2-0-fast-260128',
        type: 'video',
        enabled: true,
        endpointMode: 'category',
        endpointCategory: 'video',
        configured: true,
      },
      {
        id: 'doubao-seedance-2-5-260101',
        modelId: 'doubao-seedance-2-5-260101',
        type: 'video',
        enabled: true,
        endpointMode: 'category',
        endpointCategory: 'video',
        configured: true,
      },
      {
        id: 'doubao-seedance-2-5-flash-260101',
        modelId: 'doubao-seedance-2-5-flash-260101',
        type: 'video',
        enabled: true,
        endpointMode: 'category',
        endpointCategory: 'video',
        configured: true,
      },
    ],
  });

  globalThis.fetch = async (_url, options = {}) => {
    requestedBodies.push(JSON.parse(String(options.body)));
    return Response.json({ id: 'cgt-variants' });
  };

  try {
    await submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-2-0-fast-260128',
      prompt: 'fast variant',
      duration: 5,
      resolution: '720p',
    });
    assert.equal(requestedBodies[0].resolution, '720p');
    await assert.rejects(
      submitVideoGeneration({
        ...runtime,
        model: 'doubao-seedance-2-0-fast-260128',
        prompt: 'fast variant',
        duration: 5,
        resolution: '1080p',
      }),
      { code: 'VIDEO_PARAM_UNSUPPORTED' },
    );

    await submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-2-5-260101',
      prompt: 'newer variant',
      duration: 30,
      resolution: '4k',
      generate_audio: true,
    });
    assert.equal(requestedBodies[1].resolution, '4k');
    assert.equal(requestedBodies[1].duration, 30);
    assert.equal(requestedBodies[1].generate_audio, true);

    await assert.rejects(
      submitVideoGeneration({
        ...runtime,
        model: 'doubao-seedance-2-5-flash-260101',
        prompt: 'flash variant',
        duration: 5,
        resolution: '1080p',
      }),
      { code: 'VIDEO_PARAM_UNSUPPORTED' },
    );
    await assert.rejects(
      submitVideoGeneration({
        ...runtime,
        model: 'doubao-seedance-2-5-260101',
        prompt: 'too long',
        duration: 31,
      }),
      { code: 'VIDEO_PARAM_UNSUPPORTED' },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('first and last frames cannot be mixed with reference media for Seedance', async () => {
  const runtime = createRuntime();
  await assert.rejects(
    submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-2-0-260128',
      prompt: 'mixed scenarios',
      duration: 5,
      first_frame: 'data:image/png;base64,YWJj',
      image_urls: ['data:image/png;base64,ZGVm'],
    }),
    { code: 'VIDEO_PARAM_INVALID' },
  );
  await assert.rejects(
    submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-2-0-260128',
      prompt: 'mixed scenarios',
      duration: 5,
      first_frame: 'data:image/png;base64,YWJj',
      input_audios: [{ data: 'YXVkaW8=', format: 'mp3' }],
    }),
    { code: 'VIDEO_PARAM_INVALID' },
  );
});

test('enforces per-variant reference image limits', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ id: 'cgt-image-limit' });
  const images = Array.from({ length: 10 }, (_, index) => `data:image/png;base64,YWJj${index}`);
  const runtime = createRuntime({
    projectModels: [
      {
        id: 'doubao-seedance-2-5-260101',
        modelId: 'doubao-seedance-2-5-260101',
        type: 'video',
        enabled: true,
        endpointMode: 'category',
        endpointCategory: 'video',
        configured: true,
      },
      {
        id: 'doubao-seedance-2-0-260128',
        modelId: 'doubao-seedance-2-0-260128',
        type: 'video',
        enabled: true,
        endpointMode: 'category',
        endpointCategory: 'video',
        configured: true,
      },
    ],
  });

  try {
    await submitVideoGeneration({
      ...runtime,
      model: 'doubao-seedance-2-5-260101',
      prompt: 'many references',
      duration: 5,
      image_urls: images,
    });
    await assert.rejects(
      submitVideoGeneration({
        ...runtime,
        model: 'doubao-seedance-2-0-260128',
        prompt: 'too many references',
        duration: 5,
        image_urls: images,
      }),
      { code: 'VIDEO_PARAM_UNSUPPORTED' },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('video download explains network causes and retries transient resets once', async (t) => {
  let downloadAttempts = 0;
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    if ((options.method || 'GET') === 'POST') {
      return Response.json({ video_url: 'https://93.184.216.34/video.mp4' });
    }
    downloadAttempts += 1;
    const error = new TypeError('fetch failed');
    (error as { cause?: unknown }).cause = { code: 'UND_ERR_SOCKET', message: 'other side closed' };
    throw error;
  });

  const runtime = createRuntime({ baseUrl: 'https://93.184.216.34/v1', persistGeneratedOutputs: false });
  await assert.rejects(
    executeVideoGeneration({ model: 'doubao-seedance-2-0-260128', prompt: 'download retry' }, runtime),
    /UND_ERR_SOCKET/,
  );
  assert.equal(downloadAttempts, 2);
});

test('Kling direct protocol selects image2video, parses task_status=succeed and task_result.videos', async (t) => {
  const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const fakeMp4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(16)]);
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const method = String(options.method || 'GET');
    const urlText = String(url);
    requests.push({
      url: urlText,
      method,
      body: typeof options.body === 'string' ? JSON.parse(options.body) : undefined,
    });
    if (method === 'POST') {
      return Response.json({ code: 0, data: { task_id: 'kling-task-1', task_status: 'submitted' } });
    }
    if (urlText.includes('/kling-task-1')) {
      return Response.json({
        code: 0,
        data: {
          task_id: 'kling-task-1',
          task_status: 'succeed',
          task_result: { videos: [{ url: 'https://93.184.216.34/kling-out.mp4' }] },
        },
      });
    }
    return new Response(fakeMp4, { status: 200, headers: { 'content-type': 'video/mp4' } });
  });

  const runtime = createRuntime({
    baseUrl: 'https://93.184.216.34',
    providerConfig: { videoEndpoint: '/v1/videos/image2video' },
    projectModels: [
      {
        id: 'kling-v2-1-master',
        modelId: 'kling-v2-1-master',
        type: 'video',
        endpointMode: 'category',
        endpointCategory: 'video',
        enabled: true,
        configured: true,
      },
    ],
    persistGeneratedOutputs: false,
  });
  const result = await executeVideoGeneration(
    {
      model: 'kling-v2-1-master',
      prompt: 'kling sunset dolly',
      duration: 5,
      aspect_ratio: '16:9',
      resolution: '1080p',
      reference: ['data:image/png;base64,aGVsbG8='],
    },
    runtime,
  );

  assert.match(result.video, /^data:video\/mp4;base64,/);
  assert.equal(requests[0].url, 'https://93.184.216.34/v1/videos/image2video');
  assert.equal(requests[0].body?.model_name, 'kling-v2-1-master');
  assert.equal(requests[0].body?.mode, 'pro');
  assert.equal(requests[0].body?.image, 'aGVsbG8=');
  assert.equal(requests[1].url, 'https://93.184.216.34/v1/videos/image2video/kling-task-1');
});

test('DashScope Wan / HappyWan protocol sends X-DashScope-Async and polls /api/v1/tasks/{id}', async (t) => {
  const requests: Array<{
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
  }> = [];
  const fakeMp4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(16)]);
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const method = String(options.method || 'GET');
    const urlText = String(url);
    requests.push({
      url: urlText,
      method,
      headers: options.headers as Record<string, string> | undefined,
      body: typeof options.body === 'string' ? JSON.parse(options.body) : undefined,
    });
    if (method === 'POST') {
      return Response.json({ output: { task_id: 'wan-task-9', task_status: 'PENDING' } });
    }
    if (urlText.includes('/api/v1/tasks/wan-task-9')) {
      return Response.json({
        output: { task_id: 'wan-task-9', task_status: 'SUCCEEDED', video_url: 'https://93.184.216.34/wan-out.mp4' },
      });
    }
    return new Response(fakeMp4, { status: 200, headers: { 'content-type': 'video/mp4' } });
  });

  const runtime = createRuntime({
    baseUrl: 'https://93.184.216.34',
    providerConfig: { videoEndpoint: '/api/v1/services/aigc/video-generation/video-synthesis' },
    projectModels: [
      {
        id: 'wan2.6-i2v-plus',
        modelId: 'wan2.6-i2v-plus',
        type: 'video',
        endpointMode: 'category',
        endpointCategory: 'video',
        enabled: true,
        configured: true,
      },
    ],
    persistGeneratedOutputs: false,
  });
  const result = await executeVideoGeneration(
    {
      model: 'wan2.6-i2v-plus',
      prompt: 'happywan ocean waves',
      duration: 10,
      aspect_ratio: '16:9',
      resolution: '1080p',
      generate_audio: true,
    },
    runtime,
  );

  assert.match(result.video, /^data:video\/mp4;base64,/);
  assert.equal(requests[0].headers?.['X-DashScope-Async'], 'enable');
  assert.equal(requests[0].url, 'https://93.184.216.34/api/v1/services/aigc/video-generation/video-synthesis');
  assert.equal(requests[1].url, 'https://93.184.216.34/api/v1/tasks/wan-task-9');
});

test('OpenAI Sora protocol submits multipart input_reference and downloads /content with Bearer auth', async (t) => {
  const requests: Array<{ url: string; method: string; isFormData: boolean; auth?: string }> = [];
  const fakeMp4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(16)]);
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const method = String(options.method || 'GET');
    const urlText = String(url);
    const headers = (options.headers || {}) as Record<string, string>;
    requests.push({
      url: urlText,
      method,
      isFormData: options.body instanceof FormData,
      auth: headers.Authorization || headers.authorization,
    });
    if (method === 'POST') {
      return Response.json({ id: 'video_sora_1', status: 'queued' });
    }
    if (urlText.endsWith('/v1/videos/video_sora_1')) {
      return Response.json({ id: 'video_sora_1', status: 'completed', progress: 100 });
    }
    return new Response(fakeMp4, { status: 200, headers: { 'content-type': 'video/mp4' } });
  });

  const runtime = createRuntime({
    baseUrl: 'https://93.184.216.34/v1',
    providerConfig: { videoEndpoint: '/v1/videos' },
    projectModels: [
      {
        id: 'sora-2',
        modelId: 'sora-2',
        type: 'video',
        endpointMode: 'category',
        endpointCategory: 'video',
        enabled: true,
        configured: true,
      },
    ],
    persistGeneratedOutputs: false,
  });
  const result = await executeVideoGeneration(
    {
      model: 'sora-2',
      prompt: 'cinematic rain street',
      duration: 8,
      aspect_ratio: '16:9',
      resolution: '720p',
      reference: ['data:image/png;base64,aGVsbG8='],
    },
    runtime,
  );

  assert.match(result.video, /^data:video\/mp4;base64,/);
  assert.equal(requests[0].url, 'https://93.184.216.34/v1/videos');
  assert.equal(requests[0].isFormData, true);
  assert.equal(requests[2].url, 'https://93.184.216.34/v1/videos/video_sora_1/content');
  assert.equal(requests[2].auth, 'Bearer demo-key');
});

test('external audio URL is preserved cleanly and missing local reference video is rejected before submit', async (t) => {
  let submittedBody: Record<string, unknown> | undefined;
  t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
    submittedBody = typeof options.body === 'string' ? JSON.parse(options.body) : undefined;
    return Response.json({ id: 'ark-audio-ok', status: 'queued' });
  });

  const runtime = createRuntime({ baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' });
  await assert.rejects(
    executeVideoGeneration(
      {
        model: 'doubao-seedance-2-0-260128',
        prompt: 'missing video check',
        video: ['/api/files/does-not-exist.mp4'],
      },
      runtime,
    ),
    { code: 'VIDEO_INPUT_INVALID' },
  );

  // Verify external HTTPS audio URL does NOT get mangled into { data: undefined }
  const submitted = await submitVideoGeneration({
    ...runtime,
    model: 'doubao-seedance-2-0-260128',
    prompt: 'with external audio',
    duration: 5,
    image_urls: ['https://93.184.216.34/ref.png'],
    input_audios: ['https://93.184.216.34/bgm.mp3'],
  });
  assert.equal(submitted.mode, 'poll');
  const content = (submittedBody?.content || []) as Array<Record<string, unknown>>;
  const imageItem = content.find((item) => item.type === 'image_url');
  const audioItem = content.find((item) => item.type === 'audio_url');
  // 1 image + audio must use role='reference_image' (not first_frame)
  assert.equal(imageItem?.role, 'reference_image');
  assert.deepEqual(audioItem, {
    type: 'audio_url',
    audio_url: { url: 'https://93.184.216.34/bgm.mp3' },
    role: 'reference_audio',
  });
});

test('waitForVideoTask fails fast on HTTP 404 and network download error still invokes onDownloadFailed + onTaskSubmitted', async (t) => {
  let pollCalls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, options = {}) => {
    if ((options.method || 'GET') === 'POST') {
      return Response.json({ id: 'task-404', status: 'queued' });
    }
    pollCalls += 1;
    return new Response('not found', { status: 404 });
  });

  const runtime = createRuntime({ baseUrl: 'https://93.184.216.34/v1', persistGeneratedOutputs: false });
  await assert.rejects(
    executeVideoGeneration({ model: 'doubao-seedance-2-0-260128', prompt: 'fail fast 404' }, runtime),
    { code: 'VIDEO_STATUS_FAILED' },
  );
  assert.equal(pollCalls, 1);

  const submittedTasks: unknown[] = [];
  const failedTasks: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const method = String(options.method || 'GET');
    if (method === 'POST') {
      return Response.json({ id: 'task-net-fail', status: 'queued' });
    }
    if (String(url).includes('/task-net-fail')) {
      return Response.json({ id: 'task-net-fail', status: 'succeeded', video_url: 'https://93.184.216.34/fail.mp4' });
    }
    const err = new TypeError('fetch failed');
    (err as { cause?: unknown }).cause = { code: 'ECONNRESET' };
    throw err;
  });

  await assert.rejects(
    executeVideoGeneration(
      { model: 'doubao-seedance-2-0-260128', prompt: 'network recovery' },
      {
        ...runtime,
        onTaskSubmitted: (task) => submittedTasks.push(task),
        onDownloadFailed: (task) => failedTasks.push(task),
      },
    ),
    { code: 'VIDEO_DOWNLOAD_FAILED' },
  );
  assert.equal(submittedTasks.length, 1);
  assert.equal(failedTasks.length, 1);
});
