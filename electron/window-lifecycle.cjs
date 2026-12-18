const path = require('node:path');

const WINDOW_OPTIONS = {
  width: 1280,
  height: 820,
  minWidth: 1024,
  minHeight: 680,
  title: 'SueLr Studio',
  backgroundColor: '#0f172a',
};

const ALLOWED_SESSION_PERMISSIONS = new Set(['notifications', 'clipboard-read', 'clipboard-sanitized-write']);

function getOrigin(rawUrl) {
  if (typeof rawUrl !== 'string' || !URL.canParse(rawUrl)) return null;
  return new URL(rawUrl).origin;
}

function isTrustedMainFrameEvent(event, window, allowedOrigin) {
  if (!event || !window) return false;
  if (typeof window.isDestroyed === 'function' && window.isDestroyed()) return false;
  if (event.sender !== window.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame !== window.webContents.mainFrame) return false;
  return frame.origin === allowedOrigin;
}

function installSessionSecurity(session, allowedOrigin) {
  if (!session) return;
  if (typeof session.setPermissionRequestHandler === 'function') {
    session.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const requestingUrl = details?.requestingUrl || webContents?.getURL?.() || '';
      const allowed = ALLOWED_SESSION_PERMISSIONS.has(permission) && getOrigin(requestingUrl) === allowedOrigin;
      callback(allowed);
    });
  }
  if (typeof session.setPermissionCheckHandler === 'function') {
    session.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
      const origin = requestingOrigin || getOrigin(webContents?.getURL?.() || '');
      return ALLOWED_SESSION_PERMISSIONS.has(permission) && origin === allowedOrigin;
    });
  }
}

function createMainWindow({
  BrowserWindow,
  shell,
  url,
  iconPath,
  app,
  onClosed,
}) {
  const preloadPath = path.join(app.getAppPath(), 'electron', 'preload.cjs');
  const allowedOrigin = getOrigin(url);
  const window = new BrowserWindow({
    ...WINDOW_OPTIONS,
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      preload: preloadPath,
    },
  });

  if (window.webContents?.session && allowedOrigin) {
    installSessionSecurity(window.webContents.session, allowedOrigin);
  }

  window.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (URL.canParse(targetUrl) && ['http:', 'https:'].includes(new URL(targetUrl).protocol)) {
      shell.openExternal(targetUrl).catch((error) => console.warn('Unable to open external link:', error.message));
    }
    return { action: 'deny' };
  });

  if (typeof window.webContents.on === 'function') {
    window.webContents.on('will-navigate', (event, targetUrl) => {
      if (!allowedOrigin || getOrigin(targetUrl) !== allowedOrigin) {
        event.preventDefault();
      }
    });
    window.webContents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  }

  if (typeof onClosed === 'function' && typeof window.on === 'function') {
    window.on('closed', onClosed);
  }

  window.loadURL(url);
  return window;
}

function focusWindow(window) {
  if (!window) return false;
  if (typeof window.isDestroyed === 'function' && window.isDestroyed()) return false;
  if (typeof window.isMinimized === 'function' && window.isMinimized()) {
    window.restore();
  }
  if (typeof window.isVisible === 'function' && !window.isVisible() && typeof window.show === 'function') {
    window.show();
  }
  if (typeof window.focus === 'function') {
    window.focus();
  }
  return true;
}

module.exports = {
  WINDOW_OPTIONS,
  createMainWindow,
  focusWindow,
  installSessionSecurity,
  isTrustedMainFrameEvent,
};
