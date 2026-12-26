import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

if (process.platform !== 'darwin') {
  console.error('[native:dev] 仅支持在 macOS 上运行原生开发热重载。');
  process.exit(1);
}

const args = new Set(process.argv.slice(2));
const onceMode = args.has('--once') || args.has('--no-watch');
const buildOnly = args.has('--build-only');
const allowKeychainUi = args.has('--allow-keychain-ui');

const repoRoot = process.cwd();
const packagePath = path.resolve(repoRoot, 'native/macos');
const scratchPath = path.resolve(packagePath, '.build');
const backendEntry = path.resolve(repoRoot, 'backend/server.ts');
const iconPath = path.resolve(repoRoot, 'build/icon.icns');
const pkg = JSON.parse(fs.readFileSync(path.resolve(repoRoot, 'package.json'), 'utf8'));

if (!fs.existsSync(backendEntry)) {
  console.error(`[native:dev] 未找到后端入口：${backendEntry}`);
  process.exit(1);
}

const swiftEnv = {
  ...process.env,
  TMPDIR: process.env.TMPDIR || '/tmp',
  CLANG_MODULE_CACHE_PATH: process.env.CLANG_MODULE_CACHE_PATH || '/tmp/swift-clang-cache',
  SWIFTPM_MODULECACHE_OVERRIDE: process.env.SWIFTPM_MODULECACHE_OVERRIDE || '/tmp/swift-module-cache',
};

const swiftBuildArgs = [
  'build',
  '--disable-sandbox',
  '--package-path',
  packagePath,
  '--scratch-path',
  scratchPath,
  '--product',
  'SueLrStudio',
];

const formatTime = () => {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
};

const log = (message) => {
  console.log(`[native:dev ${formatTime()}] ${message}`);
};

function resolveDebugBinaryPath() {
  try {
    const binDir = execFileSync('swift', [...swiftBuildArgs, '--show-bin-path'], {
      env: swiftEnv,
      encoding: 'utf8',
    }).trim();
    const candidate = path.join(binDir, 'SueLrStudio');
    if (fs.existsSync(candidate)) return candidate;
  } catch {
    // Fallback to standard scratch path below.
  }
  return path.join(scratchPath, 'debug', 'SueLrStudio');
}

let appProc = null;
let buildProc = null;
let shuttingDown = false;
let isBusy = false;
let pendingAction = null; // null | 'restart' | 'rebuild'
let debounceTimer = null;
let lastChangedSummary = '';
const watchers = [];

function runIncrementalSwiftBuild() {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    buildProc = spawn('swift', swiftBuildArgs, {
      env: swiftEnv,
      stdio: 'inherit',
    });
    buildProc.on('error', (error) => {
      buildProc = null;
      log(`无法启动 swift 编译：${error.message}`);
      resolve({ ok: false, elapsedMs: Date.now() - startedAt });
    });
    buildProc.on('close', (code) => {
      buildProc = null;
      const elapsedMs = Date.now() - startedAt;
      resolve({ ok: code === 0, elapsedMs });
    });
  });
}

function stopRunningApp() {
  return new Promise((resolve) => {
    const target = appProc;
    if (!target || target.exitCode !== null || target.killed) {
      appProc = null;
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      if (appProc === target) appProc = null;
      resolve();
    };

    const killTimer = setTimeout(() => {
      try {
        target.kill('SIGKILL');
      } catch {
        // Already exited.
      }
      finish();
    }, 2600);

    target.once('exit', finish);
    try {
      target.kill('SIGTERM');
    } catch {
      finish();
    }
  });
}

function launchNativeApp(binaryPath) {
  const env = {
    ...swiftEnv,
    SUELR_NATIVE_DEV_NODE: process.execPath,
    SUELR_NATIVE_DEV_BACKEND: backendEntry,
    SUELR_NATIVE_DEV_VERSION: String(pkg.version || ''),
    SUELR_NATIVE_DEV_WATCH: onceMode ? '0' : '1',
    SUELR_NATIVE_DEV_NO_KEYCHAIN_UI: allowKeychainUi ? '0' : '1',
  };
  if (fs.existsSync(iconPath)) {
    env.SUELR_NATIVE_DEV_ICON = iconPath;
  }

  const child = spawn(binaryPath, [], {
    cwd: repoRoot,
    env,
    stdio: 'inherit',
  });
  appProc = child;

  child.on('exit', (code, signal) => {
    if (appProc === child) appProc = null;
    if (shuttingDown || isBusy) return;
    if (onceMode) {
      process.exit(code ?? 0);
    }
    const reason = signal ? `信号 ${signal}` : `退出码 ${code ?? 0}`;
    log(`窗口已退出（${reason}）。输入 r 回车可重新拉起，修改代码也会自动重新编译打开，Ctrl+C 退出监听。`);
  });
}

