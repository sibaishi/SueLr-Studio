import { useEffect, useRef, useState } from 'react';
import { StudioStartup } from '@/ui/StudioStartup';

export function SplashScreen({
  done,
  statusLabel,
  onHidden,
}: {
  done: boolean;
  statusLabel?: string;
  onHidden: () => void;
}) {
  const [fading, setFading] = useState(false);
  const [artworkReady, setArtworkReady] = useState(false);
  const callback = useRef(onHidden);
  callback.current = onHidden;

  useEffect(() => {
    if (!done) return;
    let fadeTimer: number | undefined;
    const startFade = () => {
      setFading(true);
      fadeTimer = window.setTimeout(() => callback.current(), 200);
    };
    if (artworkReady) {
      startFade();
      return () => {
        if (fadeTimer !== undefined) window.clearTimeout(fadeTimer);
      };
    }
    const maxArtworkWaitTimer = window.setTimeout(startFade, 120);
    return () => {
      window.clearTimeout(maxArtworkWaitTimer);
      if (fadeTimer !== undefined) window.clearTimeout(fadeTimer);
    };
  }, [done, artworkReady]);
  return (
    <div
      className="splash-overlay"
      data-fading={fading ? 'true' : undefined}
      style={{ pointerEvents: fading ? 'none' : 'auto' }}
    >
      <StudioStartup done={done} statusLabel={statusLabel} onArtworkReady={() => setArtworkReady(true)} />
    </div>
  );
}
