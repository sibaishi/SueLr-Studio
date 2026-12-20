const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { resolvePortableRelaunchPath } = require('./relaunch.cjs');

const DEFAULT_UPDATE_REPO = 'sibaishi/SueLr-Studio';
const CHECKSUM_ASSET_NAME = 'SHA256SUMS.txt';
const TRUSTED_GITHUB_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'codeload.github.com',
]);

function isTrustedUpdateUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !URL.canParse(rawUrl)) return false;
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (TRUSTED_GITHUB_HOSTS.has(host)) return true;
  return host.endsWith('.githubusercontent.com') || host.endsWith('.github.com');
}

function normalizeVersion(rawVersion) {
  if (typeof rawVersion !== 'string') return '';
  return rawVersion.trim().replace(/^v/i, '');
}

function parseSemver(rawVersion) {
  const cleaned = normalizeVersion(rawVersion);
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function compareVersions(left, right) {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return 0;

  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;

  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;

  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < length; i += 1) {
    const partA = a.prerelease[i];
    const partB = b.prerelease[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    const numA = /^\d+$/.test(partA) ? Number(partA) : null;
    const numB = /^\d+$/.test(partB) ? Number(partB) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA > numB ? 1 : -1;
    } else if (numA !== null || numB !== null) {
      return numA !== null ? -1 : 1;
    } else if (partA !== partB) {
      return partA > partB ? 1 : -1;
    }
  }
  return 0;
}

function parseSha256Sums(text) {
  const map = new Map();
  if (typeof text !== 'string') return map;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    const fileName = path.basename(match[2].trim());
    if (fileName) {
      map.set(fileName, hash);
    }
  }
  return map;
}

function resolveMacAppBundlePath(execPath) {
  if (typeof execPath !== 'string' || !execPath) return null;
  const normalized = path.posix.normalize(execPath.replaceAll('\\', '/'));
  const marker = '.app/Contents/';
  const index = normalized.indexOf(marker);
  if (index <= 0) return null;
  return normalized.slice(0, index + 4);
}

