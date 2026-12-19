import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { APP_HOST, closeEmbeddedBackend, findFreePort, startEmbeddedBackend, waitForServerReady } =
  require('../../electron/embedded-backend.cjs') as {
    APP_HOST: string;
    closeEmbeddedBackend: (server: unknown, timeoutMs?: number) => Promise<void>;
    findFreePort: (host?: string) => Promise<number>;
    startEmbeddedBackend: (options: {
      resolveAppPath: (...segments: string[]) => string;
      relaunchApp: () => void;
      host?: string;
      preferredPorts?: number[];
      importModule?: (specifier: string) => Promise<{ startServer: (port: number, host: string) => unknown }>;
    }) => Promise<{ host: string; port: number; server: unknown; url: string }>;
    waitForServerReady: (server: unknown) => Promise<unknown>;
  };

describe('Electron embedded backend helpers', () => {
  it('uses the desktop loopback host constant', () => {
    expect(APP_HOST).toBe('127.0.0.1');
  });

  it('can allocate a free port on the desktop loopback host', async () => {
    const port = await findFreePort(APP_HOST);
    expect(Number.isInteger(port)).toBe(true);
    expect(port).toBeGreaterThan(0);
  });

  it('waits for server listening and retries on EADDRINUSE', async () => {
    let attempts = 0;
    const result = await startEmbeddedBackend({
      resolveAppPath: (...segments) => `/tmp/app/${segments.join('/')}`,
      relaunchApp: vi.fn(),
      importModule: async () => ({
        startServer: () => {
          attempts += 1;
          const server = new EventEmitter();
          if (attempts === 1) {
            queueMicrotask(() => {
              const err = Object.assign(new Error('in use'), { code: 'EADDRINUSE' });
              server.emit('error', err);
            });
          } else {
            queueMicrotask(() => {
              server.emit('listening');
            });
          }
          return server;
        },
      }),
    });

    expect(attempts).toBe(2);
    expect(result.url).toBe(`http://${APP_HOST}:${result.port}`);
  });

  it('prefers deterministic fixed ports so localStorage and IndexedDB origin stay stable across restarts', async () => {
    const triedPorts: number[] = [];
    const result = await startEmbeddedBackend({
      resolveAppPath: (...segments) => `/tmp/app/${segments.join('/')}`,
      relaunchApp: vi.fn(),
      preferredPorts: [31401, 31402],
      importModule: async () => ({
        startServer: (port: number) => {
          triedPorts.push(port);
          const server = new EventEmitter();
          queueMicrotask(() => {
            server.emit('listening');
          });
          return server;
        },
      }),
    });

    expect(triedPorts).toEqual([31401]);
    expect(result.port).toBe(31401);
    expect(result.url).toBe(`http://${APP_HOST}:31401`);
  });

  it('resolves immediately for an already listening server and drains connections on close', async () => {
    const readyServer = { listening: true };
    expect(await waitForServerReady(readyServer)).toBe(readyServer);

    const closeIdleConnections = vi.fn();
    const close = vi.fn((cb: () => void) => cb());
    await closeEmbeddedBackend({ close, closeIdleConnections });
    expect(close).toHaveBeenCalledOnce();
    expect(closeIdleConnections).toHaveBeenCalledOnce();
  });
});
