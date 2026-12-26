import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildNativeApp } from './build-native-macos.mjs';

async function main() {
  const tempBundleRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suelr-native-bundle-stage-'));
  const tempStorageRoot = path.join(tempBundleRoot, '.isolated-data');
  const sessionToken = crypto.randomBytes(24).toString('hex');

  let child = null;
  try {
    const app = buildNativeApp(tempBundleRoot);
    const contents = path.join(app, 'Contents');
    const engine = path.join(contents, 'Resources/engine');
    const node = path.join(contents, 'Helpers/node');
    const cwd = path.join(engine, 'backend');
    const env = {
      PATH: '/usr/bin:/bin',
      HOME: tempBundleRoot,
      APP_HOST: '127.0.0.1',
      APP_PORT: '0',
      APP_CONFIG_DIR: tempStorageRoot,
      APP_STORAGE_BOOTSTRAP_FILE: path.join(tempStorageRoot, 'config/bootstrap.json'),
      APP_DISABLE_LEGACY_STORAGE_MIGRATION: '1',
      APP_SESSION_TOKEN: sessionToken,
      APP_ENGINE_READY_STDOUT: '1',
      APP_EXIT_ON_STDIN_CLOSE: '1',
    };
    for (const entry of fs.readdirSync(app, { recursive: true })) {
      assert(!fs.lstatSync(path.join(app, entry)).isSymbolicLink(), entry);
    }
    execFileSync(
      node,
      [
        '-e',
        `
      const sharp = require('sharp');
      sharp({create:{width:4,height:4,channels:3,background:'red'}}).png().toBuffer()
        .then(buffer => require('node:assert')(buffer.length > 0));
    `,
      ],
      { cwd, env },
    );
    child = spawn(node, ['--experimental-strip-types', path.join(cwd, 'server.ts')], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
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

    assert.equal(body.data.version, JSON.parse(fs.readFileSync('package.json', 'utf8')).version);
    const stopped = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Engine remained alive after pipe closed')), 5000);
      child.once('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    child.stdin.end();
    assert.equal(await stopped, 0);
    console.log('Signed standalone Mac app passed: bundled Node, Sharp, authenticated engine and owner exit.');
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
