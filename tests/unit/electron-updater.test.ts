import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const updaterModule = require('../../electron/updater.cjs') as {
  compareVersions: (left: string, right: string) => number;
  createAppUpdater: (options: Record<string, unknown>) => {
    getState: () => Record<string, unknown>;
    checkForUpdates: () => Promise<Record<string, unknown>>;
    downloadUpdate: () => Promise<Record<string, unknown>>;
    cancelDownload: () => Record<string, unknown>;
    installUpdateAndRestart: () => Promise<Record<string, unknown>>;
    downloadAndInstall: () => Promise<Record<string, unknown>>;
    openReleasePage: () => Promise<Record<string, unknown>>;
  };
  isAssetAutoInstallable: (
    asset: { name: string } | null,
    installTarget: { canAutoInstall: boolean; kind: string },
  ) => boolean;
  isTrustedUpdateUrl: (rawUrl: string) => boolean;
  parseSha256Sums: (text: string) => Map<string, string>;
  resolveInstallTarget: (options: Record<string, unknown>) => {
    canAutoInstall: boolean;
    kind: string;
    targetPath: string | null;
    reason: string | null;
  };
  resolveMacAppBundlePath: (execPath: string) => string | null;
  selectReleaseAsset: (
    assets: Array<{ name: string; browser_download_url: string; size?: number }>,
    options: { platform: string; arch: string; installKind?: string },
  ) => { name: string; browser_download_url: string; size?: number } | null;
};

