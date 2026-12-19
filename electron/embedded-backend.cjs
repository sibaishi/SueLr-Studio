const { pathToFileURL } = require('node:url');
const net = require('node:net');

const APP_HOST = '127.0.0.1';
const PREFERRED_PORTS = [3001, 31301, 31302, 31303];
const MAX_BIND_ATTEMPTS = 3;

function findFreePort(host = APP_HOST) {
  return new Promise((resolvePort, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, host, () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolvePort(port));
    });
  });
}

function waitForServerReady(server) {
  if (!server || server.listening) {
    return Promise.resolve(server);
  }
  return new Promise((resolveReady, rejectReady) => {
    const onListening = () => {
      server.off?.('error', onError);
      resolveReady(server);
    };
    const onError = (error) => {
      server.off?.('listening', onListening);
      rejectReady(error);
    };
    server.once('listening', onListening);
    server.once('error', onError);
  });
}

function closeEmbeddedBackend(server, timeoutMs = 3000) {
  if (!server || typeof server.close !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolveClose) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveClose();
    };
    const timer = setTimeout(() => {
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      finish();
    }, timeoutMs);
    timer.unref?.();

    try {
      server.close(() => finish());
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
    } catch {
      finish();
    }
  });
}

async function startEmbeddedBackend({
  resolveAppPath,
  relaunchApp,
  host = APP_HOST,
  preferredPorts = PREFERRED_PORTS,
  importModule = (specifier) => import(specifier),
}) {
  const frontendDist = resolveAppPath('dist');
  const backendEntry = resolveAppPath('backend', 'server.ts');

  process.env.APP_HOST = host;
  process.env.APP_FRONTEND_DIST = frontendDist;
  process.env.APP_EMBEDDED_BACKEND = '1';
  process.env.APP_DESKTOP_RELAUNCH = '1';
  process.env.APP_DESKTOP_RELAUNCH_HOOK = '1';
  globalThis.__SUE_LR_RELAUNCH__ = relaunchApp;

  const { startServer } = await importModule(pathToFileURL(backendEntry).href);

  const candidatePorts = [
    ...(Array.isArray(preferredPorts) ? preferredPorts.filter((port) => Number.isInteger(port) && port > 0) : []),
  ];
  const totalAttempts = candidatePorts.length + MAX_BIND_ATTEMPTS;

  let lastError = null;
  for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
    const port = attempt < candidatePorts.length ? candidatePorts[attempt] : await findFreePort(host);
    process.env.APP_PORT = String(port);
    process.env.APP_ALLOWED_ORIGINS = `http://${host}:${port}`;

    const server = startServer(port, host);
    try {
      await waitForServerReady(server);
      return {
        host,
        port,
        server,
        url: `http://${host}:${port}`,
      };
    } catch (error) {
      lastError = error;
      if (error?.code !== 'EADDRINUSE' || attempt === totalAttempts - 1) {
        throw error;
      }
    }
  }

  throw lastError || new Error('Failed to start embedded backend server');
}

module.exports = {
  APP_HOST,
  PREFERRED_PORTS,
  closeEmbeddedBackend,
  findFreePort,
  startEmbeddedBackend,
  waitForServerReady,
};
