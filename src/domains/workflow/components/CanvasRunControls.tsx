import { GlassSurface } from '@/ui/GlassSurface';
import { Play, Stop } from '@phosphor-icons/react';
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
        className="lg-glass lg-button"
        data-variant="filled"
        data-tint=""
        data-icon=""
        onClick={onExecute}
        disabled={isExecuting}
        data-testid="workflow-execute"
        title="执行工作流（Ctrl+Shift+Enter）"
      >
        <Play size={14} weight="fill" aria-hidden="true" />
        执行
      </button>
      <button
        type="button"
        className="lg-glass lg-button canvas-run-controls__stop"
        data-variant="filled"
        data-tint=""
        data-icon=""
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
