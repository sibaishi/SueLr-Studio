const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  /**
   * 将 Electron 主窗口带到前台。
   */
  focusWindow: () => {
    ipcRenderer.send('focus:window');
  },
  setIconTheme: (theme) => {
    ipcRenderer.send('app-icon:set-theme', theme);
  },
  updater: {
    getState: () => ipcRenderer.invoke('updater:get-state'),
    checkForUpdates: () => ipcRenderer.invoke('updater:check'),
    downloadUpdate: () => ipcRenderer.invoke('updater:download'),
    cancelDownload: () => ipcRenderer.invoke('updater:cancel'),
    installUpdateAndRestart: () => ipcRenderer.invoke('updater:install'),
    downloadAndInstall: () => ipcRenderer.invoke('updater:download-and-install'),
    openReleasePage: () => ipcRenderer.invoke('updater:open-release'),
    onStateChange: (listener) => {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event, state) => listener(state);
      ipcRenderer.on('updater:state-changed', handler);
      return () => {
        ipcRenderer.removeListener('updater:state-changed', handler);
      };
    },
    onOpenUpdatePanel: (listener) => {
      if (typeof listener !== 'function') return () => {};
      const handler = () => listener();
      ipcRenderer.on('updater:open-panel', handler);
      return () => {
        ipcRenderer.removeListener('updater:open-panel', handler);
      };
    },
  },
});