function isWritablePath(targetPath, accessSync = fs.accessSync) {
  try {
    accessSync(targetPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveInstallTarget({
  platform = process.platform,
  isPackaged = false,
  execPath = process.execPath,
  env = process.env,
  exists = fs.existsSync,
  accessSync = fs.accessSync,
}) {
  if (!isPackaged) {
    return {
      canAutoInstall: false,
      kind: 'none',
      targetPath: null,
      reason: '当前为开发运行模式，仅支持检查更新与前往下载。',
    };
  }

  if (platform === 'darwin') {
    const appPath = resolveMacAppBundlePath(execPath);
    if (!appPath) {
      return {
        canAutoInstall: false,
        kind: 'none',
        targetPath: null,
        reason: '未识别到标准 macOS .app 应用包路径，请前往 Release 页面手动更新。',
      };
    }
    if (appPath.includes('/AppTranslocation/')) {
      return {
        canAutoInstall: false,
        kind: 'none',
        targetPath: appPath,
        reason: '应用正处于系统随机化隔离路径，请先将应用移入「应用程序」文件夹后再使用一键更新。',
      };
    }
    if (appPath.startsWith('/Volumes/')) {
      return {
        canAutoInstall: false,
        kind: 'none',
        targetPath: appPath,
        reason: '请先将应用从磁盘映像拖入「应用程序」文件夹，再使用一键更新。',
      };
    }
    const parentDir = path.posix.dirname(appPath);
    if (!isWritablePath(parentDir, accessSync)) {
      return {
        canAutoInstall: false,
        kind: 'none',
        targetPath: appPath,
        reason: `当前目录无写入权限（${parentDir}），请前往 Release 页面手动更新。`,
      };
    }
    return {
      canAutoInstall: true,
      kind: 'darwin-app-zip',
      targetPath: appPath,
      reason: null,
    };
  }

  if (platform === 'win32') {
    const portableExe = resolvePortableRelaunchPath({
      platform,
      isPackaged,
      portableExecutableFile: env?.PORTABLE_EXECUTABLE_FILE,
      exists,
    });
    if (!portableExe) {
      return {
        canAutoInstall: false,
        kind: 'none',
        targetPath: null,
        reason: '当前 Windows 运行形态未检测到便携单文件入口，请前往 Release 页面手动更新。',
      };
    }
    const parentDir = path.win32.dirname(portableExe);
    if (!isWritablePath(parentDir, accessSync)) {
      return {
        canAutoInstall: false,
        kind: 'none',
        targetPath: portableExe,
        reason: `当前程序所在目录无写入权限（${parentDir}），请前往 Release 页面手动更新。`,
      };
    }
    return {
      canAutoInstall: true,
      kind: 'win-portable',
      targetPath: portableExe,
      reason: null,
    };
  }

  if (platform === 'linux') {
    const appImagePath = typeof env?.APPIMAGE === 'string' && env.APPIMAGE.trim() ? env.APPIMAGE.trim() : null;
    if (!appImagePath || !path.posix.isAbsolute(appImagePath) || !exists(appImagePath)) {
      return {
        canAutoInstall: false,
        kind: 'none',
        targetPath: null,
        reason: 'Linux 一键更新仅支持 AppImage 形态；若通过 deb 包安装请下载新安装包覆盖升级。',
      };
    }
    const parentDir = path.posix.dirname(appImagePath);
    if (!isWritablePath(parentDir, accessSync)) {
      return {
        canAutoInstall: false,
        kind: 'none',
        targetPath: appImagePath,
        reason: `当前 AppImage 所在目录无写入权限（${parentDir}），请前往 Release 页面手动更新。`,
      };
    }
    return {
      canAutoInstall: true,
      kind: 'linux-appimage',
      targetPath: appImagePath,
      reason: null,
    };
  }

  return {
    canAutoInstall: false,
    kind: 'none',
    targetPath: null,
    reason: '当前平台暂不支持一键更新，请前往 Release 页面手动下载。',
  };
}

function selectReleaseAsset(assets, { platform = process.platform, arch = process.arch, installKind = 'none' }) {
  const validAssets = (Array.isArray(assets) ? assets : []).filter(
    (asset) =>
      asset &&
      typeof asset.name === 'string' &&
      typeof asset.browser_download_url === 'string' &&
      isTrustedUpdateUrl(asset.browser_download_url),
  );

  const archTokens = arch === 'arm64' ? ['arm64', 'aarch64'] : ['x64', 'x86_64', 'amd64'];
  const matchesArch = (name) => {
    const lower = name.toLowerCase();
    return archTokens.some((token) => lower.includes(token));
  };

  if (platform === 'darwin') {
    const zipForArch = validAssets.find((asset) => asset.name.endsWith('.zip') && matchesArch(asset.name));
    if (zipForArch) return zipForArch;
    const dmgForArch = validAssets.find((asset) => asset.name.endsWith('.dmg') && matchesArch(asset.name));
    if (dmgForArch) return dmgForArch;
    return validAssets.find((asset) => asset.name.endsWith('.zip') || asset.name.endsWith('.dmg')) || null;
  }

  if (platform === 'win32') {
    const exactPortable = validAssets.find((asset) => asset.name.toLowerCase() === 'suelr-studio.exe');
    if (exactPortable) return exactPortable;
    return validAssets.find((asset) => asset.name.toLowerCase().endsWith('.exe')) || null;
  }

  if (platform === 'linux') {
    const appImageForArch = validAssets.find((asset) => asset.name.endsWith('.AppImage') && matchesArch(asset.name));
    if (installKind === 'linux-appimage' && appImageForArch) return appImageForArch;
    const debForArch = validAssets.find((asset) => asset.name.endsWith('.deb') && matchesArch(asset.name));
    return (
      appImageForArch ||
      debForArch ||
      validAssets.find((asset) => asset.name.endsWith('.AppImage') || asset.name.endsWith('.deb')) ||
      null
    );
  }

  return null;
}

function isAssetAutoInstallable(asset, installTarget) {
  if (!asset || !installTarget?.canAutoInstall) return false;
  const lowerName = asset.name.toLowerCase();
  if (installTarget.kind === 'darwin-app-zip') return lowerName.endsWith('.zip');
  if (installTarget.kind === 'win-portable') return lowerName.endsWith('.exe');
  if (installTarget.kind === 'linux-appimage') return lowerName.endsWith('.appimage');
  return false;
}

function buildMacSwapScript() {
  return [
    '#!/bin/sh',
    'set -eu',
    'OLD_PID="$1"',
    'TARGET_APP="$2"',
    'STAGED_APP="$3"',
    'TEMP_ROOT="$4"',
    'BACKUP_APP="${TARGET_APP}.bak"',
    '',
    'i=0',
    'while kill -0 "$OLD_PID" 2>/dev/null; do',
    '  i=$((i + 1))',
    '  if [ "$i" -ge 150 ]; then',
    '    exit 1',
    '  fi',
    '  sleep 0.2',
    'done',
    '',
    'rm -rf "$BACKUP_APP"',
    'mv "$TARGET_APP" "$BACKUP_APP"',
    'if ! mv "$STAGED_APP" "$TARGET_APP"; then',
    '  mv "$BACKUP_APP" "$TARGET_APP" 2>/dev/null || true',
    '  exit 1',
    'fi',
    'rm -rf "$BACKUP_APP"',
    '/usr/bin/xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true',
    '/usr/bin/open -n "$TARGET_APP" >/dev/null 2>&1 || /usr/bin/open "$TARGET_APP" >/dev/null 2>&1 || true',
    'rm -rf "$TEMP_ROOT" 2>/dev/null || true',
    '',
  ].join('\n');
}

function buildLinuxSwapScript() {
  return [
    '#!/bin/sh',
    'set -eu',
    'OLD_PID="$1"',
    'TARGET_APP="$2"',
    'STAGED_APP="$3"',
    'TEMP_ROOT="$4"',
    'BACKUP_APP="${TARGET_APP}.bak"',
    '',
    'i=0',
    'while kill -0 "$OLD_PID" 2>/dev/null; do',
    '  i=$((i + 1))',
    '  if [ "$i" -ge 150 ]; then',
    '    exit 1',
    '  fi',
    '  sleep 0.2',
    'done',
    '',
    'chmod +x "$STAGED_APP"',
    'rm -f "$BACKUP_APP"',
    'mv "$TARGET_APP" "$BACKUP_APP"',
    'if ! mv "$STAGED_APP" "$TARGET_APP"; then',
    '  mv "$BACKUP_APP" "$TARGET_APP" 2>/dev/null || true',
    '  exit 1',
    'fi',
    'rm -f "$BACKUP_APP"',
    'nohup "$TARGET_APP" >/dev/null 2>&1 &',
    'rm -rf "$TEMP_ROOT" 2>/dev/null || true',
    '',
  ].join('\n');
}

function buildWindowsSwapScript() {
  return [
    'param(',
    '  [Parameter(Mandatory=$true)][int]$OldPid,',
    '  [Parameter(Mandatory=$true)][string]$TargetExe,',
    '  [Parameter(Mandatory=$true)][string]$StagedExe,',
    '  [Parameter(Mandatory=$true)][string]$TempRoot',
    ')',
    '$ErrorActionPreference = "Stop"',
    '$BackupExe = "$TargetExe.bak"',
    '',
    'for ($i = 0; $i -lt 150; $i++) {',
    '  if (-not (Get-Process -Id $OldPid -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    'Start-Sleep -Milliseconds 300',
    '',
    'if (Test-Path -LiteralPath $BackupExe) { Remove-Item -LiteralPath $BackupExe -Force }',
    'Move-Item -LiteralPath $TargetExe -Destination $BackupExe -Force',
    'try {',
    '  Copy-Item -LiteralPath $StagedExe -Destination $TargetExe -Force',
    '} catch {',
    '  if (Test-Path -LiteralPath $BackupExe) {',
    '    Move-Item -LiteralPath $BackupExe -Destination $TargetExe -Force',
    '  }',
    '  throw',
    '}',
    'if (Test-Path -LiteralPath $BackupExe) { Remove-Item -LiteralPath $BackupExe -Force }',
    'Start-Process -FilePath $TargetExe',
    'if (Test-Path -LiteralPath $TempRoot) {',
    '  Remove-Item -LiteralPath $TempRoot -Recurse -Force -ErrorAction SilentlyContinue',
    '}',
    '',
  ].join('\r\n');
}

function runExecFile(command, args) {
  return new Promise((resolveExec, rejectExec) => {
    execFile(command, args, (error, stdout, stderr) => {
      if (error) {
        rejectExec(new Error(stderr?.trim() || error.message));
        return;
      }
      resolveExec({ stdout, stderr });
    });
  });
}

function findExtractedMacApp(extractDir) {
  const entries = fs.readdirSync(extractDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.endsWith('.app')) {
      const candidate = path.join(extractDir, entry.name);
      if (fs.existsSync(path.join(candidate, 'Contents', 'Info.plist'))) {
        return candidate;
      }
    }
  }
  return null;
}

function resolveUpdateRepo({ env = process.env, readRepo } = {}) {
  const fromEnv = typeof env?.APP_UPDATE_REPO === 'string' ? env.APP_UPDATE_REPO.trim() : '';
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fromEnv)) {
    return fromEnv;
  }
  if (typeof readRepo === 'function') {
    const repo = readRepo();
    if (typeof repo === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim())) {
      return repo.trim();
    }
  }
  return DEFAULT_UPDATE_REPO;
}

