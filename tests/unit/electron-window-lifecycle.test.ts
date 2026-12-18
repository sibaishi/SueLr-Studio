import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  createMainWindow,
  focusWindow,
  installSessionSecurity,
  isTrustedMainFrameEvent,
  WINDOW_OPTIONS,
} = require('../../electron/window-lifecycle.cjs') as {
  createMainWindow: (options: {
    BrowserWindow: new (options: Record<string, unknown>) => {
      webContents: {
        setWindowOpenHandler: (handler: ({ url }: { url: string }) => { action: string }) => void;
        on?: (event: string, listener: (...args: unknown[]) => void) => void;
      };
      on?: (event: string, listener: () => void) => void;
      loadURL: (url: string) => void;
    };
    shell: { openExternal: (url: string) => Promise<void> };
    url: string;
    iconPath: string;
    app: { getAppPath: () => string };
    onClosed?: () => void;
  }) => {
    webContents: { setWindowOpenHandler: (handler: ({ url }: { url: string }) => { action: string }) => void };
    loadURL: (url: string) => void;
  };
  focusWindow: (window: {
    isDestroyed?: () => boolean;
    isMinimized?: () => boolean;
    isVisible?: () => boolean;
    restore?: () => void;
    show?: () => void;
    focus?: () => void;
  } | null | undefined) => boolean;
  installSessionSecurity: (
    session: {
      setPermissionRequestHandler: (
        handler: (
          webContents: { getURL?: () => string },
          permission: string,
          callback: (allowed: boolean) => void,
          details?: { requestingUrl?: string },
        ) => void,
      ) => void;
      setPermissionCheckHandler: (
        handler: (webContents: { getURL?: () => string }, permission: string, requestingOrigin?: string) => boolean,
      ) => void;
    },
    allowedOrigin: string,
  ) => void;
  isTrustedMainFrameEvent: (
    event: { sender?: unknown; senderFrame?: { origin?: string } | null },
    window: { isDestroyed?: () => boolean; webContents: { mainFrame: unknown } } | null,
    allowedOrigin: string,
  ) => boolean;
  WINDOW_OPTIONS: Record<string, unknown>;
};

