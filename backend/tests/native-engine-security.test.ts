import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app/create-app.ts';
import { STORAGE_PATHS } from '../src/platform/storage/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..');

function withTempSessionToken(token: string | undefined) {
  const previous = process.env.APP_SESSION_TOKEN;
  if (token === undefined) {
    delete process.env.APP_SESSION_TOKEN;
  } else {
    process.env.APP_SESSION_TOKEN = token;
  }
  return () => {
    if (previous === undefined) {
      delete process.env.APP_SESSION_TOKEN;
    } else {
      process.env.APP_SESSION_TOKEN = previous;
    }
  };
}

async function startTestApp() {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

test('session auth middleware protects all /api surfaces and rejects URL-passed tokens', async () => {
  const token = 'test-native-session-secret-0123456789abcdef';
  const restore = withTempSessionToken(token);
  const { baseUrl, close } = await startTestApp();

  try {
    // Prepare one uploaded file and one generated file inside isolated test storage
    fs.mkdirSync(STORAGE_PATHS.uploadsDir, { recursive: true });
    fs.mkdirSync(STORAGE_PATHS.generatedDir, { recursive: true });
    fs.writeFileSync(path.join(STORAGE_PATHS.uploadsDir, 'sample-auth-check.txt'), 'upload-payload', 'utf8');
    fs.writeFileSync(path.join(STORAGE_PATHS.generatedDir, 'sample-output-check.txt'), 'output-payload', 'utf8');

    const protectedTargets: Array<{ method: string; path: string; body?: string; headers?: Record<string, string> }> = [
      { method: 'GET', path: '/api/health' },
      { method: 'GET', path: '/api/status' },
      { method: 'GET', path: '/api/workflows' },
      { method: 'GET', path: '/api/files/sample-auth-check.txt' },
      { method: 'GET', path: '/api/files/.thumbnails/sample-auth-check.webp' },
      { method: 'GET', path: '/api/outputs/sample-output-check.txt' },
      { method: 'GET', path: '/api/runtime/workflows/run_auth/00000000-0000-0000-0000-000000000001.png' },
      {
        method: 'POST',
        path: '/api/execute/stream',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflow: { id: 'wf_unauth', name: 'unauth', nodes: [], edges: [] } }),
      },
    ];

    // 1. Missing token -> 401 unified error envelope across every surface
    for (const target of protectedTargets) {
      const response = await fetch(`${baseUrl}${target.path}`, {
        method: target.method,
        headers: target.headers,
        body: target.body,
      });
      assert.equal(response.status, 401, `expected 401 without token on ${target.method} ${target.path}`);
      const payload = (await response.json()) as { success: boolean; error?: { code?: string } };
      assert.equal(payload.success, false);
      assert.equal(payload.error?.code, 'UNAUTHORIZED');
    }

    // 2. Wrong token -> 401
    const wrongResponse = await fetch(`${baseUrl}/api/status`, {
      headers: { Authorization: 'Bearer wrong-token-value' },
    });
    assert.equal(wrongResponse.status, 401);

    // 3. Query-string token is explicitly rejected even when header token is valid
    const queryResponse = await fetch(`${baseUrl}/api/status?token=${encodeURIComponent(token)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(queryResponse.status, 401);
    const queryPayload = (await queryResponse.json()) as { success: boolean; error?: { code?: string } };
    assert.equal(queryPayload.success, false);
    assert.equal(queryPayload.error?.code, 'SESSION_TOKEN_IN_URL_FORBIDDEN');

    // 4. Valid Authorization: Bearer header succeeds across JSON and media endpoints
    const statusRes = await fetch(`${baseUrl}/api/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(statusRes.status, 200);
    const statusPayload = (await statusRes.json()) as {
      success: boolean;
      data?: { sessionAuthEnabled?: boolean; storageRootSource?: string };
    };
    assert.equal(statusPayload.success, true);
    assert.equal(statusPayload.data?.sessionAuthEnabled, true);
    assert.ok(typeof statusPayload.data?.storageRootSource === 'string');

    // 5. Valid X-Studio-Session-Token header succeeds for media reads
    const uploadRes = await fetch(`${baseUrl}/api/files/sample-auth-check.txt`, {
      headers: { 'X-Studio-Session-Token': token },
    });
    assert.equal(uploadRes.status, 200);
    assert.equal(await uploadRes.text(), 'upload-payload');

    const outputRes = await fetch(`${baseUrl}/api/outputs/sample-output-check.txt`, {
      headers: { 'X-Studio-Session-Token': token },
    });
    assert.equal(outputRes.status, 200);
    assert.equal(await outputRes.text(), 'output-payload');
  } finally {
    await close();
    restore();
  }
});

