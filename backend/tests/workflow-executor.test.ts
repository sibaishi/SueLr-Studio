// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { imageTransport, proxyAwareFetch } from '../src/platform/http/proxy-aware-fetch.ts';

import { executeWorkflow } from '../src/engine/executor.ts';
import { collectInputs } from '../src/engine/executor-helpers.ts';
import { NODE_EXECUTORS } from '../src/engine/nodes/index.ts';
import { WORKFLOW_SSE_EVENTS } from '../src/platform/logging/workflow-events.ts';
import { createWorkflowRunLogger } from '../src/platform/logging/workflow-run-logger.ts';
import { sanitizeNodeOutputsForLogs } from '../src/platform/logging/workflow-log-sanitizer.ts';
import { ensureScopedStorageDirectories } from '../src/platform/storage/scoped-storage.ts';
import fs from 'fs';
import path from 'path';
import { createStorageDir as createRuntimeStorageDir } from './helpers/runtime-test.ts';

const createStorageDir = (name) => createRuntimeStorageDir('executor', name);

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

// Route these unit tests through their global fetch stubs. Real transport coverage lives in image-transport.test.ts.
test.beforeEach((t) => { t.mock.method(imageTransport, 'fetch', proxyAwareFetch); });

test('disabled nodes are excluded from workflow execution and validation', async () => {
  const events = [];

  await executeWorkflow(
    {
      nodes: [
        {
          id: 'enabled-text',
          type: 'io',
          data: { content: 'hello' },
        },
        {
          id: 'disabled-image-gen',
          type: 'ai',
          data: { mode: 'image', disabled: true },
        },
      ],
      edges: [
        {
          id: 'edge-disabled',
          source: 'enabled-text',
          sourceHandle: 'result',
          target: 'disabled-image-gen',
          targetHandle: 'input',
        },
      ],
    },
    {},
    (event, data) => events.push({ event, data }),
  );

  assert.equal(events.some(({ event }) => event === WORKFLOW_SSE_EVENTS.VALIDATION_FAILED), false);

  const nodeEvents = events.filter(({ event }) => (
    event === WORKFLOW_SSE_EVENTS.NODE_STARTED
    || event === WORKFLOW_SSE_EVENTS.NODE_PROGRESS
    || event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
    || event === WORKFLOW_SSE_EVENTS.NODE_FAILED
  ));

  assert.deepEqual(nodeEvents.map(({ data }) => data.nodeId), ['enabled-text', 'enabled-text']);
  assert.deepEqual(events.at(-1), {
    event: WORKFLOW_SSE_EVENTS.RUN_COMPLETED,
    data: {
      totalDuration: events.at(-1).data.totalDuration,
      successCount: 1,
      failCount: 0,
    },
  });
});

test('io uses upstream content when connected', async () => {
  const events = [];

  await executeWorkflow(
    {
      nodes: [
        {
          id: 'source-text',
          type: 'io',
          data: { content: 'from upstream' },
        },
        {
          id: 'editable-text',
          type: 'io',
          data: { content: 'local fallback' },
        },
      ],
      edges: [
        {
          id: 'edge-text-input',
          source: 'source-text',
          sourceHandle: 'result',
          target: 'editable-text',
          targetHandle: 'input',
        },
      ],
    },
    {},
    (event, data) => events.push({ event, data }),
  );

  const completedEvent = events.find(({ event, data }) => (
    event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
    && data.nodeId === 'editable-text'
  ));

  assert.ok(completedEvent);
  assert.deepEqual(completedEvent.data.outputs, {
    result: 'from upstream',
    savedFiles: [],
    savedPaths: [],
  });
});

test('io override flows to downstream io nodes', async () => {
  const events = [];

  await executeWorkflow(
    {
      nodes: [
        {
          id: 'source-text',
          type: 'io',
          data: { content: 'from upstream' },
        },
        {
          id: 'editable-text',
          type: 'io',
          data: { content: 'local fallback' },
        },
        {
          id: 'output',
          type: 'io',
          data: {},
        },
      ],
      edges: [
        {
          id: 'edge-text-input',
          source: 'source-text',
          sourceHandle: 'result',
          target: 'editable-text',
          targetHandle: 'input',
        },
        {
          id: 'edge-output',
          source: 'editable-text',
          sourceHandle: 'result',
          target: 'output',
          targetHandle: 'input',
        },
      ],
    },
    {},
    (event, data) => events.push({ event, data }),
  );

  const outputEvent = events.find(({ event, data }) => (
    event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
    && data.nodeId === 'output'
  ));

  assert.ok(outputEvent);
  assert.equal(outputEvent.data.outputs.result, 'from upstream');
});

