import { Play, Stop } from '@phosphor-icons/react';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { GlassSurface } from '@/ui/GlassSurface';
import './CanvasRunControls.css';

interface CanvasRunControlsProps {
  isExecuting: boolean;
  onExecute: () => void;
  onCancelExecution: () => void;
  className?: string;
}

export default function CanvasRunControls({
  isExecuting,
  onExecute,
  onCancelExecution,
  className,
}: CanvasRunControlsProps) {
  return (
    <GlassSurface role="group" aria-label="工作流执行" className={`canvas-run-controls ${className ?? ''}`}>
      <button
        type="button"
        className="canvas-run-controls__btn canvas-run-controls__run"
        onClick={onExecute}
        disabled={isExecuting}
        data-testid="workflow-execute"
        title={`运行工作流（${formatPrimaryShortcut('Enter', true)}）`}
      >
        <Play size={14} weight="fill" aria-hidden="true" />
        运行
      </button>
      <button
        type="button"
        className="canvas-run-controls__btn canvas-run-controls__stop"
        onClick={onCancelExecution}
        disabled={!isExecuting}
        data-testid="workflow-cancel-execution"
      >
        <Stop size={13} weight="fill" aria-hidden="true" />
        停止
      </button>
    </GlassSurface>
  );
}