const tempDirs: string[] = [];

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Electron updater helpers', () => {
  it('compares semantic versions with optional v prefix and prerelease tags', () => {
    expect(updaterModule.compareVersions('v2.1.6', '2.1.5')).toBe(1);
    expect(updaterModule.compareVersions('2.1.5', 'v2.1.5')).toBe(0);
    expect(updaterModule.compareVersions('2.1.5', '2.2.0')).toBe(-1);
    expect(updaterModule.compareVersions('2.2.0', '2.2.0-beta.1')).toBe(1);
    expect(updaterModule.compareVersions('2.2.0-beta.2', '2.2.0-beta.1')).toBe(1);
  });

  it('validates trusted GitHub HTTPS URLs only', () => {
    expect(updaterModule.isTrustedUpdateUrl('https://github.com/sibaishi/SueLr-Studio/releases/tag/v2.2.0')).toBe(true);
    expect(updaterModule.isTrustedUpdateUrl('https://objects.githubusercontent.com/release/file.zip')).toBe(true);
    expect(updaterModule.isTrustedUpdateUrl('http://github.com/sibaishi/SueLr-Studio')).toBe(false);
    expect(updaterModule.isTrustedUpdateUrl('https://evil.example.com/SueLr-Studio.zip')).toBe(false);
  });

  it('parses SHA256SUMS.txt lines with optional star prefix and subdirectories', () => {
    const hashA = 'a'.repeat(64);
    const hashB = 'B'.repeat(64);
    const parsed = updaterModule.parseSha256Sums(
      `# comment\n${hashA}  SueLr-Studio-2.2.0-arm64.zip\n${hashB} *release/SueLr-Studio.exe\n`,
    );
    expect(parsed.get('SueLr-Studio-2.2.0-arm64.zip')).toBe(hashA);
    expect(parsed.get('SueLr-Studio.exe')).toBe('b'.repeat(64));
  });

  it('resolves macOS .app bundle path and guards DMG or translocation launches', () => {
    expect(
      updaterModule.resolveMacAppBundlePath('/Applications/SueLr Studio.app/Contents/MacOS/SueLr Studio'),
    ).toBe('/Applications/SueLr Studio.app');

    expect(
      updaterModule.resolveInstallTarget({
        platform: 'darwin',
        isPackaged: true,
        execPath: '/Applications/SueLr Studio.app/Contents/MacOS/SueLr Studio',
        accessSync: () => {},
      }),
    ).toMatchObject({
      canAutoInstall: true,
      kind: 'darwin-app-zip',
      targetPath: '/Applications/SueLr Studio.app',
    });

    expect(
      updaterModule.resolveInstallTarget({
        platform: 'darwin',
        isPackaged: true,
        execPath: '/Volumes/SueLr Studio/SueLr Studio.app/Contents/MacOS/SueLr Studio',
        accessSync: () => {},
      }),
    ).toMatchObject({
      canAutoInstall: false,
      kind: 'none',
    });

    expect(
      updaterModule.resolveInstallTarget({
        platform: 'darwin',
        isPackaged: true,
        execPath: '/private/var/folders/xx/AppTranslocation/1234/d/SueLr Studio.app/Contents/MacOS/SueLr Studio',
        accessSync: () => {},
      }),
    ).toMatchObject({
      canAutoInstall: false,
      kind: 'none',
    });
  });

  it('resolves Windows portable and Linux AppImage install targets', () => {
    expect(
      updaterModule.resolveInstallTarget({
        platform: 'win32',
        isPackaged: true,
        env: { PORTABLE_EXECUTABLE_FILE: 'C:\\Apps\\SueLr-Studio.exe' },
        exists: () => true,
        accessSync: () => {},
      }),
    ).toMatchObject({
      canAutoInstall: true,
      kind: 'win-portable',
      targetPath: 'C:\\Apps\\SueLr-Studio.exe',
    });

    expect(
      updaterModule.resolveInstallTarget({
        platform: 'linux',
        isPackaged: true,
        env: { APPIMAGE: '/home/user/Apps/SueLr-Studio-2.1.5-x64.AppImage' },
        exists: () => true,
        accessSync: () => {},
      }),
    ).toMatchObject({
      canAutoInstall: true,
      kind: 'linux-appimage',
      targetPath: '/home/user/Apps/SueLr-Studio-2.1.5-x64.AppImage',
    });
  });

  it('selects matching release assets per platform and arch', () => {
    const assets = [
      {
        name: 'SueLr-Studio-2.2.0-arm64.dmg',
        browser_download_url: 'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SueLr-Studio-2.2.0-arm64.dmg',
      },
      {
        name: 'SueLr-Studio-2.2.0-arm64.zip',
        browser_download_url: 'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SueLr-Studio-2.2.0-arm64.zip',
      },
      {
        name: 'SueLr-Studio-2.2.0-x64.zip',
        browser_download_url: 'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SueLr-Studio-2.2.0-x64.zip',
      },
      {
        name: 'SueLr-Studio.exe',
        browser_download_url: 'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SueLr-Studio.exe',
      },
      {
        name: 'SueLr-Studio-2.2.0-x86_64.AppImage',
        browser_download_url:
          'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SueLr-Studio-2.2.0-x86_64.AppImage',
      },
      {
        name: 'SueLr-Studio-2.2.0-amd64.deb',
        browser_download_url:
          'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SueLr-Studio-2.2.0-amd64.deb',
      },
    ];

    expect(updaterModule.selectReleaseAsset(assets, { platform: 'darwin', arch: 'arm64' })?.name).toBe(
      'SueLr-Studio-2.2.0-arm64.zip',
    );
    expect(updaterModule.selectReleaseAsset(assets, { platform: 'darwin', arch: 'x64' })?.name).toBe(
      'SueLr-Studio-2.2.0-x64.zip',
    );
    expect(updaterModule.selectReleaseAsset(assets, { platform: 'win32', arch: 'x64' })?.name).toBe('SueLr-Studio.exe');
    expect(
      updaterModule.selectReleaseAsset(assets, { platform: 'linux', arch: 'x64', installKind: 'linux-appimage' })?.name,
    ).toBe('SueLr-Studio-2.2.0-x86_64.AppImage');
  });
});

