import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolve } from 'node:path';

/**
 * Stages a completely standalone macOS native engine bundle into a temporary directory
 * outside the repository tree, then boots it to ensure no dev-tree relative imports are missing
 * (including `src/shared/workflow/` and `src/shared/types/generation.ts`).
 */

const REPO_ROOT = resolve('.');
const RUNTIME_MANIFEST_ITEMS = [
  'backend/package.json',
  'backend/server.ts',
  'backend/src',
  'src/shared/workflow',
  'src/shared/types/generation.ts',
];

function copyRelativeItem(sourceRoot, targetRoot, relativeItem) {
  const src = path.join(sourceRoot, relativeItem);
  const dst = path.join(targetRoot, relativeItem);
  assert.ok(fs.existsSync(src), `missing required runtime bundle item: ${relativeItem}`);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

async function main() {
  const tempBundleRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suelr-native-bundle-stage-'));
  const tempStorageRoot = path.join(tempBundleRoot, '.isolated-data');
  const sessionToken = crypto.randomBytes(24).toString('hex');

  let child = null;
  try {
    for (const item of RUNTIME_MANIFEST_ITEMS) {
      copyRelativeItem(REPO_ROOT, tempBundleRoot, item);
    }
    // Reuse installed backend node_modules via symlink so no duplicate 100MB copy is needed during verification.
    const backendNodeModulesSrc = path.join(REPO_ROOT, 'backend', 'node_modules');
    const backendNodeModulesDst = path.join(tempBundleRoot, 'backend', 'node_modules');
    assert.ok(fs.existsSync(backendNodeModulesSrc), 'backend/node_modules must be installed before bundle check');
    fs.symlinkSync(backendNodeModulesSrc, backendNodeModulesDst, 'dir');

    const stagedEntry = path.join(tempBundleRoot, 'backend', 'server.ts');
    child = spawn(process.execPath, ['--experimental-strip-types', stagedEntry], {
      cwd: path.join(tempBundleRoot, 'backend'),
      env: {
        ...process.env,
        APP_HOST: '127.0.0.1',
        APP_PORT: '0',
        APP_CONFIG_DIR: tempStorageRoot,
        APP_STORAGE_BOOTSTRAP_FILE: path.join(tempStorageRoot, 'config', 'bootstrap.json'),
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
        rejectReady(new Error(`Staged bundle startup timed out\nstdout:\n${stdoutBuf}\nstderr:\n${stderrBuf}`));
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
            // ignore non-JSON lines
          }
        }
      });

      child.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8');
      });

      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        rejectReady(new Error(`Staged bundle exited early (code=${code}, signal=${signal})\n${stderrBuf}`));
      });
    });

    const baseUrl = `http://${ready.host}:${ready.port}`;
    const res = await fetch(`${baseUrl}/api/status`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.sessionAuthEnabled, true);

    console.log(
      `Standalone macOS engine bundle manifest check passed (${RUNTIME_MANIFEST_ITEMS.length} manifest roots verified, port=${ready.port}).`,
    );
  } finally {
    if (child && child.exitCode === null) {
      await new Promise((resolveStop) => {
        const killer = setTimeout(() => child.kill('SIGKILL'), 4000);
        child.once('exit', () => {
          clearTimeout(killer);
          resolveStop();
        });
        child.kill('SIGTERM');
      });
    }
    fs.rmSync(tempBundleRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('Standalone macOS engine bundle manifest check failed:', error);
  process.exit(1);
});
