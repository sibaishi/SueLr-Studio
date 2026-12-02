import { GlassSurface } from '@/ui/GlassSurface';
import { Play, Stop } from '@phosphor-icons/react';
import { Button } from 'glisse';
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
      <Button
        variant="filled"
        tint="var(--color-accent)"
        icon={<Play size={14} weight="fill" aria-hidden="true" />}
        onClick={onExecute}
        disabled={isExecuting}
        data-testid="workflow-execute"
        title="执行工作流（Ctrl+Shift+Enter）"
      >
        执行
      </Button>
      <Button
        variant="filled"
        tint="var(--color-danger)"
        icon={<Stop size={13} weight="fill" aria-hidden="true" />}
        onClick={onCancelExecution}
        disabled={!isExecuting}
        data-testid="workflow-cancel-execution"
      >
        停止
      </Button>
    </GlassSurface>
  );
}
