import { APP_VERSION } from '@/domains/workflow/lib/constants';
import { useAppUpdater } from '@/shared/runtime/useAppUpdater';
import { Button } from '@/ui/FormPrimitives';
import { Badge } from '@/ui/PanelPrimitives';
import { themeColors as T } from '@/ui/theme';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatPlatformLabel(platform?: string, arch?: string): string {
  const osLabel =
    platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : platform === 'linux' ? 'Linux' : platform;
  if (!osLabel) return '桌面客户端';
  return arch ? `${osLabel} (${arch})` : osLabel;
}

function getStatusBadge(state: AppUpdateState | null): { label: string; accent?: string } {
  if (!state) return { label: '就绪' };
  switch (state.status) {
    case 'checking':
      return { label: '正在检查更新…', accent: T.blue };
    case 'up-to-date':
      return { label: '已是最新', accent: T.green };
    case 'available':
      return { label: `发现新版本 v${state.latestVersion}`, accent: T.blue };
    case 'downloading':
      return { label: `正在下载 · ${state.progressPercent}%`, accent: T.blue };
    case 'ready':
      return { label: '已下载，待安装', accent: T.green };
    case 'installing':
      return { label: '正在安装更新…', accent: T.orange };
    case 'error':
      return { label: '检查或更新失败', accent: T.red };
    default:
      return { label: '未检查' };
  }
}

export function AppUpdateCard() {
  const {
    supported,
    state,
    checkForUpdates,
    downloadAndInstall,
    installUpdateAndRestart,
    cancelDownload,
    openReleasePage,
  } = useAppUpdater();

  if (!supported) {
    return (
      <div className="settings-muted-card settings-card-padded settings-update-card" data-testid="settings-update-card">
        <div className="settings-update-card__header">
          <div>
            <div className="settings-eyebrow">应用更新</div>
            <div className="settings-update-card__title">SueLr Studio v{APP_VERSION}</div>
          </div>
          <Badge>本地 Web 模式</Badge>
        </div>
        <div className="settings-info-card__meta">Web 模式请更新项目后重新启动。</div>
        <details className="settings-info-card__meta">
          <summary>维护步骤</summary>
          拉取最新代码，重新构建后启动。
        </details>
      </div>
    );
  }

  const badge = getStatusBadge(state);
  const currentVersion = state?.currentVersion || APP_VERSION;
  const isChecking = state?.status === 'checking';
  const isDownloading = state?.status === 'downloading';
  const isInstalling = state?.status === 'installing';
  const isAvailable = state?.status === 'available';
  const isReady = state?.status === 'ready';
  const busy = isChecking || isDownloading || isInstalling;

  return (
    <div className="settings-muted-card settings-card-padded settings-update-card" data-testid="settings-update-card">
      <div className="settings-update-card__header">
        <div>
          <div className="settings-eyebrow">应用更新</div>
          <div className="settings-update-card__title">
            SueLr Studio v{currentVersion}
            <span className="settings-update-card__platform">{formatPlatformLabel(state?.platform, state?.arch)}</span>
          </div>
        </div>
        <Badge accent={badge.accent}>{badge.label}</Badge>
      </div>

      {isAvailable && state?.latestVersion ? (
        <div className="settings-update-card__body">
          <div className="settings-info-card__meta">
            最新版本：<strong>v{state.latestVersion}</strong>
            {state.assetName ? ` · 安装包：${state.assetName}` : ''}
            {state.assetSize > 0 ? `（${formatBytes(state.assetSize)}）` : ''}
          </div>
          {state.releaseNotes.trim() ? (
            <pre className="settings-update-card__notes">{state.releaseNotes.trim()}</pre>
          ) : null}
          {!state.canAutoInstall && state.autoInstallDisabledReason ? (
            <div className="settings-info-card__hint">{state.autoInstallDisabledReason}</div>
          ) : null}
        </div>
      ) : null}

      {isDownloading && state ? (
        <div className="settings-update-card__progress">
          <div className="settings-update-card__progress-meta settings-tabular-nums">
            <span>正在下载 {state.assetName || '更新包'}...</span>
            <span>
              {formatBytes(state.downloadedBytes)}
              {state.totalBytes > 0 ? ` / ${formatBytes(state.totalBytes)}` : ''}（{state.progressPercent}%）
            </span>
          </div>
          <div
            className="settings-update-card__progress-track"
            role="progressbar"
            aria-valuenow={state.progressPercent}
          >
            <div
              className="settings-update-card__progress-fill"
              style={{ width: `${Math.max(2, Math.min(100, state.progressPercent))}%` }}
            />
          </div>
        </div>
      ) : null}

      {state?.status === 'up-to-date' ? (
        <div className="settings-info-card__meta">当前已是最新版本，无需更新。</div>
      ) : null}

      {state?.status === 'installing' ? (
        <div className="settings-info-card__meta">正在关闭本地服务并替换应用包，稍后将自动重新启动…</div>
      ) : null}

      {state?.status === 'error' && state.error ? (
        <div className="settings-update-card__error">{state.error}</div>
      ) : null}

      <div className="settings-update-card__actions">
        {isAvailable && state?.canAutoInstall ? (
          <Button
            label="更新并重启"
            onClick={() => {
              void downloadAndInstall();
            }}
            data-testid="settings-update-install"
            small
            className="settings-btn-auto"
          />
        ) : null}

        {isAvailable && !state?.canAutoInstall ? (
          <Button
            label="打开版本下载页"
            onClick={() => {
              void openReleasePage();
            }}
            data-testid="settings-update-open-release"
            small
            className="settings-btn-auto"
          />
        ) : null}

        {isReady ? (
          <Button
            label="安装并重启"
            onClick={() => {
              void installUpdateAndRestart();
            }}
            data-testid="settings-update-restart"
            small
            className="settings-btn-auto"
          />
        ) : null}

        {isDownloading ? (
          <Button
            label="取消下载"
            variant="secondary"
            onClick={() => {
              void cancelDownload();
            }}
            data-testid="settings-update-cancel"
            small
            className="settings-btn-auto"
          />
        ) : null}

        {!isDownloading && !isInstalling ? (
          <Button
            label={isChecking ? '正在检查更新…' : '检查更新'}
            variant={isAvailable || isReady ? 'secondary' : 'primary'}
            disabled={busy}
            onClick={() => {
              void checkForUpdates();
            }}
            data-testid="settings-update-check"
            small
            className="settings-btn-auto"
          />
        ) : null}

        {state?.releaseUrl && !isDownloading && !isInstalling ? (
          <Button
            label="查看 Release"
            variant="secondary"
            onClick={() => {
              void openReleasePage();
            }}
            small
            className="settings-btn-auto"
          />
        ) : null}
      </div>
    </div>
  );
}
