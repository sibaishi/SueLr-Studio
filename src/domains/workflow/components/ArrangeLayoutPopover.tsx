import {
  AlignBottom,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignLeft,
  AlignRight,
  AlignTop,
  ArrowsHorizontal,
  ArrowsVertical,
  Check,
  FlowArrow,
  Rows,
  SquaresFour,
} from '@phosphor-icons/react';
import { type ReactNode, useEffect, useState } from 'react';
import type {
  CanvasArrangePreferences,
  CanvasArrangeScope,
  CanvasLayoutMode,
  NodeAlignAction,
} from '@/domains/workflow/lib/canvasLayout';
import { GlassSurface } from '@/ui/GlassSurface';

interface LayoutModeItem {
  id: CanvasLayoutMode;
  label: string;
  description: string;
  icon: ReactNode;
}

const LAYOUT_MODES: LayoutModeItem[] = [
  {
    id: 'flow',
    label: '标准流程',
    description: '左→右分层，上下游居中，孤立节点自动收拢',
    icon: <FlowArrow size={15} />,
  },
  {
    id: 'compact',
    label: '紧凑流程',
    description: '收紧行列间距，适合大画布一屏浏览',
    icon: <Rows size={15} />,
  },
  {
    id: 'grid',
    label: '规整网格',
    description: '按链路与模态排成多列矩阵墙',
    icon: <SquaresFour size={15} />,
  },
];

interface AlignActionItem {
  id: NodeAlignAction;
  label: string;
  icon: ReactNode;
}

export const NODE_ALIGN_ACTIONS: AlignActionItem[] = [
  { id: 'align-left', label: '左对齐', icon: <AlignLeft size={14} /> },
  { id: 'align-center-x', label: '水平居中', icon: <AlignCenterHorizontal size={14} /> },
  { id: 'align-right', label: '右对齐', icon: <AlignRight size={14} /> },
  { id: 'distribute-x', label: '横向等距', icon: <ArrowsHorizontal size={14} /> },
  { id: 'align-top', label: '顶对齐', icon: <AlignTop size={14} /> },
  { id: 'align-center-y', label: '垂直居中', icon: <AlignCenterVertical size={14} /> },
  { id: 'align-bottom', label: '底对齐', icon: <AlignBottom size={14} /> },
  { id: 'distribute-y', label: '纵向等距', icon: <ArrowsVertical size={14} /> },
];

interface ArrangeLayoutPopoverProps {
  open: boolean;
  selectedCount: number;
  hasNodes: boolean;
  preferences: CanvasArrangePreferences;
  onSelectMode: (mode: CanvasLayoutMode, scope: CanvasArrangeScope) => void;
  onAlignNodes: (action: NodeAlignAction) => void;
  onToggleFitView: (enabled: boolean) => void;
  onClose: () => void;
}

export default function ArrangeLayoutPopover({
  open,
  selectedCount,
  hasNodes,
  preferences,
  onSelectMode,
  onAlignNodes,
  onToggleFitView,
  onClose,
}: ArrangeLayoutPopoverProps) {
  const hasMultiSelection = selectedCount >= 2;
  const [scope, setScope] = useState<CanvasArrangeScope>(hasMultiSelection ? 'selected' : 'all');

  useEffect(() => {
    if (open) {
      setScope(selectedCount >= 2 ? 'selected' : 'all');
    }
  }, [open, selectedCount]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  const effectiveScope: CanvasArrangeScope = hasMultiSelection ? scope : 'all';

  return (
    <GlassSurface
      className="workflow-arrange-popover"
      role="dialog"
      aria-label="整理画布布局"
      data-testid="workflow-arrange-popover"
    >
      <div className="workflow-arrange-popover__header">
        <span className="workflow-arrange-popover__title">整理布局</span>
        {hasMultiSelection && (
          <div className="workflow-arrange-scope" role="group" aria-label="整理范围">
            <button
              type="button"
              className={`workflow-arrange-scope__btn ${effectiveScope === 'selected' ? 'is-active' : ''}`}
              onClick={() => setScope('selected')}
            >
              已选 {selectedCount}
            </button>
            <button
              type="button"
              className={`workflow-arrange-scope__btn ${effectiveScope === 'all' ? 'is-active' : ''}`}
              onClick={() => setScope('all')}
            >
              全部
            </button>
          </div>
        )}
      </div>

      <div className="workflow-arrange-mode-list">
        {LAYOUT_MODES.map((item) => {
          const active = preferences.mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={!hasNodes}
              className={`workflow-arrange-mode-btn ${active ? 'is-active' : ''}`}
              data-testid={`workflow-arrange-mode-${item.id}`}
              onClick={() => {
                onSelectMode(item.id, effectiveScope);
                onClose();
              }}
            >
              <span className="workflow-arrange-mode-btn__icon">{item.icon}</span>
              <span className="workflow-arrange-mode-btn__body">
                <span className="workflow-arrange-mode-btn__label">{item.label}</span>
                <span className="workflow-arrange-mode-btn__desc">{item.description}</span>
              </span>
              {active && (
                <span className="workflow-arrange-mode-btn__check" aria-hidden="true">
                  <Check size={13} weight="bold" />
                </span>
              )}
            </button>
          );
        })}
      </div>

      {hasMultiSelection && (
        <div className="workflow-arrange-section">
          <div className="workflow-arrange-section__label">对齐与分布</div>
          <div className="workflow-arrange-align-grid" role="group" aria-label="多选节点对齐与分布">
            {NODE_ALIGN_ACTIONS.map((action) => (
              <button
                key={action.id}
                type="button"
                className="workflow-arrange-align-btn"
                title={action.label}
                aria-label={action.label}
                data-testid={`workflow-align-${action.id}`}
                onClick={() => onAlignNodes(action.id)}
              >
                {action.icon}
              </button>
            ))}
          </div>
        </div>
      )}

      <label className="workflow-arrange-footer-toggle">
        <input
          type="checkbox"
          checked={preferences.fitViewAfterArrange}
          onChange={(event) => onToggleFitView(event.target.checked)}
        />
        <span>整理后居中视图</span>
      </label>
    </GlassSurface>
  );
}