function createAppUpdater({
  currentVersion,
  platform = process.platform,
  arch = process.arch,
  isPackaged = false,
  execPath = process.execPath,
  env = process.env,
  resolveAppPath,
  stopBackendGracefully = async () => {},
  exitApp = () => {},
  openExternal = async () => {},
  onStateChange = () => {},
  fetchImpl,
  spawnImpl = spawn,
  execFileImpl = runExecFile,
  tempDirRoot = os.tmpdir(),
}) {
  const repo = resolveUpdateRepo({ env });
  const installTarget = resolveInstallTarget({
    platform,
    isPackaged,
    execPath,
    env,
  });

  let cachedProxyFetch = fetchImpl || null;
  let activeDownloadAbort = null;
  let activeDownloadInfo = null;

  let state = {
    status: 'idle',
    currentVersion: normalizeVersion(currentVersion) || '0.0.0',
    latestVersion: null,
    releaseName: null,
    releaseNotes: '',
    releaseUrl: `https://github.com/${repo}/releases`,
    publishedAt: null,
    platform,
    arch,
    assetName: null,
    assetUrl: null,
    assetSize: 0,
    checksumAssetUrl: null,
    canAutoInstall: false,
    autoInstallDisabledReason: installTarget.reason,
    downloadedBytes: 0,
    totalBytes: 0,
    progressPercent: 0,
    downloadedFilePath: null,
    checkedAt: null,
    error: null,
  };

  function getState() {
    return { ...state };
  }

  function setState(patch) {
    state = { ...state, ...patch };
    try {
      onStateChange(getState());
    } catch (error) {
      console.warn('Updater state listener error:', error?.message || error);
    }
    return getState();
  }

  async function getFetch() {
    if (cachedProxyFetch) return cachedProxyFetch;
    if (typeof resolveAppPath === 'function') {
      try {
        const fetchModuleUrl = pathToFileURL(
          resolveAppPath('backend', 'src', 'platform', 'http', 'proxy-aware-fetch.ts'),
        ).href;
        const mod = await import(fetchModuleUrl);
        if (typeof mod?.proxyAwareFetch === 'function') {
          cachedProxyFetch = mod.proxyAwareFetch;
          return cachedProxyFetch;
        }
      } catch {
        // Fallback to native fetch if embedded backend proxy helper cannot be imported.
      }
    }
    cachedProxyFetch = globalThis.fetch.bind(globalThis);
    return cachedProxyFetch;
  }

  function cleanupDownloadDir(dirPath) {
    if (!dirPath) return;
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors
    }
  }

  async function checkForUpdates() {
    if (state.status === 'downloading' || state.status === 'installing') {
      return getState();
    }

    setState({
      status: 'checking',
      error: null,
    });

    try {
      const doFetch = await getFetch();
      const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
      const response = await doFetch(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `SueLr-Studio/${state.currentVersion}`,
        },
        signal: AbortSignal.timeout(15_000),
      });

      if (response.status === 404) {
        return setState({
          status: 'up-to-date',
          latestVersion: state.currentVersion,
          checkedAt: new Date().toISOString(),
          error: null,
        });
      }

      if (!response.ok) {
        throw new Error(`检查更新失败（GitHub API 返回 HTTP ${response.status}）`);
      }

      const release = await response.json();
      const latestVersion = normalizeVersion(release?.tag_name || release?.name || '');
      if (!latestVersion) {
        throw new Error('未能从最新 Release 中解析到有效版本号。');
      }

      const releaseUrl =
        typeof release?.html_url === 'string' && isTrustedUpdateUrl(release.html_url)
          ? release.html_url
          : `https://github.com/${repo}/releases`;

      const assets = Array.isArray(release?.assets) ? release.assets : [];
      const selectedAsset = selectReleaseAsset(assets, {
        platform,
        arch,
        installKind: installTarget.kind,
      });
      const checksumAsset = assets.find(
        (asset) => asset?.name === CHECKSUM_ASSET_NAME && isTrustedUpdateUrl(asset?.browser_download_url),
      );

      const hasNewer = compareVersions(latestVersion, state.currentVersion) > 0;
      const autoInstallable = hasNewer && isAssetAutoInstallable(selectedAsset, installTarget);

      let disabledReason = installTarget.reason;
      if (hasNewer && installTarget.canAutoInstall && !autoInstallable) {
        disabledReason = `最新版本尚未找到适配当前系统（${platform}/${arch}）的自动更新包，请前往 Release 页面手动下载。`;
      }

      if (!hasNewer) {
        return setState({
          status: 'up-to-date',
          latestVersion,
          releaseName: release?.name || `v${latestVersion}`,
          releaseNotes: typeof release?.body === 'string' ? release.body : '',
          releaseUrl,
          publishedAt: typeof release?.published_at === 'string' ? release.published_at : null,
          assetName: selectedAsset?.name || null,
          assetUrl: selectedAsset?.browser_download_url || null,
          assetSize: Number(selectedAsset?.size) || 0,
          checksumAssetUrl: checksumAsset?.browser_download_url || null,
          canAutoInstall: false,
          autoInstallDisabledReason: disabledReason,
          checkedAt: new Date().toISOString(),
          error: null,
        });
      }

      return setState({
        status: 'available',
        latestVersion,
        releaseName: release?.name || `v${latestVersion}`,
        releaseNotes: typeof release?.body === 'string' ? release.body : '',
        releaseUrl,
        publishedAt: typeof release?.published_at === 'string' ? release.published_at : null,
        assetName: selectedAsset?.name || null,
        assetUrl: selectedAsset?.browser_download_url || null,
        assetSize: Number(selectedAsset?.size) || 0,
        checksumAssetUrl: checksumAsset?.browser_download_url || null,
        canAutoInstall: autoInstallable,
        autoInstallDisabledReason: autoInstallable ? null : disabledReason,
        downloadedBytes: 0,
        totalBytes: Number(selectedAsset?.size) || 0,
        progressPercent: 0,
        downloadedFilePath: null,
        checkedAt: new Date().toISOString(),
        error: null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return setState({
        status: 'error',
        checkedAt: new Date().toISOString(),
        error: message,
      });
    }
  }

  async function fetchExpectedSha256(doFetch, checksumUrl, assetName, signal) {
    if (!checksumUrl || !isTrustedUpdateUrl(checksumUrl)) return null;
    const response = await doFetch(checksumUrl, {
      headers: {
        'User-Agent': `SueLr-Studio/${state.currentVersion}`,
      },
      signal,
    });
    if (!response.ok) {
      throw new Error(`下载校验文件失败（HTTP ${response.status}）`);
    }
    const text = await response.text();
    const checksums = parseSha256Sums(text);
    const expected = checksums.get(path.basename(assetName));
    if (!expected) {
      throw new Error(`校验文件中未找到 ${assetName} 对应的 SHA-256 摘要。`);
    }
    return expected;
  }

  async function downloadUpdate() {
    if (state.status === 'downloading' || state.status === 'installing') {
      return getState();
    }
    if (!state.assetUrl || !state.assetName || !isTrustedUpdateUrl(state.assetUrl)) {
      return setState({
        status: 'error',
        error: '未找到可用的安装包下载地址，请先检查更新或前往 Release 页面手动下载。',
      });
    }

    if (activeDownloadInfo?.tempRoot) {
      cleanupDownloadDir(activeDownloadInfo.tempRoot);
      activeDownloadInfo = null;
    }

    const abortController = new AbortController();
    activeDownloadAbort = abortController;

    const safeVersion = normalizeVersion(state.latestVersion || 'latest').replace(/[^0-9A-Za-z._-]/g, '_');
    const tempRoot = fs.mkdtempSync(path.join(tempDirRoot, `suelr-update-${safeVersion}-`));
    const safeFileName = path.basename(state.assetName);
    const filePath = path.join(tempRoot, safeFileName);
    activeDownloadInfo = { tempRoot, filePath };

    setState({
      status: 'downloading',
      downloadedBytes: 0,
      totalBytes: state.assetSize || 0,
      progressPercent: 0,
      downloadedFilePath: null,
      error: null,
    });

    try {
      const doFetch = await getFetch();
      const expectedSha256 = state.checksumAssetUrl
        ? await fetchExpectedSha256(doFetch, state.checksumAssetUrl, safeFileName, abortController.signal)
        : null;

      const response = await doFetch(state.assetUrl, {
        headers: {
          'User-Agent': `SueLr-Studio/${state.currentVersion}`,
        },
        redirect: 'follow',
        signal: abortController.signal,
      });

      if (!response.ok) {
        throw new Error(`下载更新包失败（HTTP ${response.status}）`);
      }

      if (response.url && !isTrustedUpdateUrl(response.url)) {
        throw new Error('更新包重定向到了非受信任的地址，已中止下载。');
      }

      const contentLength = Number(response.headers.get('content-length')) || state.assetSize || 0;
      const hash = crypto.createHash('sha256');
      const writeStream = fs.createWriteStream(filePath);
      let downloadedBytes = 0;
      let lastEmitAt = 0;

      try {
        if (!response.body) {
          const buffer = Buffer.from(await response.arrayBuffer());
          hash.update(buffer);
          writeStream.write(buffer);
          downloadedBytes = buffer.length;
        } else {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value);
            hash.update(chunk);
            if (!writeStream.write(chunk)) {
              await new Promise((resolveDrain) => writeStream.once('drain', resolveDrain));
            }
            downloadedBytes += chunk.length;
            const now = Date.now();
            if (now - lastEmitAt >= 120) {
              lastEmitAt = now;
              const percent = contentLength > 0 ? Math.min(99, Math.round((downloadedBytes / contentLength) * 100)) : 0;
              setState({
                downloadedBytes,
                totalBytes: contentLength,
                progressPercent: percent,
              });
            }
          }
        }
        await new Promise((resolveEnd, rejectEnd) => {
          writeStream.once('error', rejectEnd);
          writeStream.end(() => resolveEnd());
        });
      } catch (streamError) {
        writeStream.destroy();
        throw streamError;
      }

      const actualSha256 = hash.digest('hex').toLowerCase();
      if (expectedSha256 && actualSha256 !== expectedSha256) {
        throw new Error('安装包 SHA-256 校验未通过，文件可能已损坏，已中止更新。');
      }

      activeDownloadAbort = null;
      return setState({
        status: 'ready',
        downloadedBytes,
        totalBytes: contentLength || downloadedBytes,
        progressPercent: 100,
        downloadedFilePath: filePath,
        error: null,
      });
    } catch (error) {
      activeDownloadAbort = null;
      cleanupDownloadDir(tempRoot);
      activeDownloadInfo = null;

      if (error?.name === 'AbortError') {
        return setState({
          status: state.latestVersion ? 'available' : 'idle',
          downloadedBytes: 0,
          progressPercent: 0,
          downloadedFilePath: null,
          error: null,
        });
      }

      const message = error instanceof Error ? error.message : String(error);
      return setState({
        status: 'error',
        downloadedFilePath: null,
        error: message,
      });
    }
  }

  function cancelDownload() {
    if (activeDownloadAbort) {
      activeDownloadAbort.abort();
      activeDownloadAbort = null;
    }
    return getState();
  }

  async function installUpdateAndRestart() {
    if (!state.canAutoInstall || !installTarget.targetPath) {
      return setState({
        status: 'error',
        error: state.autoInstallDisabledReason || '当前环境不支持自动安装，请前往 Release 页面手动下载。',
      });
    }

    if (!activeDownloadInfo?.filePath || !fs.existsSync(activeDownloadInfo.filePath)) {
      return setState({
        status: 'error',
        error: '更新包尚未下载完成，请重新点击一键更新。',
      });
    }

    setState({
      status: 'installing',
      error: null,
    });

    const { tempRoot, filePath } = activeDownloadInfo;
    try {
      if (installTarget.kind === 'darwin-app-zip') {
        const extractDir = path.join(tempRoot, 'extracted');
        fs.mkdirSync(extractDir, { recursive: true });
        await execFileImpl('/usr/bin/ditto', ['-x', '-k', filePath, extractDir]);

        const stagedApp = findExtractedMacApp(extractDir);
        if (!stagedApp) {
          throw new Error('更新压缩包中未找到有效的 macOS .app 应用包。');
        }

        const scriptPath = path.join(tempRoot, 'apply-update.sh');
        fs.writeFileSync(scriptPath, buildMacSwapScript(), { mode: 0o700 });

        await stopBackendGracefully();
        const child = spawnImpl('/bin/sh', [scriptPath, String(process.pid), installTarget.targetPath, stagedApp, tempRoot], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref?.();
        exitApp(0);
        return getState();
      }

      if (installTarget.kind === 'win-portable') {
        const scriptPath = path.join(tempRoot, 'apply-update.ps1');
        fs.writeFileSync(scriptPath, buildWindowsSwapScript(), 'utf8');

        await stopBackendGracefully();
        const child = spawnImpl(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-WindowStyle',
            'Hidden',
            '-File',
            scriptPath,
            '-OldPid',
            String(process.pid),
            '-TargetExe',
            installTarget.targetPath,
            '-StagedExe',
            filePath,
            '-TempRoot',
            tempRoot,
          ],
          {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          },
        );
        child.unref?.();
        exitApp(0);
        return getState();
      }

      if (installTarget.kind === 'linux-appimage') {
        const scriptPath = path.join(tempRoot, 'apply-update.sh');
        fs.writeFileSync(scriptPath, buildLinuxSwapScript(), { mode: 0o700 });

        await stopBackendGracefully();
        const child = spawnImpl('/bin/sh', [scriptPath, String(process.pid), installTarget.targetPath, filePath, tempRoot], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref?.();
        exitApp(0);
        return getState();
      }

      throw new Error('不支持的更新安装类型。');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return setState({
        status: 'error',
        error: `安装更新失败：${message}`,
      });
    }
  }

  async function downloadAndInstall() {
    if (state.status !== 'available' && state.status !== 'ready') {
      const checked = await checkForUpdates();
      if (checked.status !== 'available') {
        return checked;
      }
    }

    if (!state.canAutoInstall) {
      await openReleasePage();
      return getState();
    }

    if (state.status !== 'ready') {
      const downloaded = await downloadUpdate();
      if (downloaded.status !== 'ready') {
        return downloaded;
      }
    }

    return installUpdateAndRestart();
  }

  async function openReleasePage() {
    const targetUrl = state.releaseUrl && isTrustedUpdateUrl(state.releaseUrl)
      ? state.releaseUrl
      : `https://github.com/${repo}/releases`;
    await openExternal(targetUrl);
    return getState();
  }

  return {
    getState,
    checkForUpdates,
    downloadUpdate,
    cancelDownload,
    installUpdateAndRestart,
    downloadAndInstall,
    openReleasePage,
  };
}

module.exports = {
  CHECKSUM_ASSET_NAME,
  DEFAULT_UPDATE_REPO,
  buildLinuxSwapScript,
  buildMacSwapScript,
  buildWindowsSwapScript,
  compareVersions,
  createAppUpdater,
  isAssetAutoInstallable,
  isTrustedUpdateUrl,
  normalizeVersion,
  parseSemver,
  parseSha256Sums,
  resolveInstallTarget,
  resolveMacAppBundlePath,
  resolveUpdateRepo,
  selectReleaseAsset,
};