describe('Electron updater lifecycle', () => {
  it('checks, downloads with SHA-256 verification, extracts, and spawns macOS swap script', async () => {
    const tempRoot = makeTempDir('suelr-updater-test-');
    const appsDir = path.join(tempRoot, 'Applications');
    const fakeCurrentApp = path.join(appsDir, 'SueLr Studio.app');
    fs.mkdirSync(path.join(fakeCurrentApp, 'Contents', 'MacOS'), { recursive: true });

    const payload = Buffer.from('fake-zip-archive-bytes');
    const payloadHash = crypto.createHash('sha256').update(payload).digest('hex');

    const releasePayload = {
      tag_name: 'v2.2.0',
      name: 'SueLr Studio v2.2.0',
      body: '更新说明内容',
      html_url: 'https://github.com/sibaishi/SueLr-Studio/releases/tag/v2.2.0',
      published_at: '2026-12-20T15:00:00Z',
      assets: [
        {
          name: 'SueLr-Studio-2.2.0-arm64.zip',
          size: payload.length,
          browser_download_url:
            'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SueLr-Studio-2.2.0-arm64.zip',
        },
        {
          name: 'SHA256SUMS.txt',
          size: 100,
          browser_download_url: 'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SHA256SUMS.txt',
        },
      ],
    };

    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('/releases/latest')) {
        return new Response(JSON.stringify(releasePayload), { status: 200 });
      }
      if (url.endsWith('SHA256SUMS.txt')) {
        return new Response(`${payloadHash}  SueLr-Studio-2.2.0-arm64.zip\n`, { status: 200 });
      }
      return new Response(payload, {
        status: 200,
        headers: { 'content-length': String(payload.length) },
      });
    });

    const stopBackendGracefully = vi.fn(async () => {});
    const exitApp = vi.fn();
    const spawnImpl = vi.fn(() => ({ unref: vi.fn() }));
    const execFileImpl = vi.fn(async (_cmd: string, args: string[]) => {
      const extractDir = args[3];
      const extractedApp = path.join(extractDir, 'SueLr Studio.app');
      fs.mkdirSync(path.join(extractedApp, 'Contents'), { recursive: true });
      fs.writeFileSync(path.join(extractedApp, 'Contents', 'Info.plist'), '<plist/>');
      return { stdout: '', stderr: '' };
    });

    const updater = updaterModule.createAppUpdater({
      currentVersion: '2.1.6',
      platform: 'darwin',
      arch: 'arm64',
      isPackaged: true,
      execPath: path.join(fakeCurrentApp, 'Contents', 'MacOS', 'SueLr Studio'),
      fetchImpl,
      stopBackendGracefully,
      exitApp,
      spawnImpl,
      execFileImpl,
      tempDirRoot: tempRoot,
    });

    const checked = await updater.checkForUpdates();
    expect(checked.status).toBe('available');
    expect(checked.latestVersion).toBe('2.2.0');
    expect(checked.canAutoInstall).toBe(true);

    const installed = await updater.downloadAndInstall();
    expect(installed.status).toBe('installing');
    expect(execFileImpl).toHaveBeenCalledOnce();
    expect(stopBackendGracefully).toHaveBeenCalledOnce();
    const expectedTargetApp = fakeCurrentApp.replaceAll('\\', '/');
    expect(spawnImpl).toHaveBeenCalledWith(
      '/bin/sh',
      expect.arrayContaining([expect.stringMatching(/apply-update\.sh$/), String(process.pid), expectedTargetApp]),
      expect.objectContaining({ detached: true, stdio: 'ignore' }),
    );
    expect(exitApp).toHaveBeenCalledWith(0);
  });

  it('aborts download and reports error when SHA-256 checksum mismatches', async () => {
    const tempRoot = makeTempDir('suelr-updater-badhash-');
    const appsDir = path.join(tempRoot, 'Applications');
    const fakeCurrentApp = path.join(appsDir, 'SueLr Studio.app');
    fs.mkdirSync(path.join(fakeCurrentApp, 'Contents', 'MacOS'), { recursive: true });

    const payload = Buffer.from('corrupted-bytes');
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('/releases/latest')) {
        return new Response(
          JSON.stringify({
            tag_name: 'v2.2.0',
            html_url: 'https://github.com/sibaishi/SueLr-Studio/releases/tag/v2.2.0',
            assets: [
              {
                name: 'SueLr-Studio-2.2.0-arm64.zip',
                size: payload.length,
                browser_download_url:
                  'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SueLr-Studio-2.2.0-arm64.zip',
              },
              {
                name: 'SHA256SUMS.txt',
                size: 100,
                browser_download_url:
                  'https://github.com/sibaishi/SueLr-Studio/releases/download/v2.2.0/SHA256SUMS.txt',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('SHA256SUMS.txt')) {
        return new Response(`${'0'.repeat(64)}  SueLr-Studio-2.2.0-arm64.zip\n`, { status: 200 });
      }
      return new Response(payload, { status: 200 });
    });

    const updater = updaterModule.createAppUpdater({
      currentVersion: '2.1.6',
      platform: 'darwin',
      arch: 'arm64',
      isPackaged: true,
      execPath: path.join(fakeCurrentApp, 'Contents', 'MacOS', 'SueLr Studio'),
      fetchImpl,
      tempDirRoot: tempRoot,
    });

    await updater.checkForUpdates();
    const result = await updater.downloadUpdate();
    expect(result.status).toBe('error');
    expect(String(result.error)).toContain('安装包校验未通过');
  });
});
