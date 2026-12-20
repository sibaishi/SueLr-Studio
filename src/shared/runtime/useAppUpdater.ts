import { useCallback, useEffect, useState } from 'react';

export function useAppUpdater() {
  const updaterApi = typeof window !== 'undefined' ? window.electronAPI?.updater : undefined;
  const [state, setState] = useState<AppUpdateState | null>(null);

  useEffect(() => {
    if (!updaterApi) return;
    let active = true;
    void updaterApi
      .getState()
      .then((initialState) => {
        if (active) setState(initialState);
      })
      .catch(() => {
        // Ignore IPC initialization errors outside desktop runtime.
      });
    const unsubscribe = updaterApi.onStateChange((nextState) => {
      if (active) setState(nextState);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [updaterApi]);

  const checkForUpdates = useCallback(async () => {
    if (!updaterApi) return null;
    const next = await updaterApi.checkForUpdates();
    setState(next);
    return next;
  }, [updaterApi]);

  const downloadAndInstall = useCallback(async () => {
    if (!updaterApi) return null;
    const next = await updaterApi.downloadAndInstall();
    setState(next);
    return next;
  }, [updaterApi]);

  const installUpdateAndRestart = useCallback(async () => {
    if (!updaterApi) return null;
    const next = await updaterApi.installUpdateAndRestart();
    setState(next);
    return next;
  }, [updaterApi]);

  const cancelDownload = useCallback(async () => {
    if (!updaterApi) return null;
    const next = await updaterApi.cancelDownload();
    setState(next);
    return next;
  }, [updaterApi]);

  const openReleasePage = useCallback(async () => {
    if (!updaterApi) return null;
    return updaterApi.openReleasePage();
  }, [updaterApi]);

  return {
    supported: Boolean(updaterApi),
    state,
    checkForUpdates,
    downloadAndInstall,
    installUpdateAndRestart,
    cancelDownload,
    openReleasePage,
  };
}
