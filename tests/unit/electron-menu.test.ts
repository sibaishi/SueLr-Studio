import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { buildApplicationMenuTemplate } = require('../../electron/menu.cjs') as {
  buildApplicationMenuTemplate: (options: {
    appName: string;
    platform: string;
    isPackaged?: boolean;
    onOpenDataDirectory: () => void;
    onOpenLogsDirectory: () => void;
    onCheckForUpdates?: () => void;
    onRelaunch: () => void;
  }) => Array<Record<string, unknown>>;
};

describe('Electron menu template', () => {
  it('keeps local system tools available in the desktop menu', () => {
    const onOpenDataDirectory = vi.fn();
    const onOpenLogsDirectory = vi.fn();
    const onCheckForUpdates = vi.fn();
    const onRelaunch = vi.fn();
    const template = buildApplicationMenuTemplate({
      appName: 'SueLr Studio',
      platform: 'win32',
      onOpenDataDirectory,
      onOpenLogsDirectory,
      onCheckForUpdates,
      onRelaunch,
    });

    const toolsMenu = template.find((item) =>
      ((item.submenu ?? []) as Array<Record<string, unknown>>).some((subItem) => subItem.click === onOpenDataDirectory),
    );
    expect(toolsMenu).toBeTruthy();

    const submenu = (toolsMenu?.submenu ?? []) as Array<Record<string, unknown>>;
    expect(submenu.some((item) => String(item.label || '').includes('管理端'))).toBe(false);

    (submenu.find((item) => item.click === onOpenDataDirectory)?.click as (() => void) | undefined)?.();
    (submenu.find((item) => item.click === onOpenLogsDirectory)?.click as (() => void) | undefined)?.();
    (submenu.find((item) => item.click === onCheckForUpdates)?.click as (() => void) | undefined)?.();
    (submenu.find((item) => item.click === onRelaunch)?.click as (() => void) | undefined)?.();

    expect(onOpenDataDirectory).toHaveBeenCalledOnce();
    expect(onOpenLogsDirectory).toHaveBeenCalledOnce();
    expect(onCheckForUpdates).toHaveBeenCalledOnce();
    expect(onRelaunch).toHaveBeenCalledOnce();
  });

  it('hides reload and devtools menu items when packaged', () => {
    const devTemplate = buildApplicationMenuTemplate({
      appName: 'SueLr Studio',
      platform: 'darwin',
      isPackaged: false,
      onOpenDataDirectory: vi.fn(),
      onOpenLogsDirectory: vi.fn(),
      onRelaunch: vi.fn(),
    } as never);
    const packagedTemplate = buildApplicationMenuTemplate({
      appName: 'SueLr Studio',
      platform: 'darwin',
      isPackaged: true,
      onOpenDataDirectory: vi.fn(),
      onOpenLogsDirectory: vi.fn(),
      onRelaunch: vi.fn(),
    } as never);

    const getViewSubmenu = (template: Array<Record<string, unknown>>) =>
      ((template.find((item) => item.label === '查看')?.submenu ?? []) as Array<Record<string, unknown>>);

    expect(getViewSubmenu(devTemplate).some((item) => item.role === 'toggleDevTools')).toBe(true);
    expect(getViewSubmenu(packagedTemplate).some((item) => item.role === 'toggleDevTools')).toBe(false);
    expect(getViewSubmenu(packagedTemplate).some((item) => item.role === 'reload')).toBe(false);
  });
});
