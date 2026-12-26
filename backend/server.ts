// ============================================================
// Flow Studio - Express server entry
// ============================================================

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createApp } from './src/app/create-app.ts';
import { isSessionAuthEnabled } from './src/app/middleware/session-auth.ts';
import { createLogger } from './src/platform/logging/logger.ts';
import './src/platform/system/restart-trigger.ts';
import { getProcessInstanceId, installRuntimeObservability } from './src/platform/logging/runtime-observability.ts';
import { APP_VERSION } from './src/platform/runtime/version.ts';

const PORT = Number(process.env.APP_PORT || process.env.PORT || 3001);
const HOST = process.env.APP_HOST || '127.0.0.1';
const logger = createLogger({ module: 'server' });

installRuntimeObservability();

export function startServer(port = PORT, host = HOST) {
  if (!['127.0.0.1', '::1', 'localhost'].includes(host.trim().toLowerCase())) {
    throw new Error('SueLr Studio only supports listening on a loopback address');
  }
  const app = createApp();
  const server = app.listen(port, host, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    const processInstanceId = getProcessInstanceId();
    const sessionAuthEnabled = isSessionAuthEnabled();

    logger.info('server started', {
      processInstanceId,
      host,
      port: actualPort,
      sessionAuthEnabled,
      url: `http://${host}:${actualPort}`,
      apiUrl: `http://${host}:${actualPort}/api`,
      healthUrl: `http://${host}:${actualPort}/api/health`,
    });

    if (process.env.APP_ENGINE_READY_STDOUT === '1') {
      process.stdout.write(
        `${JSON.stringify({
          type: 'suelr-engine-ready',
          host,
          port: actualPort,
          pid: process.pid,
          processInstanceId,
          version: APP_VERSION,
          sessionAuthEnabled,
        })}\n`,
      );
    }
  });
  return server;
}

function resolveEntryHref(argvPath: string | undefined): string {
  if (!argvPath) return '';
  try {
    return pathToFileURL(fs.realpathSync(argvPath)).href;
  } catch {
    return pathToFileURL(argvPath).href;
  }
}

const entryHref = resolveEntryHref(process.argv[1]);
if (import.meta.url === entryHref) {
  try {
    const server = startServer();
    if (process.env.APP_EXIT_ON_STDIN_CLOSE === '1') {
      // The native client owns this pipe. EOF also arrives after a forced quit.
      process.stdin.once('end', () => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 1500).unref();
      });
      process.stdin.resume();
    }
  } catch (error) {
    const details = error instanceof Error ? { error: error.message, stack: error.stack } : { error: String(error) };
    logger.error('server start failed', details);
    process.exit(1);
  }
}