describe('Electron window lifecycle helpers', () => {
  it('creates the main window with fixed shell options and external link handling', () => {
    const openExternal = vi.fn().mockResolvedValue(undefined);
    const loadURL = vi.fn();
    const onClosed = vi.fn();
    let capturedOptions: Record<string, unknown> | null = null;
    let openHandler: ((payload: { url: string }) => { action: string }) | undefined;
    const webContentsListeners = new Map<string, (...args: unknown[]) => void>();
    const windowListeners = new Map<string, () => void>();

    class BrowserWindowStub {
      webContents = {
        setWindowOpenHandler(handler: (payload: { url: string }) => { action: string }) {
          openHandler = handler;
        },
        on(event: string, listener: (...args: unknown[]) => void) {
          webContentsListeners.set(event, listener);
        },
      };

      constructor(options: Record<string, unknown>) {
        capturedOptions = options;
      }

      on(event: string, listener: () => void) {
        windowListeners.set(event, listener);
      }

      loadURL(url: string) {
        loadURL(url);
      }
    }

    const appPath = path.resolve('SueLr-Studio');
    createMainWindow({
      BrowserWindow: BrowserWindowStub as never,
      shell: { openExternal },
      url: 'http://127.0.0.1:3001',
      iconPath: 'build/icon.ico',
      app: { getAppPath: () => appPath },
      onClosed,
    });

    expect(capturedOptions).toMatchObject({
      ...WINDOW_OPTIONS,
      icon: 'build/icon.ico',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        preload: path.join(appPath, 'electron', 'preload.cjs'),
      },
    });
    expect(loadURL).toHaveBeenCalledWith('http://127.0.0.1:3001');
    const secondInstanceResult = openHandler?.({ url: 'https://example.com' }) ?? null;
    expect(secondInstanceResult).toEqual({ action: 'deny' });
    expect(openExternal).toHaveBeenCalledWith('https://example.com');
    expect(openHandler?.({ url: 'file:///tmp/example' })).toEqual({ action: 'deny' });
    expect(openExternal).toHaveBeenCalledTimes(1);

    const preventExternalNav = vi.fn();
    webContentsListeners.get('will-navigate')?.({ preventDefault: preventExternalNav }, 'https://evil.example/');
    expect(preventExternalNav).toHaveBeenCalledOnce();

    const preventSameOriginNav = vi.fn();
    webContentsListeners.get('will-navigate')?.({ preventDefault: preventSameOriginNav }, 'http://127.0.0.1:3001/canvas');
    expect(preventSameOriginNav).not.toHaveBeenCalled();

    const preventWebview = vi.fn();
    webContentsListeners.get('will-attach-webview')?.({ preventDefault: preventWebview });
    expect(preventWebview).toHaveBeenCalledOnce();

    windowListeners.get('closed')?.();
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it('restores minimized windows, shows hidden windows, and ignores destroyed windows', () => {
    const restore = vi.fn();
    const show = vi.fn();
    const focus = vi.fn();

    expect(focusWindow({
      isDestroyed: () => true,
      restore,
      focus,
    })).toBe(false);
    expect(restore).not.toHaveBeenCalled();

    expect(focusWindow({
      isDestroyed: () => false,
      isMinimized: () => true,
      isVisible: () => false,
      restore,
      show,
      focus,
    })).toBe(true);

    expect(restore).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledOnce();
  });

  it('restricts session permissions and IPC sender frames to the Studio origin', () => {
    let requestHandler: ((wc: { getURL?: () => string }, perm: string, cb: (allowed: boolean) => void, details?: { requestingUrl?: string }) => void) | undefined;
    let checkHandler: ((wc: { getURL?: () => string }, perm: string, origin?: string) => boolean) | undefined;

    installSessionSecurity(
      {
        setPermissionRequestHandler: (fn) => {
          requestHandler = fn;
        },
        setPermissionCheckHandler: (fn) => {
          checkHandler = fn;
        },
      },
      'http://127.0.0.1:3001',
    );

    const allowedCb = vi.fn();
    requestHandler?.({ getURL: () => 'http://127.0.0.1:3001/' }, 'notifications', allowedCb, { requestingUrl: 'http://127.0.0.1:3001/' });
    expect(allowedCb).toHaveBeenCalledWith(true);

    const deniedPermCb = vi.fn();
    requestHandler?.({ getURL: () => 'http://127.0.0.1:3001/' }, 'geolocation', deniedPermCb, { requestingUrl: 'http://127.0.0.1:3001/' });
    expect(deniedPermCb).toHaveBeenCalledWith(false);

    const deniedOriginCb = vi.fn();
    requestHandler?.({ getURL: () => 'https://example.com/' }, 'notifications', deniedOriginCb, { requestingUrl: 'https://example.com/' });
    expect(deniedOriginCb).toHaveBeenCalledWith(false);

    expect(checkHandler?.({}, 'notifications', 'http://127.0.0.1:3001')).toBe(true);
    expect(checkHandler?.({}, 'media', 'http://127.0.0.1:3001')).toBe(false);

    const mainFrame = { origin: 'http://127.0.0.1:3001' };
    const webContents = { mainFrame };
    const win = { isDestroyed: () => false, webContents };
    expect(isTrustedMainFrameEvent({ sender: webContents, senderFrame: mainFrame }, win, 'http://127.0.0.1:3001')).toBe(true);
    expect(isTrustedMainFrameEvent({ sender: webContents, senderFrame: { origin: 'https://evil.example' } }, win, 'http://127.0.0.1:3001')).toBe(false);
    expect(isTrustedMainFrameEvent({ sender: {}, senderFrame: mainFrame }, win, 'http://127.0.0.1:3001')).toBe(false);
  });
});
