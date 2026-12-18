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

let mainWindow = null;
let backendServer = null;
let relaunching = false;
let shuttingDownBackend = false;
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
    onRelaunch: relaunchApp,
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupIPC(url) {
  const allowedOrigin = new URL(url).origin;
  ipcMain.on('app-icon:set-theme', appIcon.handleTheme(allowedOrigin));

  ipcMain.on('focus:window', (event) => {
    if (!isTrustedMainFrameEvent(event, mainWindow, allowedOrigin)) return;
    focusWindow(mainWindow);
  });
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
  installSessionSecurity(session.defaultSession, new URL(backend.url).origin);
  setupIPC(backend.url);
  installApplicationMenu();
  createWindow(backend.url);

  app.on('activate', () => {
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
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (!backendServer || shuttingDownBackend) return;
  event.preventDefault();
  shuttingDownBackend = true;
  void stopBackendGracefully().finally(() => {
    app.quit();
  });
});
