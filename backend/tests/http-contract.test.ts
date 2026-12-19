// @ts-nocheck

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { ConflictError } from '../src/app/errors/app-error.ts';
import { APP_VERSION } from '../src/platform/runtime/version.ts';
import {
  assertEnvelopeShape,
  createTestServer as createRuntimeTestServer,
  requestJson,
} from './helpers/runtime-test.ts';

const createTestServer = (name, options = {}) =>
  createRuntimeTestServer(name, { prefix: 'http-contract', queryKey: 'httpContract', ...options });

test('HTTP contract: Seedream has its own JSON and multipart requests', async (t) => {
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#0066ff' } })
    .png()
    .toBuffer();
  const b64 = png.toString('base64');
  const requests = [];
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const contentType = req.headers['content-type'];
    const body = contentType?.startsWith('multipart/')
      ? await new Response(raw, { headers: { 'Content-Type': contentType } }).formData()
      : JSON.parse(raw.toString('utf8'));
    requests.push({ path: req.url, body });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const result = JSON.stringify({ data: [{ b64_json: b64 }] });
    res.end(body.prompt === 'missing envelope tail' ? result.slice(0, -3) : result);
  });
  await once(upstream.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise((resolve) => upstream.close(resolve)));
  const { server, baseUrl, restoreEnv } = await createTestServer('seedream');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    restoreEnv();
  });
  const settings = await requestJson(baseUrl, '/api/settings/studio', {
    method: 'PUT',
    body: JSON.stringify({
      runtime: {
        activeConfigId: 'relay',
        outboundProxy: { mode: 'direct' },
        configs: [
          {
            id: 'relay',
            name: 'Relay',
            base: `http://127.0.0.1:${upstream.address().port}`,
            apiKey: 'test-key',
            providerConfig: { imageEndpoint: '/relay/generate', imageEditEndpoint: '/relay/edit' },
            projectModels: [
              { modelId: 'seedream-5.5', type: 'image', endpointMode: 'category', endpointCategory: 'image' },
            ],
          },
        ],
      },
    }),
  });
  assert.equal(settings.status, 200);
  const route = '/api/images/seedream-5.5';
  const common = { model: 'seedream-5.5', prompt: 'test image' };
  const sendJson = (fields) =>
    requestJson(baseUrl, route, {
      method: 'POST',
      body: JSON.stringify({ ...common, ...fields }),
    });

  const sized = await sendJson({ size: '2048x1152', quality: 'standard' });
  assert.equal(sized.status, 200, JSON.stringify(sized.body));
  assert.equal(sized.body.data.b64_json, b64);
  assert.equal(requests[0].path, '/relay/generate');
  assert.deepEqual(requests[0].body, { ...common, size: '1.5K', ratio: '16:9', n: 1, response_format: 'b64_json' });
  const archived = await fetch(baseUrl + sized.body.data.images[0]);
  assert.equal(archived.status, 200);
  assert.deepEqual(Buffer.from(await archived.arrayBuffer()), png);

  const defaults = await sendJson({ response_format: 'url' });
  assert.equal(defaults.status, 200);
  assert.equal(defaults.body.data.b64_json, undefined);
  assert.equal(requests[1].body.ratio, '1:1');

  const form = new FormData();
  for (const [key, value] of Object.entries(common)) form.set(key, value);
  form.set('aspect_ratio', 'auto');
  form.set('size', '4K');
  const file = new Blob([png], { type: 'image/png' });
  form.append('image[]', file, 'one.png');
  form.append('image', file, 'two.png');
  const edit = await fetch(baseUrl + route, { method: 'POST', body: form });
  const editResult = await edit.json();
  assert.equal(edit.status, 200, JSON.stringify(editResult));
  assert.equal(editResult.data.b64_json, b64);
  assert.equal(requests[2].path, '/relay/edit');
  assert.equal(requests[2].body.get('ratio'), 'auto');
  assert.equal(requests[2].body.get('response_format'), 'b64_json');
  assert.equal(requests[2].body.get('size'), '4K');
  assert.equal(requests[2].body.getAll('image[]').length, 2);

  for (const invalid of [
    { size: '8K' },
    { ratio: 'auto', size: '1024x1024' },
    { size: '1792x1024' },
    { n: 2 },
    { mask: 'obsolete' },
  ]) {
    assert.equal((await sendJson(invalid)).status, 400);
  }
  form.delete('image[]');
  form.set('image', new Blob(['invalid PNG'], { type: 'image/png' }), 'bad.png');
  const corrupt = await fetch(baseUrl + route, { method: 'POST', body: form });
  assert.equal(corrupt.status, 400);
  assert.equal(requests.length, 3);

  const recovered = await sendJson({ prompt: 'missing envelope tail' });
  assert.equal(recovered.status, 200);
  assert.equal(requests.length, 4);
  assert.equal(recovered.body.data.b64_json, b64);
  const restored = await fetch(baseUrl + recovered.body.data.images[0]);
  assert.deepEqual(Buffer.from(await restored.arrayBuffer()), png);
});

