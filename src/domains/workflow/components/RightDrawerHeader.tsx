import { ArrowsOutSimple, X } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { IconButton } from '@/ui/CanvasPrimitives';

export type WorkspaceDrawerMode = 'results' | 'assets';

export function RightDrawerHeader({
  mode,
  onSwitchMode,
  onOpenFullLibrary,
  onClose,
  extraActions,
}: {
  mode: WorkspaceDrawerMode;
  onSwitchMode: (mode: WorkspaceDrawerMode) => void;
  onOpenFullLibrary?: () => void;
  onClose?: () => void;
  extraActions?: ReactNode;
}) {
  return (
    <div className="workflow-drawer-bar">
      <div className="workflow-drawer-bar__tabs" role="group" aria-label="右侧工作抽屉切换">
        <button
          type="button"
          aria-pressed={mode === 'results'}
          data-testid="workspace-drawer-tab-results"
          onClick={() => onSwitchMode('results')}
        >
          结果
        </button>
        <button
          type="button"
          aria-pressed={mode === 'assets'}
          data-testid="workspace-drawer-tab-assets"
          onClick={() => onSwitchMode('assets')}
        >
          资产
        </button>
      </div>
      <div className="workflow-drawer-bar__actions">
        {extraActions}
        {onOpenFullLibrary && (
          <IconButton
            compact
            label="打开完整资产库"
            icon={<ArrowsOutSimple size={16} />}
            onClick={onOpenFullLibrary}
            testId="workflow-open-assets"
          />
        )}
        {onClose && <IconButton compact label="收起抽屉" icon={<X size={16} />} onClick={onClose} />}
      </div>
    </div>
  );
}
