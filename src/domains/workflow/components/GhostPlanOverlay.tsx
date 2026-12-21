import { Check, Play, Sparkle, X } from '@phosphor-icons/react';
import type { CanvasPlan } from '@/domains/workflow/lib/agentCanvasPlan';
import { Button } from '@/ui/FormPrimitives';
import { GlassSurface } from '@/ui/GlassSurface';
import './ArcInlineBar.css';

export interface PendingGhostPlan {
  messageId: string;
  summary?: string;
  plan: CanvasPlan;
}

export function GhostPlanOverlay({
  pending,
  onApply,
  onDismiss,
}: {
  pending: PendingGhostPlan;
  onApply: (run: boolean) => void;
  onDismiss: () => void;
}) {
  let addNodes = 0;
  let updateNodes = 0;
  let removeNodes = 0;
  let edgeOps = 0;
  let willRun = false;
  let clearsCanvas = false;

  for (const op of pending.plan.operations) {
    if (op.kind === 'add') addNodes += 1;
    else if (op.kind === 'update' || op.kind === 'configure' || op.kind === 'disable') updateNodes += 1;
    else if (op.kind === 'remove') removeNodes += 1;
    else if (op.kind === 'clear') clearsCanvas = true;
    else if (op.kind === 'connect' || op.kind === 'disconnect') edgeOps += 1;
    else if (op.kind === 'run') willRun = true;
  }

  return (
    <GlassSurface className="ghost-plan-overlay" role="status" aria-live="polite" data-testid="ghost-plan-overlay">
      <div className="ghost-plan-overlay__info">
        <div className="ghost-plan-overlay__title">
          <Sparkle size={14} weight="fill" />
          <span>弧光画布变更预览{pending.summary ? ` · ${pending.summary}` : ''}</span>
        </div>
        <div className="ghost-plan-overlay__counts">
          {addNodes > 0 && <span>+ 新增 {addNodes} 节点</span>}
          {updateNodes > 0 && <span>~ 修改 {updateNodes} 节点</span>}
          {clearsCanvas ? <span>清空全部节点和连线</span> : removeNodes > 0 && <span>删除 {removeNodes} 个节点</span>}
          {edgeOps > 0 && <span>↔ 调整 {edgeOps} 条连线</span>}
          {willRun && <span>▶ 应用后运行</span>}
        </div>
      </div>
      <div className="ghost-plan-overlay__actions">
        <Button small variant="primary" onClick={() => onApply(willRun)}>
          {willRun ? <Play size={12} weight="fill" /> : <Check size={12} weight="bold" />}
          {willRun ? '应用并运行' : '应用'}
        </Button>
        <Button small variant="secondary" onClick={onDismiss} aria-label="关闭变更预览">
          <X size={12} />
        </Button>
      </div>
    </GlassSurface>
  );
}