test('ai image output flows into io and materializes generated files', async () => {
  const originalFetch = globalThis.fetch;
  const events = [];

  globalThis.fetch = async () => new Response(JSON.stringify({
    data: [
      { b64_json: 'YWJj' },
    ],
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

  try {
    await executeWorkflow(
      {
        nodes: [
          {
            id: 'prompt',
            type: 'io',
            data: { content: 'draw a mountain' },
          },
          {
            id: 'image',
            type: 'ai',
            data: { model: 'demo-image-model', mode: 'image', n: 1 },
          },
          {
            id: 'output',
            type: 'io',
            data: {},
          },
        ],
        edges: [
          {
            id: 'prompt-image',
            source: 'prompt',
            sourceHandle: 'result',
            target: 'image',
            targetHandle: 'input',
          },
          {
            id: 'image-output',
            source: 'image',
            sourceHandle: 'result',
            target: 'output',
            targetHandle: 'input',
          },
        ],
      },
      {
        apiKey: 'demo-key',
        baseUrl: 'https://example.com',
        providerConfig: {
          authType: 'bearer',
          imageEndpoint: '/v1/images/generations',
          imageEditEndpoint: '/v1/images/edits',
        },
        projectModels: [
          {
            id: 'demo-image-model',
            modelId: 'demo-image-model',
            type: 'image',
            enabled: true,
            endpointMode: 'category',
            endpointCategory: 'image',
          },
        ],
      },
      (event, data) => events.push({ event, data }),
    );

    const outputEvent = events.find(({ event, data }) => (
      event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
      && data.nodeId === 'output'
    ));

    assert.ok(outputEvent);
    assert.equal(typeof outputEvent.data.outputs.result, 'string');
    assert.match(outputEvent.data.outputs.result, /^\/api\/outputs\/images\/.+\.png$/);
    assert.equal(Array.isArray(outputEvent.data.outputs.savedFiles), true);
    assert.equal(outputEvent.data.outputs.savedFiles.length > 0, true);
    assert.equal(typeof outputEvent.data.outputs.savedFiles[0].thumbnailUrl, 'string');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ai midjourney mode accepts io input and its unified result is materialized by io output', async () => {
  const originalFetch = globalThis.fetch;
  const previousConfigDir = process.env.APP_CONFIG_DIR;
  const storageRoot = createStorageDir('ai-midjourney');
  process.env.APP_CONFIG_DIR = storageRoot;
  const scope = { userId: 'midjourney-test', workspaceId: 'default', runtimeMode: 'local-web' };
  const events = [];
  const requests = [];

  globalThis.fetch = async (url, options = {}) => {
    const requestUrl = String(url);
    const method = String(options.method || 'GET');
    requests.push({ url: requestUrl, method, body: options.body ? JSON.parse(String(options.body)) : undefined });

    if (method === 'POST') {
      return new Response(JSON.stringify({ jobId: 'job-workflow' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (requestUrl.includes('/midjourney/v1/fetch')) {
      return new Response(JSON.stringify({
        status: 'SUCCESS',
        cdnImage: 'https://93.184.216.34/midjourney-grid.png',
        components: ['U1', 'U2', 'V1', 'V2'],
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (requestUrl === 'https://93.184.216.34/midjourney-grid.png') {
      return new Response(Buffer.from('89504e470d0a1a0a', 'hex'), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    }
    throw new Error(`Unexpected request: ${method} ${requestUrl}`);
  };

  try {
    await executeWorkflow(
      {
        nodes: [
          {
            id: 'prompt',
            type: 'io',
            data: { content: 'cinematic mountain at sunrise' },
          },
          {
            id: 'midjourney',
            type: 'ai',
            data: { model: 'midjourney', mode: 'midjourney', mjMode: 'turbo' },
          },
          {
            id: 'output',
            type: 'io',
            data: {},
          },
        ],
        edges: [
          {
            id: 'prompt-midjourney',
            source: 'prompt',
            sourceHandle: 'result',
            target: 'midjourney',
            targetHandle: 'input',
          },
          {
            id: 'midjourney-output',
            source: 'midjourney',
            sourceHandle: 'result',
            target: 'output',
            targetHandle: 'input',
          },
        ],
      },
      {
        apiKey: 'tt-demo-key',
        baseUrl: 'https://api.ttapi.io',
        providerConfig: {
          authType: 'custom',
          customHeaderName: 'TT-API-KEY',
          customPrefix: '',
          midjourneyPollIntervalMs: 0,
          midjourneyMaxAttempts: 3,
        },
        projectModels: [
          {
            id: 'midjourney',
            modelId: 'midjourney',
            type: 'image',
            enabled: true,
            endpointMode: 'custom',
            customEndpoint: '/midjourney/v1/imagine',
            configured: true,
            source: 'manual',
          },
        ],
        scope,
      },
      (event, data) => events.push({ event, data }),
    );

    const midjourneyEvent = events.find(({ event, data }) => (
      event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
      && data.nodeId === 'midjourney'
    ));
    const outputEvent = events.find(({ event, data }) => (
      event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
      && data.nodeId === 'output'
    ));

    assert.ok(midjourneyEvent);
    assert.equal(Array.isArray(midjourneyEvent.data.outputs.result), true);
    assert.match(midjourneyEvent.data.outputs.result[0], /^\/api\/outputs\/images\/.+\.png$/);
    assert.equal(midjourneyEvent.data.outputs.meta.task.jobId, 'job-workflow');
    assert.ok(outputEvent);
    assert.equal(typeof outputEvent.data.outputs.result, 'string');
    assert.match(outputEvent.data.outputs.result, /^\/api\/outputs\/images\/.+\.png$/);
    assert.equal(outputEvent.data.outputs.savedFiles.length, 1);
    assert.deepEqual(requests[0], {
      url: 'https://api.ttapi.io/midjourney/v1/imagine',
      method: 'POST',
      body: { prompt: 'cinematic mountain at sunrise', mode: 'turbo' },
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (previousConfigDir === undefined) {
      delete process.env.APP_CONFIG_DIR;
    } else {
      process.env.APP_CONFIG_DIR = previousConfigDir;
    }
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
});

test('ai resolves image inputs from request-scoped upload storage', async () => {
  const previousConfigDir = process.env.APP_CONFIG_DIR;
  const storageRoot = createStorageDir('aichat-scoped-image');
  process.env.APP_CONFIG_DIR = storageRoot;
  const scope = { userId: 'user_a', workspaceId: 'default', runtimeMode: 'local-web' };
  const scopedPaths = ensureScopedStorageDirectories(scope);
  fs.writeFileSync(path.join(scopedPaths.uploadsDir, 'source.png'), Buffer.from('ABC'));

  const originalFetch = global.fetch;
  let requestBody = null;
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(String(options.body || '{}'));
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'ok' } }],
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const events = [];
    await executeWorkflow(
      {
        nodes: [
          { id: 'prompt', type: 'io', data: { content: 'describe image' } },
          { id: 'image', type: 'io', data: { content: '/api/files/source.png' } },
          {
            id: 'chat',
            type: 'ai',
            data: { model: 'vision-model', systemPrompt: 'system' },
          },
        ],
        edges: [
          { source: 'prompt', sourceHandle: 'result', target: 'chat', targetHandle: 'input' },
          { source: 'image', sourceHandle: 'result', target: 'chat', targetHandle: 'input' },
        ],
      },
      {
        apiKey: 'sk-test',
        baseUrl: 'http://127.0.0.1:3001/v1',
        projectModels: [
          {
            modelId: 'vision-model',
            type: 'chat',
            enabled: true,
            endpointMode: 'category',
            endpointCategory: 'chat',
          },
        ],
        scope,
      },
      (event, data) => events.push({ event, data }),
    );

    assert.equal(events.some(({ event }) => event === WORKFLOW_SSE_EVENTS.NODE_FAILED), false);
    const imagePart = requestBody.messages[0].content.find((part) => part?.type === 'image_url');
    assert.equal(imagePart.image_url.url, 'data:image/png;base64,QUJD');
  } finally {
    global.fetch = originalFetch;
    if (previousConfigDir === undefined) {
      delete process.env.APP_CONFIG_DIR;
    } else {
      process.env.APP_CONFIG_DIR = previousConfigDir;
    }
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
});

test('independent ready workflow nodes execute concurrently when enabled', async () => {
  const originalIo = NODE_EXECUTORS.io;
  const bothCleanNodesStarted = createDeferred();
  const releaseCleanNodes = createDeferred();
  const cleanStarted = [];
  const events = [];

  NODE_EXECUTORS.io = async (node, inputs, apiConfig, progress) => {
    if (node.data?.content !== undefined || node.id === 'merge') return originalIo(node, inputs, apiConfig, progress);
    cleanStarted.push(node.id);
    if (cleanStarted.length === 2) {
      bothCleanNodesStarted.resolve();
    }
    await releaseCleanNodes.promise;
    return { result: inputs.input };
  };

  try {
    const runPromise = executeWorkflow(
      {
        nodes: [
          { id: 'source-a', type: 'io', data: { content: 'alpha' } },
          { id: 'source-b', type: 'io', data: { content: 'beta' } },
          { id: 'clean-a', type: 'io', data: {} },
          { id: 'clean-b', type: 'io', data: {} },
          { id: 'merge', type: 'io', data: {} },
        ],
        edges: [
          { id: 'source-a-clean-a', source: 'source-a', sourceHandle: 'result', target: 'clean-a', targetHandle: 'input' },
          { id: 'source-b-clean-b', source: 'source-b', sourceHandle: 'result', target: 'clean-b', targetHandle: 'input' },
          { id: 'clean-a-merge', source: 'clean-a', sourceHandle: 'result', target: 'merge', targetHandle: 'input' },
          { id: 'clean-b-merge', source: 'clean-b', sourceHandle: 'result', target: 'merge', targetHandle: 'input' },
        ],
      },
      { workflowExecution: { enabled: true, maxConcurrency: 16 } },
      (event, data) => events.push({ event, data }),
    );

    await bothCleanNodesStarted.promise;
    const cleanCompletionsBeforeRelease = events.filter((item) => (
      item.event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
      && ['clean-a', 'clean-b'].includes(item.data.nodeId)
    ));
    assert.deepEqual(cleanStarted.sort(), ['clean-a', 'clean-b']);
    assert.equal(cleanCompletionsBeforeRelease.length, 0);

    releaseCleanNodes.resolve();
    await runPromise;

    const mergeStartedIndex = events.findIndex((item) => (
      item.event === WORKFLOW_SSE_EVENTS.NODE_STARTED
      && item.data.nodeId === 'merge'
    ));
    const cleanCompletionIndexes = events
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => (
        item.event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
        && ['clean-a', 'clean-b'].includes(item.data.nodeId)
      ))
      .map(({ index }) => index);

    assert.equal(cleanCompletionIndexes.length, 2);
    assert.ok(cleanCompletionIndexes.every((index) => index < mergeStartedIndex));
  } finally {
    NODE_EXECUTORS.io = originalIo;
  }
});

test('ai image mode runs multi-image requests concurrently through workflow config', async () => {
  const originalFetch = globalThis.fetch;
  const allRequestsStarted = createDeferred();
  let startedRequests = 0;
  let activeRequests = 0;
  let maxActiveRequests = 0;

  globalThis.fetch = async () => {
    startedRequests += 1;
    const requestIndex = startedRequests;
    activeRequests += 1;
    maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
    if (startedRequests === 4) {
      allRequestsStarted.resolve();
    }

    await allRequestsStarted.promise;
    activeRequests -= 1;

    return new Response(JSON.stringify({
      data: [
        { b64_json: Buffer.from(`workflow-image-${requestIndex}`).toString('base64') },
      ],
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const events = [];
    await executeWorkflow(
      {
        nodes: [
          { id: 'prompt', type: 'io', data: { content: 'draw a mountain' } },
          { id: 'image', type: 'ai', data: { model: 'demo-image-model', mode: 'image', n: 4 } },
        ],
        edges: [
          { id: 'prompt-image', source: 'prompt', sourceHandle: 'result', target: 'image', targetHandle: 'input' },
        ],
      },
      {
        apiKey: 'demo-key',
        baseUrl: 'https://example.com',
        providerConfig: {
          authType: 'bearer',
          imageEndpoint: '/v1/images/generations',
          imageEditEndpoint: '/v1/images/edits',
        },
        projectModels: [
          {
            id: 'demo-image-model',
            modelId: 'demo-image-model',
            type: 'image',
            enabled: true,
            endpointMode: 'category',
            endpointCategory: 'image',
          },
        ],
        workflowExecution: { enabled: true, maxConcurrency: 4 },
      },
      (event, data) => events.push({ event, data }),
    );

    const imageCompleted = events.find((item) => (
      item.event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
      && item.data.nodeId === 'image'
    ));

    assert.equal(startedRequests, 4);
    assert.equal(maxActiveRequests, 4);
    assert.equal(imageCompleted?.data.outputs.result.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('workflow node completed events include sanitized log outputs while preserving raw outputs', async () => {
  const root = createStorageDir('inline-data');
  process.env.APP_CONFIG_DIR = root;
  process.env.APP_STORAGE_BOOTSTRAP_FILE = path.join(root, 'config', 'bootstrap.json');
  process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';

  const inlineImage = `data:image/png;base64,${'A'.repeat(1024)}`;
  const events = [];
  const runLogger = createWorkflowRunLogger({
    workflowId: 'wf_inline_data',
    workflowVersion: 1,
    snapshotVersion: 1,
    source: 'draft',
    nodes: [{ id: 'text-1' }, { id: 'output-1' }],
    edges: [{ id: 'edge-1' }],
  }, {
    requestId: 'req_inline_data',
  });

  await executeWorkflow(
    {
      nodes: [
        {
          id: 'text-1',
          type: 'io',
          data: { content: inlineImage },
        },
        {
          id: 'output-1',
          type: 'io',
          data: {},
        },
      ],
      edges: [
        {
          id: 'edge-1',
          source: 'text-1',
          sourceHandle: 'result',
          target: 'output-1',
          targetHandle: 'input',
        },
      ],
    },
    {},
    (event, data) => events.push({ event, data }),
    {
      getNodeLogOutputs(outputs) {
        return sanitizeNodeOutputsForLogs(outputs, runLogger);
      },
    },
  );

  const completedEvent = events.find(({ event, data }) => (
    event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED
    && data.nodeId === 'text-1'
  ));

  assert.ok(completedEvent);
  assert.equal(completedEvent.data.outputs.result, inlineImage);
  assert.equal(completedEvent.data.logOutputs.result.kind, 'inline-data-url');
  assert.equal(completedEvent.data.logOutputs.result.mimeType, 'image/png');
  assert.equal(completedEvent.data.logOutputs.result.storage, 'text/data-url');
  assert.ok(completedEvent.data.logOutputs.result.length > 1024);
  assert.match(completedEvent.data.logOutputs.result.preview, /^data:image\/png;base64,/);
  assert.match(completedEvent.data.logOutputs.result.artifact, /\.dataurl\.txt$/);

  const artifactPath = path.join(runLogger.directory, completedEvent.data.logOutputs.result.artifact);
  assert.equal(fs.existsSync(artifactPath), true);
  assert.equal(fs.readFileSync(artifactPath, 'utf8'), inlineImage);
});

test('executeWorkflow rejects empty graphs and cyclic graphs with validation_failed events', async () => {
  const emptyEvents = [];
  await executeWorkflow({ nodes: [], edges: [] }, {}, (event, data) => emptyEvents.push({ event, data }));
  assert.equal(emptyEvents[0]?.event, WORKFLOW_SSE_EVENTS.VALIDATION_FAILED);

  const cycleEvents = [];
  await executeWorkflow(
    {
      nodes: [
        { id: 'a', type: 'io', data: {} },
        { id: 'b', type: 'io', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'b', target: 'a' },
      ],
    },
    {},
    (event, data) => cycleEvents.push({ event, data }),
  );
  assert.equal(cycleEvents[0]?.event, WORKFLOW_SSE_EVENTS.VALIDATION_FAILED);
});

test('executeWorkflow aborts sibling parallel nodes when one branch fails', async () => {
  const originalFetch = globalThis.fetch;
  const slowStarted = createDeferred();
  let slowNodeAborted = false;

  globalThis.fetch = async (_url, options = {}) => {
    const body = options.body ? JSON.parse(String(options.body)) : {};
    const prompt = JSON.stringify(body);
    if (prompt.includes('fail-fast')) {
      await slowStarted.promise;
      return new Response(JSON.stringify({ error: { message: 'boom' } }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }
    slowStarted.resolve();
    if (options.signal?.aborted) {
      slowNodeAborted = true;
      throw new Error('aborted');
    }
    return new Promise((_resolve, reject) => {
      options.signal?.addEventListener(
        'abort',
        () => {
          slowNodeAborted = true;
          reject(new Error('aborted'));
        },
        { once: true },
      );
    });
  };

  try {
    await assert.rejects(() =>
      executeWorkflow(
        {
          nodes: [
            { id: 'ai-fail', type: 'ai', data: { model: 'demo-chat', mode: 'chat', systemPrompt: 'fail-fast' } },
            { id: 'ai-slow', type: 'ai', data: { model: 'demo-chat', mode: 'chat', systemPrompt: 'slow-branch' } },
          ],
          edges: [],
        },
        {
          apiKey: 'demo-key',
          baseUrl: 'https://93.184.216.34/v1',
          workflowExecution: { enabled: true, maxConcurrency: 4 },
          providerConfig: { authType: 'bearer', chatEndpoint: '/v1/chat/completions' },
          projectModels: [
            {
              id: 'demo-chat',
              modelId: 'demo-chat',
              type: 'chat',
              enabled: true,
              endpointMode: 'category',
              endpointCategory: 'chat',
            },
          ],
        },
        () => {},
      ),
    );
    assert.equal(slowNodeAborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('updateJsonFileLocked serializes concurrent mutations and safeResolveWithin blocks symlink escapes', async () => {
  const { safeResolveWithin, updateJsonFileLocked, readJsonFile } = await import('../src/platform/storage/index.ts');
  const root = createStorageDir('lock-and-symlink');
  const targetJson = path.join(root, 'counter.json');

  await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      updateJsonFileLocked(targetJson, { count: 0, items: [] }, async (current) => {
        await new Promise((resolve) => setTimeout(resolve, idx % 3));
        return { count: current.count + 1, items: [...current.items, idx] };
      }),
    ),
  );

  const finalValue = readJsonFile(targetJson, { count: 0, items: [] });
  assert.equal(finalValue.count, 10);
  assert.equal(finalValue.items.length, 10);

  const baseDir = path.join(root, 'base');
  const outsideFile = path.join(root, 'secret.txt');
  fs.mkdirSync(baseDir, { recursive: true });
  fs.writeFileSync(outsideFile, 'secret', 'utf8');
  const symlinkPath = path.join(baseDir, 'escape.txt');
  try {
    fs.symlinkSync(outsideFile, symlinkPath);
    assert.equal(safeResolveWithin(baseDir, 'escape.txt'), null);
  } catch {
    // Symlink creation may require privileges on some Windows setups.
  }
});

test('executeWorkflow reuses cachedNodeOutputs for unchanged upstream nodes and feeds downstream execution', async () => {
  const originalIo = NODE_EXECUTORS.io;
  const executedNodeIds = [];
  const events = [];

  NODE_EXECUTORS.io = async (node, inputs, apiConfig, progress) => {
    executedNodeIds.push(node.id);
    return originalIo(node, inputs, apiConfig, progress);
  };

  try {
    await executeWorkflow(
      {
        nodes: [
          { id: 'upstream-text', type: 'io', data: { content: 'fresh upstream text' } },
          { id: 'downstream-io', type: 'io', data: { content: 'local fallback' } },
        ],
        edges: [
          {
            id: 'e1',
            source: 'upstream-text',
            sourceHandle: 'result',
            target: 'downstream-io',
            targetHandle: 'input',
          },
        ],
        cachedNodeOutputs: {
          'upstream-text': { result: 'cached upstream payload' },
        },
      },
      {},
      (event, data) => events.push({ event, data }),
    );

    assert.deepEqual(executedNodeIds, ['downstream-io']);

    const cachedEvent = events.find(
      ({ event, data }) => event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED && data.nodeId === 'upstream-text',
    );
    assert.ok(cachedEvent);
    assert.equal(cachedEvent.data.duration, 0);
    assert.equal(cachedEvent.data.cached, true);
    assert.deepEqual(cachedEvent.data.outputs, { result: 'cached upstream payload' });

    const startedUpstream = events.find(
      ({ event, data }) => event === WORKFLOW_SSE_EVENTS.NODE_STARTED && data.nodeId === 'upstream-text',
    );
    assert.equal(startedUpstream, undefined);

    const downstreamEvent = events.find(
      ({ event, data }) => event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED && data.nodeId === 'downstream-io',
    );
    assert.ok(downstreamEvent);
    assert.equal(downstreamEvent.data.cached, undefined);
    assert.equal(downstreamEvent.data.outputs.result, 'cached upstream payload');

    const runCompleted = events.at(-1);
    assert.equal(runCompleted?.event, WORKFLOW_SSE_EVENTS.RUN_COMPLETED);
    assert.equal(runCompleted?.data.successCount, 2);
    assert.equal(runCompleted?.data.failCount, 0);
  } finally {
    NODE_EXECUTORS.io = originalIo;
  }
});

test('executeWorkflow invalidates downstream cachedNodeOutputs when an upstream node re-executes', async () => {
  const originalIo = NODE_EXECUTORS.io;
  const executedNodeIds = [];
  const events = [];

  NODE_EXECUTORS.io = async (node, inputs, apiConfig, progress) => {
    executedNodeIds.push(node.id);
    return originalIo(node, inputs, apiConfig, progress);
  };

  try {
    await executeWorkflow(
      {
        nodes: [
          { id: 'upstream', type: 'io', data: { content: 'updated input' } },
          { id: 'downstream', type: 'io', data: {} },
        ],
        edges: [
          { id: 'e1', source: 'upstream', sourceHandle: 'result', target: 'downstream', targetHandle: 'input' },
        ],
        cachedNodeOutputs: {
          downstream: { result: 'stale cached downstream' },
        },
      },
      {},
      (event, data) => events.push({ event, data }),
    );

    assert.deepEqual(executedNodeIds, ['upstream', 'downstream']);
    const downstreamEvent = events.find(
      ({ event, data }) => event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED && data.nodeId === 'downstream',
    );
    assert.ok(downstreamEvent);
    assert.equal(downstreamEvent.data.cached, undefined);
    assert.equal(downstreamEvent.data.outputs.result, 'updated input');
  } finally {
    NODE_EXECUTORS.io = originalIo;
  }
});

test('standalone ai image and chat nodes auto-persist outputs to disk when no enabled downstream io node exists', async () => {
  const originalFetch = globalThis.fetch;
  const previousConfigDir = process.env.APP_CONFIG_DIR;
  const storageRoot = createStorageDir('standalone-ai-persist');
  process.env.APP_CONFIG_DIR = storageRoot;
  const scope = { userId: 'standalone-ai-user', workspaceId: 'default', runtimeMode: 'local-web' };
  const scopedPaths = ensureScopedStorageDirectories(scope);

  const imagePayload = Buffer.from('standalone-image-bytes').toString('base64');
  globalThis.fetch = async (url) => {
    const requestUrl = String(url);
    if (requestUrl.includes('/v1/images/generations')) {
      return new Response(JSON.stringify({ data: [{ b64_json: imagePayload }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: 'standalone chat reply' } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const imageEvents = [];
    await executeWorkflow(
      {
        nodes: [
          { id: 'prompt', type: 'io', data: { content: 'draw a glowing lantern' } },
          { id: 'ai-image', type: 'ai', data: { model: 'demo-image-model', mode: 'image', n: 1 } },
          { id: 'disabled-io', type: 'io', data: { disabled: true } },
        ],
        edges: [
          { id: 'e1', source: 'prompt', sourceHandle: 'result', target: 'ai-image', targetHandle: 'input' },
          { id: 'e2', source: 'ai-image', sourceHandle: 'result', target: 'disabled-io', targetHandle: 'input' },
        ],
      },
      {
        apiKey: 'demo-key',
        baseUrl: 'https://example.com',
        providerConfig: {
          authType: 'bearer',
          imageEndpoint: '/v1/images/generations',
          imageEditEndpoint: '/v1/images/edits',
        },
        projectModels: [
          {
            id: 'demo-image-model',
            modelId: 'demo-image-model',
            type: 'image',
            enabled: true,
            endpointMode: 'category',
            endpointCategory: 'image',
          },
        ],
        generationRecords: new Map(),
        scope,
      },
      (event, data) => imageEvents.push({ event, data }),
    );

    const imageEvent = imageEvents.find(
      ({ event, data }) => event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED && data.nodeId === 'ai-image',
    );
    assert.ok(imageEvent);
    assert.equal(Array.isArray(imageEvent.data.outputs.result), true);
    assert.equal(imageEvent.data.outputs.result.length, 1);
    assert.match(imageEvent.data.outputs.result[0], /^\/api\/outputs\/images\/ai_.+\.png$/);
    assert.equal(Array.isArray(imageEvent.data.outputs.savedFiles), true);
    assert.equal(imageEvent.data.outputs.savedFiles.length, 1);
    assert.equal(imageEvent.data.outputs.savedFiles[0].url, imageEvent.data.outputs.result[0]);
    assert.equal(Array.isArray(imageEvent.data.outputs.savedPaths), true);
    assert.equal(imageEvent.data.outputs.savedPaths.length, 1);
    assert.equal(fs.existsSync(imageEvent.data.outputs.savedPaths[0]), true);
    assert.equal(
      fs.readFileSync(imageEvent.data.outputs.savedPaths[0]).toString('base64'),
      imagePayload,
    );

    const chatEvents = [];
    await executeWorkflow(
      {
        nodes: [
          { id: 'ai-chat', type: 'ai', data: { model: 'demo-chat-model', mode: 'chat', systemPrompt: 'say hi' } },
        ],
        edges: [],
      },
      {
        apiKey: 'demo-key',
        baseUrl: 'https://example.com',
        providerConfig: {
          authType: 'bearer',
          chatEndpoint: '/v1/chat/completions',
        },
        projectModels: [
          {
            id: 'demo-chat-model',
            modelId: 'demo-chat-model',
            type: 'chat',
            enabled: true,
            endpointMode: 'category',
            endpointCategory: 'chat',
          },
        ],
        generationRecords: new Map(),
        scope,
      },
      (event, data) => chatEvents.push({ event, data }),
    );

    const chatEvent = chatEvents.find(
      ({ event, data }) => event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED && data.nodeId === 'ai-chat',
    );
    assert.ok(chatEvent);
    assert.equal(chatEvent.data.outputs.result, 'standalone chat reply');
    assert.equal(Array.isArray(chatEvent.data.outputs.savedFiles), true);
    assert.equal(chatEvent.data.outputs.savedFiles.length, 1);
    assert.match(chatEvent.data.outputs.savedFiles[0].url, /^\/api\/outputs\/text\/ai_.+\.txt$/);
    assert.equal(Array.isArray(chatEvent.data.outputs.savedPaths), true);
    assert.equal(chatEvent.data.outputs.savedPaths.length, 1);
    assert.equal(fs.existsSync(chatEvent.data.outputs.savedPaths[0]), true);
    assert.equal(fs.readFileSync(chatEvent.data.outputs.savedPaths[0], 'utf8'), 'standalone chat reply');

    const savedImageFiles = fs
      .readdirSync(path.join(scopedPaths.generatedDir, 'images'))
      .filter((name) => name.endsWith('.png'));
    const savedTextFiles = fs
      .readdirSync(path.join(scopedPaths.generatedDir, 'text'))
      .filter((name) => name.endsWith('.txt'));
    assert.equal(savedImageFiles.length, 1);
    assert.equal(savedTextFiles.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousConfigDir === undefined) {
      delete process.env.APP_CONFIG_DIR;
    } else {
      process.env.APP_CONFIG_DIR = previousConfigDir;
    }
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
});

test('ai -> io pipeline does not double-save generated outputs to disk', async () => {
  const originalFetch = globalThis.fetch;
  const previousConfigDir = process.env.APP_CONFIG_DIR;
  const storageRoot = createStorageDir('ai-io-no-double-save');
  process.env.APP_CONFIG_DIR = storageRoot;
  const scope = { userId: 'no-double-save-user', workspaceId: 'default', runtimeMode: 'local-web' };
  const scopedPaths = ensureScopedStorageDirectories(scope);

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('single-save-image').toString('base64') }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  try {
    const events = [];
    await executeWorkflow(
      {
        nodes: [
          { id: 'prompt', type: 'io', data: { content: 'draw a lighthouse' } },
          { id: 'ai-image', type: 'ai', data: { model: 'demo-image-model', mode: 'image', n: 1 } },
          { id: 'output', type: 'io', data: {} },
        ],
        edges: [
          { id: 'e1', source: 'prompt', sourceHandle: 'result', target: 'ai-image', targetHandle: 'input' },
          { id: 'e2', source: 'ai-image', sourceHandle: 'result', target: 'output', targetHandle: 'input' },
        ],
      },
      {
        apiKey: 'demo-key',
        baseUrl: 'https://example.com',
        providerConfig: {
          authType: 'bearer',
          imageEndpoint: '/v1/images/generations',
          imageEditEndpoint: '/v1/images/edits',
        },
        projectModels: [
          {
            id: 'demo-image-model',
            modelId: 'demo-image-model',
            type: 'image',
            enabled: true,
            endpointMode: 'category',
            endpointCategory: 'image',
          },
        ],
        generationRecords: new Map(),
        scope,
      },
      (event, data) => events.push({ event, data }),
    );

    const aiEvent = events.find(
      ({ event, data }) => event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED && data.nodeId === 'ai-image',
    );
    const ioEvent = events.find(
      ({ event, data }) => event === WORKFLOW_SSE_EVENTS.NODE_COMPLETED && data.nodeId === 'output',
    );

    assert.ok(aiEvent);
    assert.equal(Array.isArray(aiEvent.data.outputs.result), true);
    assert.match(aiEvent.data.outputs.result[0], /^\/api\/outputs\/images\/ai_.+\.png$/);
    assert.equal(aiEvent.data.outputs.savedFiles.length, 1);
    assert.ok(ioEvent);
    assert.equal(ioEvent.data.outputs.result, aiEvent.data.outputs.result[0]);
    assert.equal(ioEvent.data.outputs.savedFiles.length, 1);
    assert.equal(ioEvent.data.outputs.savedPaths.length, 1);
    assert.equal(fs.existsSync(ioEvent.data.outputs.savedPaths[0]), true);

    const imagesDir = path.join(scopedPaths.generatedDir, 'images');
    const savedImageFiles = fs.readdirSync(imagesDir).filter((name) => name.endsWith('.png'));
    assert.equal(savedImageFiles.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousConfigDir === undefined) {
      delete process.env.APP_CONFIG_DIR;
    } else {
      process.env.APP_CONFIG_DIR = previousConfigDir;
    }
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
});

test('collectInputs passes all AI array outputs by default and narrows when selectedOutputIndices is set', () => {
  const nodes = [
    { id: 'ai-src', type: 'ai', data: { mode: 'image' } },
    { id: 'ai-dst', type: 'ai', data: { mode: 'image', prompt: 'combine' } },
  ];
  const edges = [
    { id: 'e1', source: 'ai-src', sourceHandle: 'result', target: 'ai-dst', targetHandle: 'input' },
  ];
  const outputs = {
    'ai-src': { result: ['img1.png', 'img2.png', 'img3.png', 'img4.png'] },
  };

  // Default: full automation passthrough
  const fullInputs = collectInputs(nodes[1], edges, outputs, nodes);
  assert.deepEqual(fullInputs.input, ['img1.png', 'img2.png', 'img3.png', 'img4.png']);

  // Manual multi-selection subset
  nodes[0].data.selectedOutputIndices = [2, 0];
  const subsetInputs = collectInputs(nodes[1], edges, outputs, nodes);
  assert.deepEqual(subsetInputs.input, ['img1.png', 'img3.png']);

  // Single selection unwraps cleanly
  nodes[0].data.selectedOutputIndices = [1];
  const singleInputs = collectInputs(nodes[1], edges, outputs, nodes);
  assert.equal(singleInputs.input, 'img2.png');
});
