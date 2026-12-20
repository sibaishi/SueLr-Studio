function buildApplicationMenuTemplate({
  appName,
  platform,
  isPackaged = false,
  onOpenDataDirectory,
  onOpenLogsDirectory,
  onCheckForUpdates,
  onRelaunch,
}) {
  const checkUpdatesItem = onCheckForUpdates
    ? [
        {
          label: '检查更新...',
          click: onCheckForUpdates,
        },
      ]
    : [];

  return [
    ...(platform === 'darwin'
      ? [{
          label: appName,
          submenu: [
            { role: 'about' },
            ...checkUpdatesItem,
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        }]
      : []),
    {
      label: '文件',
      submenu: [
        platform === 'darwin' ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: '查看',
      submenu: [
        ...(isPackaged
          ? []
          : [
              { role: 'reload' },
              { role: 'forceReload' },
              { role: 'toggleDevTools' },
              { type: 'separator' },
            ]),
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: '工具',
      submenu: [
        {
          label: '打开数据目录',
          click: onOpenDataDirectory,
        },
        {
          label: '打开日志目录',
          click: onOpenLogsDirectory,
        },
        ...(checkUpdatesItem.length > 0 ? [{ type: 'separator' }, ...checkUpdatesItem] : []),
        { type: 'separator' },
        {
          label: '重启应用',
          click: onRelaunch,
        },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(platform === 'darwin' ? [{ type: 'separator' }, { role: 'front' }] : []),
      ],
    },
  ];
}

module.exports = {
  buildApplicationMenuTemplate,
};
