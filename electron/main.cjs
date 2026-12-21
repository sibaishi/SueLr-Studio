const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } = require('electron');
const { createAppIconController } = require('./app-icon.cjs');
const path = require('node:path');
const { buildRelaunchOptions } = require('./relaunch.cjs');
const { buildApplicationMenuTemplate } = require('./menu.cjs');
const { setupSingleInstance } = require('./single-instance.cjs');
const {
  createMainWindow,
  focusWindow,
  installSessionSecurity,
  isTrustedMainFrameEvent,
} = require('./window-lifecycle.cjs');
const { closeEmbeddedBackend, startEmbeddedBackend } = require('./embedded-backend.cjs');
const { openDataDirectory, openLogsDirectory } = require('./runtime-paths.cjs');
const { createAppUpdater } = require('./updater.cjs');

let mainWindow = null;
let backendServer = null;
let relaunching = false;
let shuttingDownBackend = false;
let appUpdater = null;
const appIcon = createAppIconController({
  dock: app.dock,
  getWindow: () => mainWindow,
  platform: process.platform,
  resolveAppPath,
});
const { hasLock: hasSingleInstanceLock } = setupSingleInstance(app, () => focusMainWindow());

function resolveAppPath(...segments) {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar', ...segments);
  }
  return path.join(app.getAppPath(), ...segments);
}

async function stopBackendGracefully() {
  if (!backendServer) return;
  const server = backendServer;
  backendServer = null;
  await closeEmbeddedBackend(server);
}

function sendToMainWindow(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

function initAppUpdater() {
  appUpdater = createAppUpdater({
    currentVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    env: process.env,
    resolveAppPath,
    stopBackendGracefully,
    exitApp: (code = 0) => app.exit(code),
    openExternal: (targetUrl) => shell.openExternal(targetUrl),
    onStateChange: (nextState) => {
      sendToMainWindow('updater:state-changed', nextState);
    },
  });
}

function triggerMenuUpdateCheck() {
  focusMainWindow();
  sendToMainWindow('updater:open-panel');
  if (appUpdater) {
    void appUpdater.checkForUpdates();
  }
}

function relaunchApp() {
  if (relaunching) return;
  relaunching = true;

  const relaunchOptions = buildRelaunchOptions({
    platform: process.platform,
    isPackaged: app.isPackaged,
    portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
  });
  void stopBackendGracefully().finally(() => {
    if (relaunchOptions) {
      app.relaunch(relaunchOptions);
    } else {
      app.relaunch();
    }
    app.exit(0);
  });
}

function createWindow(url) {
  mainWindow = createMainWindow({
    BrowserWindow,
    shell,
    url,
    iconPath: appIcon.initialIconPath,
    app,
    onClosed: () => {
      mainWindow = null;
    },
  });
}

function focusMainWindow() {
  focusWindow(mainWindow);
}

function installApplicationMenu() {
  const template = buildApplicationMenuTemplate({
    appName: app.name,
    platform: process.platform,
    isPackaged: app.isPackaged,
    onOpenDataDirectory: () => {
      void openDataDirectory({ resolveAppPath, shell });
    },
    onOpenLogsDirectory: () => {
      void openLogsDirectory({ resolveAppPath, shell });
    },
    onCheckForUpdates: triggerMenuUpdateCheck,
    onRelaunch: relaunchApp,
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerTrustedUpdaterHandler(channel, allowedOrigin, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedMainFrameEvent(event, mainWindow, allowedOrigin)) {
      throw new Error('Untrusted IPC sender');
    }
    if (!appUpdater) {
      throw new Error('App updater is not initialized');
    }
    return handler(...args);
  });
}

function setupIPC(url) {
  const allowedOrigin = new URL(url).origin;
  ipcMain.on('app-icon:set-theme', appIcon.handleTheme(allowedOrigin));

  ipcMain.on('focus:window', (event) => {
    if (!isTrustedMainFrameEvent(event, mainWindow, allowedOrigin)) return;
    focusWindow(mainWindow);
  });

  registerTrustedUpdaterHandler('updater:get-state', allowedOrigin, () => appUpdater.getState());
  registerTrustedUpdaterHandler('updater:check', allowedOrigin, () => appUpdater.checkForUpdates());
  registerTrustedUpdaterHandler('updater:download', allowedOrigin, () => appUpdater.downloadUpdate());
  registerTrustedUpdaterHandler('updater:cancel', allowedOrigin, () => appUpdater.cancelDownload());
  registerTrustedUpdaterHandler('updater:install', allowedOrigin, () => appUpdater.installUpdateAndRestart());
  registerTrustedUpdaterHandler('updater:download-and-install', allowedOrigin, () => appUpdater.downloadAndInstall());
  registerTrustedUpdaterHandler('updater:open-release', allowedOrigin, () => appUpdater.openReleasePage());
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;

  // Windows 通知 click 事件必须关联 AppUserModelID
  if (process.platform === 'win32') {
    app.setAppUserModelId(process.execPath);
  }

  const backend = await startEmbeddedBackend({
    resolveAppPath,
    relaunchApp,
  });
  backendServer = backend.server;
  initAppUpdater();
  installSessionSecurity(session.defaultSession, new URL(backend.url).origin);
  setupIPC(backend.url);
  installApplicationMenu();
  createWindow(backend.url);

  if (app.isPackaged && appUpdater) {
    const startupTimer = setTimeout(() => {
      void appUpdater?.checkForUpdates();
    }, 5_000);
    startupTimer.unref?.();
  }

  app.on('activate', () => {
    if (!backendServer || shuttingDownBackend || relaunching) return;
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(backend.url);
    } else {
      focusMainWindow();
    }
  });
}).catch((error) => {
  console.error(error);
  const message = error instanceof Error ? error.message : String(error);
  dialog.showErrorBox('SueLr Studio 启动失败', `无法启动本地服务或主窗口：\n${message}`);
  app.quit();
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', (event) => {
  if (shuttingDownBackend) {
    event.preventDefault();
    return;
  }
  if (!backendServer) return;

  event.preventDefault();
  shuttingDownBackend = true;
  void stopBackendGracefully().finally(() => {
    shuttingDownBackend = false;
    app.quit();
  });
});