async function spawnIsolatedEngine(options: {
  rootDir: string;
  sessionToken: string;
}): Promise<{
  port: number;
  pid: number;
  processInstanceId: string;
  stdout: () => string;
  stderr: () => string;
  stop: () => Promise<void>;
}> {
  const bootstrapFile = path.join(options.rootDir, 'config', 'bootstrap.json');
  const child = spawn(process.execPath, ['--experimental-strip-types', path.join(BACKEND_ROOT, 'server.ts')], {
    cwd: BACKEND_ROOT,
    env: {
      ...process.env,
      APP_HOST: '127.0.0.1',
      APP_PORT: '0',
      APP_CONFIG_DIR: options.rootDir,
      APP_STORAGE_BOOTSTRAP_FILE: bootstrapFile,
      APP_DISABLE_LEGACY_STORAGE_MIGRATION: '1',
      APP_SESSION_TOKEN: options.sessionToken,
      APP_ENGINE_READY_STDOUT: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdoutBuf = '';
  let stderrBuf = '';

  const readyPayload = await new Promise<{
    type: string;
    host: string;
    port: number;
    pid: number;
    processInstanceId: string;
    version: string;
    sessionAuthEnabled: boolean;
  }>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`engine startup timed out\nstdout:\n${stdoutBuf}\nstderr:\n${stderrBuf}`));
    }, 10_000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      for (const line of stdoutBuf.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const parsed = JSON.parse(trimmed) as { type?: string };
          if (parsed.type === 'suelr-engine-ready') {
            clearTimeout(timer);
            resolve(
              parsed as {
                type: string;
                host: string;
                port: number;
                pid: number;
                processInstanceId: string;
                version: string;
                sessionAuthEnabled: boolean;
              },
            );
            return;
          }
        } catch {
          // Ignore non-JSON lines
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`engine exited early (code=${code}, signal=${signal})\nstderr:\n${stderrBuf}`));
    });
  });

  return {
    port: readyPayload.port,
    pid: readyPayload.pid,
    processInstanceId: readyPayload.processInstanceId,
    stdout: () => stdoutBuf,
    stderr: () => stderrBuf,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) {
          resolve();
          return;
        }
        const killTimer = setTimeout(() => {
          child.kill('SIGKILL');
        }, 4000);
        child.once('exit', () => {
          clearTimeout(killTimer);
          resolve();
        });
        child.kill('SIGTERM');
      }),
  };
}

test('ephemeral loopback engine handshake and dual-instance storage isolation keep clients completely separate', async () => {
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'suelr-dual-engine-'));
  const electronRoot = path.join(tempBase, 'electron-data');
  const macosRoot = path.join(tempBase, 'macos-data');
  const tokenA = 'electron-like-session-token-aaaa';
  const tokenB = 'macos-native-session-token-bbbb';

  const engineA = await spawnIsolatedEngine({ rootDir: electronRoot, sessionToken: tokenA });
  const engineB = await spawnIsolatedEngine({ rootDir: macosRoot, sessionToken: tokenB });

  try {
    assert.ok(engineA.port > 0);
    assert.ok(engineB.port > 0);
    assert.notEqual(engineA.port, engineB.port);
    assert.notEqual(engineA.processInstanceId, engineB.processInstanceId);

    // Session tokens must never appear in stdout or stderr
    assert.equal(engineA.stdout().includes(tokenA), false);
    assert.equal(engineA.stderr().includes(tokenA), false);
    assert.equal(engineB.stdout().includes(tokenB), false);
    assert.equal(engineB.stderr().includes(tokenB), false);

    // Handshake identity check: engineB rejects engineA's token and accepts its own
    const crossTokenRes = await fetch(`http://127.0.0.1:${engineB.port}/api/status`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(crossTokenRes.status, 401);

    const statusBRes = await fetch(`http://127.0.0.1:${engineB.port}/api/status`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(statusBRes.status, 200);
    const statusB = (await statusBRes.json()) as {
      success: boolean;
      data?: { processInstanceId?: string; sessionAuthEnabled?: boolean; storageRootSource?: string };
    };
    assert.equal(statusB.data?.processInstanceId, engineB.processInstanceId);
    assert.equal(statusB.data?.sessionAuthEnabled, true);
    assert.equal(statusB.data?.storageRootSource, 'env');

    // Dual-run coexistence: save workflows with the exact same ID in both engines
    const sharedWorkflowId = 'wf_coexistence_same_id';
    const makeBody = (name: string, text: string) =>
      JSON.stringify({
        id: sharedWorkflowId,
        name,
        version: 1,
        nodes: [{ id: 'io_1', type: 'io', position: { x: 0, y: 0 }, data: { text } }],
        edges: [],
        settings: {},
      });

    const saveARes = await fetch(`http://127.0.0.1:${engineA.port}/api/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: makeBody('Electron 项目', '来自 Electron 的内容'),
    });
    assert.equal(saveARes.status, 200);

    const saveBRes = await fetch(`http://127.0.0.1:${engineB.port}/api/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: makeBody('Mac 原生项目', '来自 Mac 原生版的内容'),
    });
    assert.equal(saveBRes.status, 200);

    // Read back from both engines and verify neither overwrote the other
    const readARes = await fetch(`http://127.0.0.1:${engineA.port}/api/workflows/${sharedWorkflowId}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const readBRes = await fetch(`http://127.0.0.1:${engineB.port}/api/workflows/${sharedWorkflowId}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const wfA = (await readARes.json()) as { data?: { name?: string; nodes?: Array<{ data?: { text?: string } }> } };
    const wfB = (await readBRes.json()) as { data?: { name?: string; nodes?: Array<{ data?: { text?: string } }> } };

    assert.equal(wfA.data?.name, 'Electron 项目');
    assert.equal(wfA.data?.nodes?.[0]?.data?.text, '来自 Electron 的内容');
    assert.equal(wfB.data?.name, 'Mac 原生项目');
    assert.equal(wfB.data?.nodes?.[0]?.data?.text, '来自 Mac 原生版的内容');

    // Verify files exist strictly under their respective isolated roots
    assert.equal(fs.existsSync(path.join(electronRoot, 'workflows', `${sharedWorkflowId}.json`)), true);
    assert.equal(fs.existsSync(path.join(macosRoot, 'workflows', `${sharedWorkflowId}.json`)), true);
  } finally {
    await Promise.all([engineA.stop(), engineB.stop()]);
    fs.rmSync(tempBase, { recursive: true, force: true });
  }
});