test('HTTP contract: settings endpoints use unified envelope', async () => {
  const { server, baseUrl } = await createTestServer('settings');
  try {
    await requestJson(baseUrl, '/api/settings/studio', {
      method: 'PUT',
      body: JSON.stringify({
        runtime: {
          activeConfigId: 'default',
          configs: [
            { id: 'default', name: 'Primary', base: 'https://api.openai.com/v1', apiKey: 'sk-secret', models: [] },
          ],
        },
      }),
    });

    const initial = await requestJson(baseUrl, '/api/settings/studio');
    assert.equal(initial.status, 200);
    assert.equal(initial.body.success, true);
    assert.equal(initial.body.data.ui.theme, 'dark');
    assert.equal(initial.body.data.runtime.configs[0].apiKey, '');
    assert.equal(initial.body.data.runtime.configs[0].apiKeySet, true);

    const publicSettings = await requestJson(baseUrl, '/api/settings');
    assert.equal(publicSettings.status, 200);
    assert.equal(publicSettings.body.success, true);
    assert.equal(publicSettings.body.data.apiKey, undefined);

    const updated = await requestJson(baseUrl, '/api/settings/studio', {
      method: 'PUT',
      body: JSON.stringify({ ui: { theme: 'light' } }),
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.success, true);
    assert.equal(updated.body.data.ui.theme, 'light');
    assert.equal(updated.body.data.runtime.configs[0].apiKey, '');
    assert.equal(updated.body.data.runtime.configs[0].apiKeySet, true);

    const invalid = await requestJson(baseUrl, '/api/settings/studio', {
      method: 'PUT',
      body: JSON.stringify([]),
    });
    assert.equal(invalid.status, 400);
    assertEnvelopeShape(invalid.body);
    assert.equal(invalid.body.success, false);
    assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: SPA fallback keeps unknown API routes on JSON errors', async () => {
  const previousFrontendDist = process.env.APP_FRONTEND_DIST;
  let frontendDist = '';
  const { server, baseUrl } = await createTestServer('unknown-api-route', {
    prepareStorage(root) {
      frontendDist = path.join(root, 'frontend-dist');
      fs.mkdirSync(frontendDist, { recursive: true });
      fs.writeFileSync(path.join(frontendDist, 'index.html'), '<!DOCTYPE html><title>SueLr Studio</title>');
      process.env.APP_FRONTEND_DIST = frontendDist;
    },
  });
  try {
    const response = await fetch(`${baseUrl}/api/route-that-does-not-exist`);
    const contentType = response.headers.get('content-type') || '';
    const body = await response.json();
    const pageResponse = await fetch(`${baseUrl}/workflow/demo`);
    const pageBody = await pageResponse.text();

    assert.equal(response.status, 404);
    assert.match(contentType, /application\/json/);
    assertEnvelopeShape(body);
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'API_ROUTE_NOT_FOUND');
    assert.match(body.error.message, /GET \/api\/route-that-does-not-exist/);
    assert.equal(pageResponse.status, 200);
    assert.match(pageResponse.headers.get('content-type') || '', /text\/html/);
    assert.match(pageBody, /SueLr Studio/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (previousFrontendDist === undefined) {
      delete process.env.APP_FRONTEND_DIST;
    } else {
      process.env.APP_FRONTEND_DIST = previousFrontendDist;
    }
  }
});

test('HTTP contract: restart backend endpoint uses unified envelopes', async () => {
  const { server, baseUrl } = await createTestServer('settings-restart');
  try {
    const { settingsService } = await import('../src/modules/settings/settings.service.ts');
    const originalRequestBackendRestart = settingsService.requestBackendRestart;

    try {
      settingsService.requestBackendRestart = async () => ({ mode: 'watch' });
      const success = await requestJson(baseUrl, '/api/settings/restart-backend', {
        method: 'POST',
      });
      assert.equal(success.status, 200);
      assertEnvelopeShape(success.body);
      assert.deepEqual(success.body, { success: true, data: { mode: 'watch' } });

      settingsService.requestBackendRestart = async () => {
        throw new ConflictError('PROJECT_BUSY', '项目正在运行中，请稍后再试');
      };
      const conflict = await requestJson(baseUrl, '/api/settings/restart-backend', {
        method: 'POST',
      });
      assert.equal(conflict.status, 409);
      assertEnvelopeShape(conflict.body);
      assert.equal(conflict.body.success, false);
      assert.equal(conflict.body.error.code, 'PROJECT_BUSY');
      assert.equal(conflict.body.error.message, '项目正在运行中，请稍后再试');
    } finally {
      settingsService.requestBackendRestart = originalRequestBackendRestart;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: health and status endpoints expose runtime baseline payloads', async () => {
  const { server, baseUrl } = await createTestServer('runtime-baseline');
  try {
    const health = await requestJson(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assertEnvelopeShape(health.body);
    assert.equal(health.body.data.status, 'ok');
    assert.equal(health.body.data.version, APP_VERSION);
    assert.equal(typeof health.body.data.timestamp, 'number');

    const status = await requestJson(baseUrl, '/api/status');
    assert.equal(status.status, 200);
    assertEnvelopeShape(status.body);
    assert.equal(status.body.data.ok, true);
    assert.equal(status.body.data.version, APP_VERSION);
    assert.equal(status.body.data.runtime.mode, 'local-web');
    assert.equal(status.body.data.runtime.canSelectDirectory, true);
    assert.equal(status.body.data.runtime.canRestartBackend, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: runtime capabilities endpoint returns envelope-only payloads', async () => {
  const { server, baseUrl } = await createTestServer('runtime-capabilities');
  try {
    const runtime = await requestJson(baseUrl, '/api/capabilities/runtime');
    assert.equal(runtime.status, 200);
    assertEnvelopeShape(runtime.body);
    assert.deepEqual(runtime.body.data, {
      mode: 'local-web',
      canSelectDirectory: true,
      canRestartBackend: true,
      hasEmbeddedShell: false,
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: generated outputs can be cleared from the server', async () => {
  const fs = await import('fs');
  const path = await import('path');
  const { server, baseUrl } = await createTestServer('clear-generated-outputs');
  try {
    const { STORAGE_PATHS } = await import(`../src/platform/storage/index.ts?test=${Date.now()}`);
    const outputDir = path.join(STORAGE_PATHS.generatedDir, 'text');
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(path.join(outputDir, 'clear-me.txt'), 'temporary output');

    const listedBefore = await requestJson(baseUrl, '/api/files/generated');
    assert.equal(listedBefore.status, 200);
    assert.equal(Array.isArray(listedBefore.body.data), true);
    assert.equal(
      listedBefore.body.data.some((item) => item.name === 'clear-me.txt'),
      true,
    );

    const cleared = await requestJson(baseUrl, '/api/files/generated', {
      method: 'DELETE',
    });
    assert.equal(cleared.status, 200);
    assertEnvelopeShape(cleared.body);
    assert.equal(typeof cleared.body.data.removed, 'number');
    assert.equal(cleared.body.data.removed >= 1, true);

    const listedAfter = await requestJson(baseUrl, '/api/files/generated');
    assert.equal(listedAfter.status, 200);
    assert.equal(
      listedAfter.body.data.some((item) => item.name === 'clear-me.txt'),
      false,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: generated outputs list only files added after backend startup', async () => {
  const fs = await import('fs');
  const path = await import('path');
  const oldTimestamp = new Date('2000-01-01T00:00:00.000Z');
  const { server, baseUrl } = await createTestServer('generated-list-current-session', {
    prepareStorage(root) {
      const outputDir = path.join(root, 'files', 'generated', 'images');
      fs.mkdirSync(outputDir, { recursive: true });
      const oldFile = path.join(outputDir, 'previous-session.png');
      fs.writeFileSync(oldFile, 'old output');
      fs.utimesSync(oldFile, oldTimestamp, oldTimestamp);
    },
  });
  try {
    const { STORAGE_PATHS } = await import(`../src/platform/storage/index.ts?test=${Date.now()}`);
    const outputDir = path.join(STORAGE_PATHS.generatedDir, 'images');
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(path.join(outputDir, 'current-session.png'), 'new output');

    const response = await requestJson(baseUrl, '/api/files/generated');
    assert.equal(response.status, 200);
    assertEnvelopeShape(response.body);
    assert.equal(
      response.body.data.some((item) => item.name === 'previous-session.png'),
      false,
    );
    assert.equal(
      response.body.data.some((item) => item.name === 'current-session.png'),
      true,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: settings test-api can resolve stored secrets by configId without exposing host paths', async () => {
  const { server, baseUrl } = await createTestServer('settings-test-api-configid');
  try {
    await requestJson(baseUrl, '/api/settings/studio', {
      method: 'PUT',
      body: JSON.stringify({
        runtime: {
          activeConfigId: 'default',
          configs: [
            { id: 'default', name: 'Stored', base: 'https://api.openai.com/v1', apiKey: 'sk-secret', models: [] },
          ],
        },
      }),
    });

    const { settingsService } = await import('../src/modules/settings/settings.service.ts');
    const originalDiscoverModels = settingsService.discoverModels;

    try {
      settingsService.discoverModels = async (payload) => {
        const runtimeConfig = settingsService.buildRuntimeConfig(payload);
        assert.equal(runtimeConfig.configId, 'default');
        assert.equal(runtimeConfig.apiKey, 'sk-secret');
        return {
          runtimeConfig,
          models: { all: ['gpt-5.5'], chat: ['gpt-5.5'], image: [], video: [] },
        };
      };

      const response = await requestJson(baseUrl, '/api/settings/test-api', {
        method: 'POST',
        body: JSON.stringify({
          configId: 'default',
          apiKey: 'use-stored',
          baseUrl: 'https://api.openai.com/v1',
        }),
      });

      assert.equal(response.status, 200);
      assertEnvelopeShape(response.body);
      assert.deepEqual(response.body.data.models, ['gpt-5.5']);
      assert.equal(JSON.stringify(response.body).includes('D:\\\\'), false);
      assert.equal(JSON.stringify(response.body).includes('/srv/'), false);
    } finally {
      settingsService.discoverModels = originalDiscoverModels;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: CORS rejection stays on the unified error envelope', async () => {
  const { server, baseUrl } = await createTestServer('cors-envelope');
  try {
    const response = await fetch(`${baseUrl}/api/health`, {
      headers: {
        Origin: 'https://blocked.example.com',
      },
    });
    const body = await response.json();

    assert.equal(response.status, 403);
    assertEnvelopeShape(body);
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'CORS_FORBIDDEN');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: settings test-api blocks local provider targets', async () => {
  process.env.APP_HOST = '0.0.0.0';
  const { server, baseUrl } = await createTestServer('settings-ssrf');
  try {
    const blocked = await requestJson(baseUrl, '/api/settings/test-api', {
      method: 'POST',
      body: JSON.stringify({ apiKey: 'demo', baseUrl: 'https://127.0.0.1:3001/v1' }),
    });

    assert.equal(blocked.status, 400);
    assertEnvelopeShape(blocked.body);
    assert.equal(blocked.body.success, false);
    assert.equal(blocked.body.error.code, 'REMOTE_HOST_FORBIDDEN');
  } finally {
    delete process.env.APP_HOST;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: workflows CRUD endpoints return expected envelopes', async () => {
  const { server, baseUrl } = await createTestServer('workflows');
  try {
    const beforeList = await requestJson(baseUrl, '/api/workflows');
    assert.equal(beforeList.status, 200);
    const initialCount = beforeList.body.data.length;

    const created = await requestJson(baseUrl, '/api/workflows', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Contract Workflow',
        nodes: [{ id: 'node-1', type: 'io', data: {} }],
        edges: [],
      }),
    });
    assert.equal(created.status, 200);
    assert.equal(created.body.success, true);
    assert.equal(created.body.data.name, 'Contract Workflow');
    assert.ok(created.body.data.id.startsWith('wf_'));

    const workflowId = created.body.data.id;
    const listed = await requestJson(baseUrl, '/api/workflows');
    assert.equal(listed.status, 200);
    assert.equal(listed.body.success, true);
    assert.equal(listed.body.data.length, initialCount + 1);
    assert.ok(listed.body.data.some((workflow) => workflow.id === workflowId));

    const fetched = await requestJson(baseUrl, `/api/workflows/${workflowId}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.success, true);
    assert.equal(fetched.body.data.id, workflowId);

    const exported = await requestJson(baseUrl, `/api/workflows/${workflowId}/export`);
    assert.equal(exported.status, 200);
    assert.equal(exported.body.success, true);
    assert.equal(exported.body.data.id, workflowId);

    const imported = await requestJson(baseUrl, '/api/workflows/import?generateNewId=true', {
      method: 'POST',
      body: JSON.stringify(exported.body.data),
    });
    assert.equal(imported.status, 200);
    assert.equal(imported.body.success, true);
    assertEnvelopeShape(imported.body);
    assert.equal(imported.body.data.workflow.name, 'Contract Workflow');
    assert.equal(imported.body.data.report.result, 'imported_with_warnings');

    const beforeDraftList = await requestJson(baseUrl, '/api/workflows');
    const draftImported = await requestJson(baseUrl, '/api/workflows/import/draft', {
      method: 'POST',
      body: JSON.stringify(exported.body.data),
    });
    assert.equal(draftImported.status, 200);
    assert.equal(draftImported.body.success, true);
    assertEnvelopeShape(draftImported.body);
    assert.equal(draftImported.body.data.workflow.name, 'Contract Workflow');
    assert.notEqual(draftImported.body.data.workflow.id, workflowId);
    assert.equal(draftImported.body.data.report.result, 'imported_with_warnings');
    assert.ok(Array.isArray(draftImported.body.data.report.warnings));
    assert.ok(Array.isArray(draftImported.body.data.report.rejectedFields));
    const afterDraftList = await requestJson(baseUrl, '/api/workflows');
    assert.equal(afterDraftList.body.data.length, beforeDraftList.body.data.length);
    assert.equal(
      afterDraftList.body.data.some((workflow) => workflow.id === draftImported.body.data.workflow.id),
      false,
    );

    const conflict = await requestJson(baseUrl, '/api/workflows/import?mode=preserve_id', {
      method: 'POST',
      body: JSON.stringify(exported.body.data),
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.success, false);
    assert.equal(conflict.body.error.code, 'WORKFLOW_IMPORT_CONFLICT');

    const overwritten = await requestJson(baseUrl, '/api/workflows/import?mode=overwrite', {
      method: 'POST',
      body: JSON.stringify(exported.body.data),
    });
    assert.equal(overwritten.status, 200);
    assert.equal(overwritten.body.success, true);
    assertEnvelopeShape(overwritten.body);
    assert.equal(overwritten.body.data.workflow.id, workflowId);

    const deleted = await requestJson(baseUrl, `/api/workflows/${workflowId}`, {
      method: 'DELETE',
    });
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body, { success: true, data: null });

    const missing = await requestJson(baseUrl, `/api/workflows/${workflowId}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.success, false);
    assert.equal(missing.body.error.code, 'WORKFLOW_NOT_FOUND');

    const invalidId = await requestJson(baseUrl, '/api/workflows/%20');
    assert.equal(invalidId.status, 400);
    assertEnvelopeShape(invalidId.body);
    assert.equal(invalidId.body.error.code, 'VALIDATION_ERROR');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: upload endpoint returns envelope-only payloads', async () => {
  const { server, baseUrl } = await createTestServer('upload');
  try {
    const formData = new FormData();
    formData.append('file', new Blob(['fake png bytes'], { type: 'image/png' }), 'sample.png');

    const response = await fetch(`${baseUrl}/api/files/upload`, {
      method: 'POST',
      body: formData,
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assertEnvelopeShape(body);
    assert.equal(body.success, true);
    assert.equal(body.data.fileName, 'sample.png');
    assert.equal(body.data.mimeType, 'image/png');
    assert.match(body.data.url, /^\/api\/files\//);
    assert.equal(body.url, undefined);
    assert.equal(body.fileName, undefined);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: upload endpoint rejects files without a basename', async () => {
  const { server, baseUrl } = await createTestServer('upload-missing-basename');
  try {
    const formData = new FormData();
    formData.append('file', new Blob(['fake png bytes'], { type: 'image/png' }), '.png');

    const response = await fetch(`${baseUrl}/api/files/upload`, {
      method: 'POST',
      body: formData,
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assertEnvelopeShape(body);
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'UPLOAD_FAILED');
    assert.equal(body.error.message, '文件无文件名，请重命名后重新上传');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: assistant image save returns envelope-only payloads', async () => {
  const { server, baseUrl } = await createTestServer('assistant-images');
  try {
    const saved = await requestJson(baseUrl, '/api/assistant/images', {
      method: 'POST',
      body: JSON.stringify({
        id: 'image-contract',
        prompt: 'phase 2',
        model: 'demo-image-model',
        ts: Date.now(),
        url: 'https://example.com/image.png',
      }),
    });

    assert.equal(saved.status, 200);
    assertEnvelopeShape(saved.body);
    assert.equal(saved.body.success, true);
    assert.equal(saved.body.data.localUrl, 'https://example.com/image.png');
    assert.equal(saved.body.localUrl, undefined);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: assistant conversation endpoints stay on envelope-only responses', async () => {
  const { server, baseUrl } = await createTestServer('assistant-conversations');
  try {
    const updatedAt = Date.now();
    const conversations = [
      {
        id: 'conv-contract',
        title: 'Phase 2 Contract',
        messages: [{ role: 'user', content: 'hello' }],
        updatedAt,
      },
    ];

    const saved = await requestJson(baseUrl, '/api/assistant/conversations', {
      method: 'POST',
      body: JSON.stringify(conversations),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body, { success: true, data: null });

    const listed = await requestJson(baseUrl, '/api/assistant/conversations');
    assert.equal(listed.status, 200);
    assertEnvelopeShape(listed.body);
    assert.equal(Array.isArray(listed.body.data), true);
    assert.equal(listed.body.data[0].id, 'conv-contract');
    assert.deepEqual(listed.body.data[0].msgs, [{ role: 'user', content: 'hello' }]);
    assert.equal(listed.body.data[0].ts, updatedAt);
    assert.equal(listed.body.data[0].messages, undefined);
    assert.equal(listed.body.data[0].updatedAt, undefined);
    assert.equal(listed.body.messages, undefined);

    const deleted = await requestJson(baseUrl, '/api/assistant/conversations/conv-contract', {
      method: 'DELETE',
    });
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body, { success: true, data: null });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: assistant generated file route rejects invalid relative paths', async () => {
  const { server, baseUrl } = await createTestServer('assistant-files-validation');
  try {
    const invalid = await requestJson(baseUrl, '/api/assistant/files/assistant-images%5C..%5Coutside.png');
    assert.equal(invalid.status, 400);
    assertEnvelopeShape(invalid.body);
    assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: file delete route rejects unsafe filenames', async () => {
  const { server, baseUrl } = await createTestServer('files-validation');
  try {
    const invalid = await requestJson(baseUrl, '/api/files/.env', {
      method: 'DELETE',
    });
    assert.equal(invalid.status, 400);
    assertEnvelopeShape(invalid.body);
    assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: execution status and cancel use runId routes', async () => {
  const { server, baseUrl } = await createTestServer('execution-runs');
  try {
    const created = await requestJson(baseUrl, '/api/workflows', {
      method: 'POST',
      body: JSON.stringify({
        id: 'wf_execution_run',
        name: 'Execution Run Workflow',
        nodes: [{ id: 'node-1', type: 'io', position: { x: 0, y: 0 }, data: { content: 'hello' } }],
        edges: [],
        settings: {},
      }),
    });
    assert.equal(created.status, 200);

    const response = await fetch(`${baseUrl}/api/execute/wf_execution_run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'draft',
        nodes: [{ id: 'node-1', type: 'io', position: { x: 0, y: 0 }, data: { content: 'hello' } }],
        edges: [],
      }),
    });

    assert.equal(response.status, 200);
    const body = await response.text();
    const match = body.match(/event: workflow_snapshot_built\ndata: (.+?)\n\n/s);
    assert.ok(match);
    const snapshot = JSON.parse(match[1]);
    assert.equal(typeof snapshot.runId, 'string');
    assert.equal(body.includes('/srv/'), false);
    assert.equal(body.includes('D:\\'), false);
    const logMatch = body.match(/event: workflow_log\ndata: (.+?)\n\n/s);
    assert.ok(logMatch);
    const workflowLog = JSON.parse(logMatch[1]);
    assert.deepEqual(workflowLog, { runId: workflowLog.runId });

    const status = await requestJson(baseUrl, `/api/execute/runs/${snapshot.runId}/status`);
    assert.equal(status.status, 200);
    assert.equal(status.body.success, true);
    assert.equal(status.body.data.runId, snapshot.runId);

    const cancel = await requestJson(baseUrl, `/api/execute/runs/${snapshot.runId}/cancel`, {
      method: 'POST',
    });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.success, true);
    assert.equal(cancel.body.data.runId, snapshot.runId);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: generated outputs listing does not expose absolute host paths', async () => {
  const fs = await import('fs');
  const path = await import('path');
  const { server, baseUrl } = await createTestServer('generated-list-public');
  try {
    const { STORAGE_PATHS } = await import(`../src/platform/storage/index.ts?test=${Date.now()}`);
    const outputDir = path.join(STORAGE_PATHS.generatedDir, 'images');
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(path.join(outputDir, 'public-check.txt'), 'ok');

    const response = await requestJson(baseUrl, '/api/files/generated');
    assert.equal(response.status, 200);
    assertEnvelopeShape(response.body);
    const item = response.body.data.find((entry) => entry.name === 'public-check.txt');
    assert.ok(item);
    assert.equal('absolutePath' in item, false);
    assert.equal('filePath' in item, false);
    assert.equal(JSON.stringify(item).includes('/srv/'), false);
    assert.equal(JSON.stringify(item).includes('D:\\\\'), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: capabilities chat route returns envelope-only payloads', async () => {
  const { server, baseUrl } = await createTestServer('capabilities-chat');
  try {
    const { capabilitiesService } = await import('../src/modules/capabilities/capabilities.service.ts');
    const originalChat = capabilitiesService.chat;
    capabilitiesService.chat = async () => ({
      id: 'chatcmpl-contract',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'contract ok' },
        },
      ],
    });

    try {
      const success = await requestJson(baseUrl, '/api/capabilities/chat', {
        method: 'POST',
        body: JSON.stringify({
          model: 'demo-chat-model',
          messages: [{ role: 'user', content: 'ping' }],
        }),
      });

      assert.equal(success.status, 200);
      assertEnvelopeShape(success.body);
      assert.equal(success.body.data.id, 'chatcmpl-contract');
      assert.equal(success.body.id, undefined);

      const missingModel = await requestJson(baseUrl, '/api/capabilities/chat', {
        method: 'POST',
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'ping' }],
        }),
      });
      assert.equal(missingModel.status, 400);
      assertEnvelopeShape(missingModel.body);
      assert.equal(missingModel.body.error.code, 'VALIDATION_ERROR');
    } finally {
      capabilitiesService.chat = originalChat;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: capabilities chat stream route forwards SSE payloads', async () => {
  const { server, baseUrl } = await createTestServer('capabilities-chat-stream');
  try {
    const { capabilitiesService } = await import('../src/modules/capabilities/capabilities.service.ts');
    const originalChatStream = capabilitiesService.chatStream;
    capabilitiesService.chatStream = async () =>
      new Response(
        'data: {"choices":[{"delta":{"content":"hel"}}]}\n\n' +
          'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\n' +
          'data: [DONE]\n\n',
        {
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        },
      );

    try {
      const response = await fetch(`${baseUrl}/api/capabilities/chat?stream=true`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'demo-chat-model',
          messages: [{ role: 'user', content: 'ping' }],
          stream: true,
        }),
      });

      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') || '', /text\/event-stream/i);
      const body = await response.text();
      assert.match(body, /data: \{"choices":\[\{"delta":\{"content":"hel"\}\}\]\}/);
      assert.match(body, /data: \[DONE\]/);
    } finally {
      capabilitiesService.chatStream = originalChatStream;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: capabilities chat stream route wraps JSON upstream as SSE events', async () => {
  const { server, baseUrl } = await createTestServer('capabilities-chat-stream-json');
  try {
    const { capabilitiesService } = await import('../src/modules/capabilities/capabilities.service.ts');
    const originalChatStream = capabilitiesService.chatStream;
    capabilitiesService.chatStream = async () =>
      new Response(
        JSON.stringify({
          id: 'chatcmpl-json-fallback',
          choices: [{ message: { role: 'assistant', content: 'json fallback' }, finish_reason: 'stop' }],
        }),
        {
          headers: { 'Content-Type': 'application/json' },
        },
      );

    try {
      const response = await fetch(`${baseUrl}/api/capabilities/chat?stream=true`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'demo-chat-model',
          messages: [{ role: 'user', content: 'ping' }],
          stream: true,
        }),
      });

      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') || '', /text\/event-stream/i);
      const body = await response.text();
      assert.match(body, /data: \{"id":"chatcmpl-json-fallback","choices":\[/);
      assert.match(body, /data: \[DONE\]/);
    } finally {
      capabilitiesService.chatStream = originalChatStream;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: capabilities image route returns envelope-only payloads', async () => {
  const { server, baseUrl } = await createTestServer('capabilities-image');
  try {
    const { capabilitiesService } = await import('../src/modules/capabilities/capabilities.service.ts');
    const originalImage = capabilitiesService.image;
    let receivedOptions = null;
    capabilitiesService.image = async (_body, options) => {
      receivedOptions = options;
      return {
        images: ['https://example.com/generated.png'],
        request: { model: 'demo-image-model' },
      };
    };

    try {
      const success = await requestJson(baseUrl, '/api/capabilities/image', {
        method: 'POST',
        body: JSON.stringify({ model: 'demo-image-model', prompt: 'phase 2 image' }),
      });

      assert.equal(success.status, 200);
      assertEnvelopeShape(success.body);
      assert.deepEqual(success.body, {
        success: true,
        data: {
          images: ['https://example.com/generated.png'],
          request: { model: 'demo-image-model' },
        },
      });
      assert.equal(success.body.images, undefined);
      assert.equal(success.body.request, undefined);
      assert.equal(receivedOptions?.signal instanceof AbortSignal, true);
    } finally {
      capabilitiesService.image = originalImage;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: capabilities image route rejects invalid request bodies', async () => {
  const { server, baseUrl } = await createTestServer('capabilities-image-validation');
  try {
    const cases = [
      {
        name: 'missing prompt',
        body: { model: 'demo-image-model' },
        message: 'prompt 不能为空',
      },
      {
        name: 'invalid image array',
        body: { model: 'demo-image-model', prompt: 'phase 2 image', image: 'https://example.com/image.png' },
        message: 'image 必须为数组',
      },
      {
        name: 'invalid image url',
        body: { model: 'demo-image-model', prompt: 'phase 2 image', image: ['file:///tmp/image.png'] },
        message: 'image[0] 不是允许的图片链接格式',
      },
      {
        name: 'invalid mask url',
        body: { model: 'demo-image-model', prompt: 'phase 2 image', mask: 'data:text/plain;base64,Zm9v' },
        message: 'mask 不是允许的图片链接格式',
      },
      {
        name: 'invalid n',
        body: { model: 'demo-image-model', prompt: 'phase 2 image', n: 0 },
        message: 'n 必须在 1 到 10 之间',
      },
    ];

    for (const item of cases) {
      const invalid = await requestJson(baseUrl, '/api/capabilities/image', {
        method: 'POST',
        body: JSON.stringify(item.body),
      });
      assert.equal(invalid.status, 400, item.name);
      assertEnvelopeShape(invalid.body);
      assert.equal(invalid.body.error.code, 'VALIDATION_ERROR', item.name);
      assert.equal(invalid.body.error.message, item.message, item.name);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: capabilities video route preserves long data URLs', async () => {
  const { server, baseUrl } = await createTestServer('capabilities-video-data-url');
  try {
    const { capabilitiesService } = await import('../src/modules/capabilities/capabilities.service.ts');
    const originalSubmitVideo = capabilitiesService.submitVideo;
    let receivedImageUrl = '';
    capabilitiesService.submitVideo = async (body) => {
      receivedImageUrl = body.image_url;
      return { mode: 'poll', taskId: 'task-data-url' };
    };

    try {
      const imageUrl = `data:image/jpeg;base64,${'A'.repeat(4096)}`;
      const success = await requestJson(baseUrl, '/api/capabilities/video', {
        method: 'POST',
        body: JSON.stringify({
          model: 'demo-video-model',
          prompt: 'phase 2 video',
          image_url: imageUrl,
        }),
      });

      assert.equal(success.status, 200);
      assertEnvelopeShape(success.body);
      assert.equal(receivedImageUrl, imageUrl);
      assert.equal(success.body.data.taskId, 'task-data-url');
    } finally {
      capabilitiesService.submitVideo = originalSubmitVideo;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: images generate route returns envelope-only payloads', async () => {
  const { server, baseUrl } = await createTestServer('images-generate');
  try {
    const { imagesService } = await import('../src/modules/images/images.service.ts');
    const originalGenerate = imagesService.generate;
    let receivedOptions = null;
    imagesService.generate = async (_body, options) => {
      receivedOptions = options;
      return {
        images: ['https://example.com/generated.png'],
        request: { model: 'demo-image-model' },
      };
    };

    try {
      const success = await requestJson(baseUrl, '/api/images/generate', {
        method: 'POST',
        body: JSON.stringify({ model: 'demo-image-model', prompt: 'phase 2 image' }),
      });

      assert.equal(success.status, 200);
      assertEnvelopeShape(success.body);
      assert.deepEqual(success.body, {
        success: true,
        data: {
          images: ['https://example.com/generated.png'],
          request: { model: 'demo-image-model' },
        },
      });
      assert.equal(success.body.images, undefined);
      assert.equal(success.body.request, undefined);
      assert.equal(receivedOptions?.signal instanceof AbortSignal, true);
    } finally {
      imagesService.generate = originalGenerate;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: images generate route matches capabilities image validation', async () => {
  const { server, baseUrl } = await createTestServer('images-generate-validation');
  try {
    const cases = [
      {
        name: 'missing prompt',
        body: { model: 'demo-image-model' },
      },
      {
        name: 'invalid image url',
        body: { model: 'demo-image-model', prompt: 'phase 2 image', image: ['file:///tmp/image.png'] },
      },
      {
        name: 'invalid n',
        body: { model: 'demo-image-model', prompt: 'phase 2 image', n: 0 },
      },
    ];

    for (const item of cases) {
      const generateInvalid = await requestJson(baseUrl, '/api/images/generate', {
        method: 'POST',
        body: JSON.stringify(item.body),
      });
      const capabilityInvalid = await requestJson(baseUrl, '/api/capabilities/image', {
        method: 'POST',
        body: JSON.stringify(item.body),
      });

      assert.equal(generateInvalid.status, 400, item.name);
      assert.equal(capabilityInvalid.status, 400, item.name);
      assert.deepEqual(generateInvalid.body, capabilityInvalid.body, item.name);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: capabilities video route rejects invalid request bodies', async () => {
  const { server, baseUrl } = await createTestServer('capabilities-video-validation');
  try {
    const cases = [
      {
        name: 'missing model',
        body: { prompt: 'phase 2 video' },
        message: 'model 不能为空',
      },
      {
        name: 'missing input',
        body: { model: 'demo-video-model' },
        message: '视频生成输入不能为空',
      },
      {
        name: 'invalid image urls',
        body: { model: 'demo-video-model', prompt: 'phase 2 video', image_urls: ['data:text/plain;base64,Zm9v'] },
        message: 'image_urls[0] 不是允许的图片链接格式',
      },
      {
        name: 'invalid audio',
        body: { model: 'demo-video-model', prompt: 'phase 2 video', input_audio: 'data:image/png;base64,AAAA' },
        message: 'input_audio 不是允许的音频链接格式',
      },
      {
        name: 'invalid duration',
        body: { model: 'demo-video-model', prompt: 'phase 2 video', duration: 'slow' },
        message: 'duration 必须为数字',
      },
      {
        name: 'unsupported duration',
        body: { model: 'demo-video-model', prompt: 'phase 2 video', duration: 2 },
        message: 'duration 必须为 -1 或 4 到 30 的整数',
      },
    ];

    for (const item of cases) {
      const invalid = await requestJson(baseUrl, '/api/capabilities/video', {
        method: 'POST',
        body: JSON.stringify(item.body),
      });
      assert.equal(invalid.status, 400, item.name);
      assertEnvelopeShape(invalid.body);
      assert.equal(invalid.body.error.code, 'VALIDATION_ERROR', item.name);
      assert.equal(invalid.body.error.message, item.message, item.name);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: capabilities video status route returns envelope-only payloads', async () => {
  const { server, baseUrl } = await createTestServer('capabilities-video-status');
  try {
    const { capabilitiesService } = await import('../src/modules/capabilities/capabilities.service.ts');
    const originalGetVideoStatus = capabilitiesService.getVideoStatus;
    capabilitiesService.getVideoStatus = async (taskId) => ({
      status: 'succeeded',
      taskId,
      output: { video_url: 'https://example.com/video.mp4' },
    });

    try {
      const success = await requestJson(baseUrl, '/api/capabilities/video/task_contract_status');
      assert.equal(success.status, 200);
      assertEnvelopeShape(success.body);
      assert.equal(success.body.data.status, 'succeeded');
      assert.equal(success.body.data.taskId, 'task_contract_status');
      assert.equal(success.body.status, undefined);
    } finally {
      capabilitiesService.getVideoStatus = originalGetVideoStatus;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('HTTP contract: provider-backed routes keep upstream failures on the same safe 502 envelope', async () => {
  const { server, baseUrl } = await createTestServer('provider-failure-envelope');
  try {
    const [{ ProviderError }, { capabilitiesService }, { imagesService }] = await Promise.all([
      import('../src/app/errors/index.ts'),
      import('../src/modules/capabilities/capabilities.service.ts'),
      import('../src/modules/images/images.service.ts'),
    ]);

    const originalChat = capabilitiesService.chat;
    const originalImage = capabilitiesService.image;
    const originalSubmitVideo = capabilitiesService.submitVideo;
    const originalGenerate = imagesService.generate;

    const providerFailure = new ProviderError(
      'UPSTREAM_TIMEOUT',
      '上游真实报错: connect ETIMEDOUT 10.0.0.8:443 /v1/images',
      { upstream: 'sensitive detail' },
    );

    capabilitiesService.chat = async () => {
      throw providerFailure;
    };
    capabilitiesService.image = async () => {
      throw providerFailure;
    };
    capabilitiesService.submitVideo = async () => {
      throw providerFailure;
    };
    imagesService.generate = async () => {
      throw providerFailure;
    };

    try {
      const [chatFailure, imageFailure, videoFailure, generateFailure] = await Promise.all([
        requestJson(baseUrl, '/api/capabilities/chat', {
          method: 'POST',
          body: JSON.stringify({
            model: 'demo-chat-model',
            messages: [{ role: 'user', content: 'ping' }],
          }),
        }),
        requestJson(baseUrl, '/api/capabilities/image', {
          method: 'POST',
          body: JSON.stringify({ model: 'demo-image-model', prompt: 'phase 2 image' }),
        }),
        requestJson(baseUrl, '/api/capabilities/video', {
          method: 'POST',
          body: JSON.stringify({ model: 'demo-video-model', prompt: 'phase 2 video' }),
        }),
        requestJson(baseUrl, '/api/images/generate', {
          method: 'POST',
          body: JSON.stringify({ model: 'demo-image-model', prompt: 'phase 2 image' }),
        }),
      ]);

      for (const failure of [chatFailure, imageFailure, videoFailure, generateFailure]) {
        assert.equal(failure.status, 502);
        assert.deepEqual(failure.body, {
          success: false,
          error: {
            code: 'UPSTREAM_TIMEOUT',
            message: '上游服务请求失败，请检查配置或稍后重试',
          },
        });
        assert.equal(JSON.stringify(failure.body).includes('10.0.0.8'), false);
        assert.equal(JSON.stringify(failure.body).includes('/v1/images'), false);
        assert.equal(JSON.stringify(failure.body).includes('sensitive detail'), false);
      }
    } finally {
      capabilitiesService.chat = originalChat;
      capabilitiesService.image = originalImage;
      capabilitiesService.submitVideo = originalSubmitVideo;
      imagesService.generate = originalGenerate;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
