import { useEffect, useRef, useState } from 'react';
import type { OutboundProxyRuntimePatch } from '@/features/settings';
import type { SettingsPanelServices } from '../settingsPanelServices';

export function useOutboundProxy(services: SettingsPanelServices) {
  const [outboundProxySettings, setOutboundProxy] = useState<OutboundProxyRuntimePatch>({
    outboundProxy: { mode: 'system', httpProxy: '', httpsProxy: '', noProxy: '' },
  });
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const studio = await services.loadStudioSettings();
        if (cancelled || !studio) return;
        setOutboundProxy({
          outboundProxy: {
            mode: studio.runtime?.outboundProxy?.mode || 'system',
            httpProxy: studio.runtime?.outboundProxy?.httpProxy || '',
            httpsProxy: studio.runtime?.outboundProxy?.httpsProxy || '',
            noProxy: studio.runtime?.outboundProxy?.noProxy || '',
          },
        });
      } catch {
        // Keep defaults if backend unavailable
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [services]);

  useEffect(
    () => () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
      }
    },
    [],
  );

  const scheduleOutboundProxySave = (payload: OutboundProxyRuntimePatch) => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
    }
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      services.saveOutboundProxy(payload).catch(() => {});
    }, 800);
  };

  const setOutboundProxyMode = (mode: OutboundProxyRuntimePatch['outboundProxy']['mode']) => {
    setOutboundProxy((prev) => {
      const next = {
        ...prev,
        outboundProxy: { ...prev.outboundProxy, mode },
      };
      scheduleOutboundProxySave(next);
      return next;
    });
  };

  const setOutboundProxyHttpProxy = (value: string) => {
    setOutboundProxy((prev) => {
      const next = {
        ...prev,
        outboundProxy: { ...prev.outboundProxy, httpProxy: value },
      };
      scheduleOutboundProxySave(next);
      return next;
    });
  };

  const setOutboundProxyHttpsProxy = (value: string) => {
    setOutboundProxy((prev) => {
      const next = {
        ...prev,
        outboundProxy: { ...prev.outboundProxy, httpsProxy: value },
      };
      scheduleOutboundProxySave(next);
      return next;
    });
  };

  const setOutboundProxyNoProxy = (value: string) => {
    setOutboundProxy((prev) => {
      const next = {
        ...prev,
        outboundProxy: { ...prev.outboundProxy, noProxy: value },
      };
      scheduleOutboundProxySave(next);
      return next;
    });
  };

  return {
    outboundProxySettings,
    setOutboundProxyMode,
    setOutboundProxyHttpProxy,
    setOutboundProxyHttpsProxy,
    setOutboundProxyNoProxy,
  };
}
