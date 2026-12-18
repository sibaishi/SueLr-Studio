import { useEffect, useState } from 'react';
import type { ClientDownloadDirectoryState, StorageSettingsPayload } from '@/features/settings';
import { useToast } from '@/providers/ToastContext';
import type { SettingsPanelServices } from '../settingsPanelServices';

type UseStorageAndBackendParams = {
  addLog: (level: string, message: string) => void;
  projectBusy: boolean;
  services: SettingsPanelServices;
};

export function useStorageAndBackend({ addLog, projectBusy, services }: UseStorageAndBackendParams) {
  const toast = useToast();
  const [storageSettings, setStorageSettings] = useState<StorageSettingsPayload | null>(null);
  const [storagePathDraft, setStoragePathDraft] = useState('');
  const [storagePathPicking, setStoragePathPicking] = useState(false);
  const [storageSettingsLoading, setStorageSettingsLoading] = useState(true);
  const [storageSettingsSaving, setStorageSettingsSaving] = useState(false);
  const [clientDownloadDirectory, setClientDownloadDirectory] = useState<ClientDownloadDirectoryState | null>(null);
  const [backendRestarting, setBackendRestarting] = useState(false);

  const runtimeCapabilities = services.getRuntimeCapabilitiesSnapshot();
  const canSelectDirectory = runtimeCapabilities?.canSelectDirectory ?? false;
  const canRestartBackend = runtimeCapabilities?.canRestartBackend ?? false;
  const isServerRuntime = false;

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setStorageSettingsLoading(true);
      try {
        const serverOk = await services.checkSettingsServer().catch(() => false);
        if (!serverOk) {
          if (!cancelled) {
            setStorageSettings(null);
            setStoragePathDraft('');
          }
          return;
        }

        const next = await services.loadStorageSettings();
        if (cancelled) return;
        setStorageSettings(next);
        setStoragePathDraft(next?.customRoot || '');
        setClientDownloadDirectory(services.loadClientDownloadDirectoryState());
      } catch (error) {
        if (!cancelled) {
          addLog('error', error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (!cancelled) {
          setStorageSettingsLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [addLog, services]);

  const saveStoragePath = async () => {
    if (isServerRuntime) {
      if (!clientDownloadDirectory) {
        addLog('error', '请先选择浏览器自动下载目录');
        return;
      }
      addLog('success', `浏览器自动下载目录已生效：${clientDownloadDirectory.label}`);
      return;
    }

    const nextPath = storagePathDraft.trim();
    if (!nextPath) {
      addLog('error', '请先选择自定义存储路径');
      return;
    }

    setStorageSettingsSaving(true);
    try {
      const next = await services.saveStorageSettings(nextPath);
      setStorageSettings(next);
      setStoragePathDraft(next.customRoot || '');
      addLog('success', '存储路径已保存，重启后端后生效');
    } catch (error) {
      addLog('error', error instanceof Error ? error.message : String(error));
    } finally {
      setStorageSettingsSaving(false);
    }
  };

  const resetStoragePath = async () => {
    if (isServerRuntime) {
      setStorageSettingsSaving(true);
      try {
        await services.resetClientDownloadDirectory();
        setClientDownloadDirectory(null);
        setStoragePathDraft('');
        addLog('success', '已清除浏览器自动下载目录，下次将回退到手动下载');
      } catch (error) {
        addLog('error', error instanceof Error ? error.message : String(error));
      } finally {
        setStorageSettingsSaving(false);
      }
      return;
    }

    setStorageSettingsSaving(true);
    try {
      const next = await services.resetStorageSettings();
      setStorageSettings(next);
      setStoragePathDraft('');
      addLog('success', '存储路径已恢复默认，重启后端后生效');
    } catch (error) {
      addLog('error', error instanceof Error ? error.message : String(error));
    } finally {
      setStorageSettingsSaving(false);
    }
  };

  const pickStoragePath = async () => {
    setStoragePathPicking(true);
    try {
      if (isServerRuntime) {
        const next = await services.pickClientDownloadDirectory();
        setClientDownloadDirectory(next);
        setStoragePathDraft(next.label);
        addLog('success', `已授权浏览器自动下载目录：${next.label}`);
        return;
      }

      const selectedPath = await services.pickStorageDirectory();
      if (!selectedPath) return;
      setStoragePathDraft(selectedPath);
      addLog('success', '已选择自定义存储路径');
    } catch (error) {
      addLog('error', error instanceof Error ? error.message : String(error));
    } finally {
      setStoragePathPicking(false);
    }
  };

  const restartBackend = async () => {
    if (projectBusy) {
      const message = '当前项目仍在运行，请等待任务结束后再重启后端。';
      addLog('warn', message);
      toast(message, 'error');
      return;
    }

    setBackendRestarting(true);
    try {
      const previousStatus = await services.getBackendStatus().catch(() => null);
      addLog('info', '正在重启后端...');
      toast('正在重启后端...', 'info');

      const result = await services.restartBackendRequest();

      if (result.mode === 'desktop') {
        const message = '设置已保存，请重启桌面应用以应用新的后端配置。';
        const next = await services.loadStorageSettings().catch(() => null);
        if (next) {
          setStorageSettings(next);
          setStoragePathDraft(next.customRoot || '');
        }
        addLog('info', message);
        toast(message, 'info');
        return;
      }

      if (result.mode === 'desktop-relaunch') {
        const message = '桌面应用正在重新启动...';
        addLog('info', message);
        toast(message, 'info');
        return;
      }

      await services.waitForBackendReady({
        previousProcessInstanceId: previousStatus?.processInstanceId,
        timeoutMs: result.mode === 'spawn' ? 25000 : 20000,
        intervalMs: 500,
      });

      const next = await services.loadStorageSettings().catch(() => null);
      if (next) {
        setStorageSettings(next);
        setStoragePathDraft(next.customRoot || '');
      }

      addLog('success', '后端重启完成');
      toast('后端重启完成', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog('error', message);
      toast(message, 'error');
    } finally {
      setBackendRestarting(false);
    }
  };

  return {
    storageSettings,
    storagePathDraft,
    setStoragePathDraft,
    storagePathPicking,
    storageSettingsLoading,
    storageSettingsSaving,
    clientDownloadDirectory,
    backendRestarting,
    runtimeCapabilities,
    canSelectDirectory,
    canRestartBackend,
    saveStoragePath,
    resetStoragePath,
    pickStoragePath,
    restartBackend,
  };
}