async function performCycle(mode, reason) {
  if (shuttingDown) return;
  isBusy = true;

  try {
    if (mode === 'rebuild') {
      log(`${reason}，正在增量编译 Swift…`);
      const result = await runIncrementalSwiftBuild();
      if (shuttingDown) return;
      if (!result.ok) {
        log(`编译失败（${(result.elapsedMs / 1000).toFixed(1)}s），已保留当前运行窗口；修复保存后自动重试。`);
        return;
      }
      log(`增量编译完成（${(result.elapsedMs / 1000).toFixed(1)}s），正在平滑重启应用…`);
    } else {
      log(`${reason}，正在重启原生引擎与应用…`);
    }

    const binaryPath = resolveDebugBinaryPath();
    if (!fs.existsSync(binaryPath)) {
      log(`未找到可执行文件：${binaryPath}`);
      return;
    }

    await stopRunningApp();
    if (shuttingDown) return;
    launchNativeApp(binaryPath);
    log(`SueLr Studio for Mac (dev v${pkg.version}) 已启动。`);
  } finally {
    isBusy = false;
    if (pendingAction && !shuttingDown) {
      const next = pendingAction;
      const summary = lastChangedSummary || '检测到后续文件变更';
      pendingAction = null;
      lastChangedSummary = '';
      void performCycle(next, summary);
    }
  }
}

function scheduleAction(action, changedLabel) {
  if (shuttingDown) return;
  if (action === 'rebuild' || pendingAction !== 'rebuild') {
    pendingAction = pendingAction === 'rebuild' ? 'rebuild' : action;
  }
  lastChangedSummary = `检测到 ${changedLabel} 变更`;

  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    if (isBusy || shuttingDown) return;
    const next = pendingAction || action;
    const summary = lastChangedSummary || `检测到 ${changedLabel} 变更`;
    pendingAction = null;
    lastChangedSummary = '';
    void performCycle(next, summary);
  }, 240);
}

function addRecursiveWatch(targetPath, matcher, action) {
  if (!fs.existsSync(targetPath)) return;
  const watcher = fs.watch(targetPath, { recursive: true }, (_eventType, filename) => {
    if (!filename) return;
    const normalized = String(filename).replaceAll('\\', '/');
    if (normalized.includes('/.build/') || normalized.startsWith('.build/') || normalized.endsWith('.DS_Store')) {
      return;
    }
    if (!matcher(normalized)) return;
    scheduleAction(action, normalized);
  });
  watchers.push(watcher);
}

function setupWatchers() {
  addRecursiveWatch(
    path.join(packagePath, 'Sources'),
    (file) => file.endsWith('.swift'),
    'rebuild',
  );
  addRecursiveWatch(
    packagePath,
    (file) => file === 'Package.swift',
    'rebuild',
  );
  addRecursiveWatch(
    path.resolve(repoRoot, 'backend/src'),
    (file) => file.endsWith('.ts') || file.endsWith('.js') || file.endsWith('.json'),
    'restart',
  );
  addRecursiveWatch(
    path.resolve(repoRoot, 'backend'),
    (file) => file === 'server.ts',
    'restart',
  );
  addRecursiveWatch(
    path.resolve(repoRoot, 'src/shared/workflow'),
    (file) => file.endsWith('.ts') || file.endsWith('.js'),
    'restart',
  );
}

async function shutdownAndExit(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(debounceTimer);
  for (const watcher of watchers) {
    try {
      watcher.close();
    } catch {
      // Ignore close error.
    }
  }
  if (buildProc && buildProc.exitCode === null) {
    try {
      buildProc.kill('SIGTERM');
    } catch {
      // Ignore kill error.
    }
  }
  await stopRunningApp();
  log('已退出 native:dev 监听并清理进程。');
  process.exit(code);
}

process.on('SIGINT', () => {
  void shutdownAndExit(0);
});
process.on('SIGTERM', () => {
  void shutdownAndExit(0);
});

async function main() {
  log(`启动原生快速开发模式（v${pkg.version}，数据隔离目录：SueLr-Studio-Mac）`);
  if (!allowKeychainUi) {
    log('已启用静默钥匙串模式（避免重载弹出系统密码框；如需钥匙串弹窗请加 --allow-keychain-ui）。');
  }

  const initialBuild = await runIncrementalSwiftBuild();
  if (!initialBuild.ok) {
    log(`初始编译失败（${(initialBuild.elapsedMs / 1000).toFixed(1)}s），请修复编译错误后重试。`);
    process.exit(1);
  }
  log(`增量编译就绪（${(initialBuild.elapsedMs / 1000).toFixed(1)}s）。`);

  if (buildOnly) {
    process.exit(0);
  }

  const binaryPath = resolveDebugBinaryPath();
  launchNativeApp(binaryPath);
  log(`SueLr Studio for Mac (dev v${pkg.version}) 已启动。`);

  if (onceMode) return;

  setupWatchers();
  log('正在监听 native/macos/Sources/*.swift 与 backend/src/*.ts（保存后约 2–4 秒自动增量刷新）。');
  log('提示：输入 r 回车可手动重拉窗口，输入 b 回车可强制重新编译，Ctrl+C 退出。');

  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin });
    rl.on('line', (line) => {
      const cmd = line.trim().toLowerCase();
      if (cmd === 'r') {
        scheduleAction('restart', '手动重启指令');
      } else if (cmd === 'b') {
        scheduleAction('rebuild', '手动增量编译指令');
      } else if (cmd === 'q') {
        void shutdownAndExit(0);
      }
    });
  }
}

void main();
