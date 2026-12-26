import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolve } from 'node:path';

const REPO_ROOT = resolve('.');
const BACKEND_ENTRY = path.join(REPO_ROOT, 'backend', 'server.ts');

async function startEngine(entryPath, rootDir, sessionToken) {
  const bootstrapFile = path.join(rootDir, 'config', 'bootstrap.json');
  const child = spawn(process.execPath, ['--experimental-strip-types', entryPath], {
    cwd: path.dirname(entryPath),
    env: {
      ...process.env,
      APP_HOST: '127.0.0.1',
      APP_PORT: '0',
      APP_CONFIG_DIR: rootDir,
      APP_STORAGE_BOOTSTRAP_FILE: bootstrapFile,
      APP_DISABLE_LEGACY_STORAGE_MIGRATION: '1',
      APP_SESSION_TOKEN: sessionToken,
      APP_ENGINE_READY_STDOUT: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdoutBuf = '';
  let stderrBuf = '';

  const ready = await new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => {
      rejectReady(new Error(`Native engine startup timeout\nstdout:\n${stdoutBuf}\nstderr:\n${stderrBuf}`));
    }, 12_000);

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      for (const line of stdoutBuf.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed.type === 'suelr-engine-ready') {
            clearTimeout(timer);
            resolveReady(parsed);
            return;
          }
        } catch {
          // ignore non-JSON output
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      rejectReady(new Error(`Native engine exited prematurely (code=${code}, signal=${signal})\n${stderrBuf}`));
    });
  });

  return {
    ready,
    stdout: () => stdoutBuf,
    stderr: () => stderrBuf,
    stop: () =>
      new Promise((resolveStop) => {
        if (child.exitCode !== null) {
          resolveStop();
          return;
        }
        const killer = setTimeout(() => child.kill('SIGKILL'), 4000);
        child.once('exit', () => {
          clearTimeout(killer);
          resolveStop();
        });
        child.kill('SIGTERM');
      }),
  };
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suelr-native-engine-check-'));
  const sessionToken = crypto.randomBytes(24).toString('hex');
  const engine = await startEngine(BACKEND_ENTRY, tempRoot, sessionToken);

  try {
    assert.ok(engine.ready.port > 0, 'expected non-zero ephemeral loopback port');
    assert.equal(engine.ready.sessionAuthEnabled, true);
    assert.equal(engine.stdout().includes(sessionToken), false, 'session token leaked to stdout');
    assert.equal(engine.stderr().includes(sessionToken), false, 'session token leaked to stderr');

    const baseUrl = `http://${engine.ready.host}:${engine.ready.port}`;
    const authHeaders = { Authorization: `Bearer ${sessionToken}` };

    // 1. Reject unauthenticated request
    const unauthRes = await fetch(`${baseUrl}/api/status`);
    assert.equal(unauthRes.status, 401);

    // 2. Reject query-string token
    const queryRes = await fetch(`${baseUrl}/api/status?token=${encodeURIComponent(sessionToken)}`, {
      headers: authHeaders,
    });
    assert.equal(queryRes.status, 401);

    // 3. Verify authenticated handshake status
    const statusRes = await fetch(`${baseUrl}/api/status`, { headers: authHeaders });
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.data.processInstanceId, engine.ready.processInstanceId);
    assert.equal(statusJson.data.storageRootSource, 'env');

    // 4. Save and read back a workflow in isolated temp storage
    const saveRes = await fetch(`${baseUrl}/api/workflows`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'wf_native_smoke',
        name: '原生引擎烟雾测试',
        version: 1,
        nodes: [{ id: 'io_1', type: 'io', position: { x: 0, y: 0 }, data: { text: '你好 Mac 原生版' } }],
        edges: [],
        settings: {},
      }),
    });
    assert.equal(saveRes.status, 200);

    const readRes = await fetch(`${baseUrl}/api/workflows/wf_native_smoke`, { headers: authHeaders });
    assert.equal(readRes.status, 200);
    const readJson = await readRes.json();
    assert.equal(readJson.data.name, '原生引擎烟雾测试');

    console.log(`Native engine integration check passed (port=${engine.ready.port}, version=${engine.ready.version}).`);
  } finally {
    await engine.stop();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('Native engine integration check failed:', error);
  process.exit(1);
});
