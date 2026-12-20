type AppUpdateStatus =
  'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';

interface AppUpdateState {
  status: AppUpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  releaseName: string | null;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt: string | null;
  platform: string;
  arch: string;
  assetName: string | null;
  assetUrl: string | null;
  assetSize: number;
  checksumAssetUrl: string | null;
  canAutoInstall: boolean;
  autoInstallDisabledReason: string | null;
  downloadedBytes: number;
  totalBytes: number;
  progressPercent: number;
  downloadedFilePath: string | null;
  checkedAt: string | null;
  error: string | null;
}

interface ElectronUpdaterAPI {
  getState(): Promise<AppUpdateState>;
  checkForUpdates(): Promise<AppUpdateState>;
  downloadUpdate(): Promise<AppUpdateState>;
  cancelDownload(): Promise<AppUpdateState>;
  installUpdateAndRestart(): Promise<AppUpdateState>;
  downloadAndInstall(): Promise<AppUpdateState>;
  openReleasePage(): Promise<AppUpdateState>;
  onStateChange(listener: (state: AppUpdateState) => void): () => void;
  onOpenUpdatePanel(listener: () => void): () => void;
}

interface ElectronAPI {
  focusWindow(): void;
  setIconTheme?(theme: 'light' | 'dark'): void;
  updater?: ElectronUpdaterAPI;
}

interface Window {
  electronAPI?: ElectronAPI;
}
