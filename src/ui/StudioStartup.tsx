import studioIcon from '../../build/icon.svg?inline';
import { version } from '../../package.json';
import artwork from './assets/studio-startup.webp';

export type StudioStartupProps = {
  done?: boolean;
  statusLabel?: string;
  onArtworkReady?: () => void;
};

/** The real boot overlay and its gallery preview share this dynamic startup surface. */
export function StudioStartup({ done = false, statusLabel, onArtworkReady }: StudioStartupProps) {
  const activeStatus = statusLabel ?? (done ? '工作室已就绪' : '正在唤醒本地工作区…');

  return (
    <section className="studio-startup" data-ready={done ? 'true' : 'false'} aria-label="SueLr Studio 启动页">
      <div className="studio-startup__media" aria-hidden="true">
        <img
          className="studio-startup__artwork"
          src={artwork}
          alt=""
          fetchPriority="high"
          decoding="async"
          onLoad={onArtworkReady}
          onError={onArtworkReady}
        />
        <div className="studio-startup__scrim" />
        <div className="studio-startup__sheen" />
        <div className="studio-startup__mote studio-startup__mote--a" />
        <div className="studio-startup__mote studio-startup__mote--b" />
      </div>

      <div className="studio-startup__content">
        <div className="studio-startup__eyebrow">
          <span className="studio-startup__dot" aria-hidden="true" />
          <span>本地优先多模态创作引擎</span>
        </div>

        <div className="studio-startup__brand">
          <img className="studio-startup__icon" src={studioIcon} alt="" width={68} height={68} />
          <div className="studio-startup__heading">
            <h1 className="studio-startup__title">SueLr Studio</h1>
            <p className="studio-startup__subtitle">多模态创作工作室</p>
          </div>
          <p className="studio-startup__pillars">
            <span>节点工作流</span>
            <i aria-hidden="true" />
            <span>图像工作室</span>
            <i aria-hidden="true" />
            <span>弧光协作</span>
          </p>
        </div>

        <footer className="studio-startup__footer">
          <div className="studio-startup__meta">
            <span className="studio-startup__status" role="status" aria-live="polite">
              {activeStatus}
            </span>
            <span className="studio-startup__version">v{version}</span>
          </div>
          <div className="studio-startup__rail" aria-hidden="true">
            <span className="studio-startup__rail-fill" />
          </div>
        </footer>
      </div>
    </section>
  );
}
