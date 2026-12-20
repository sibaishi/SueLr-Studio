import { ChatCircleText, Check, FilmSlate, Sparkle, SpeakerHigh } from '@phosphor-icons/react';
import { AI_PRIMARY_MODE_OPTIONS, type AiPrimaryMode } from '@/domains/workflow/lib/nodeModality';
import { MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import { StylePanelPopoverButton } from '../WorkflowStylePanelShell';

function ModeIcon({ mode, size = 15 }: { mode: AiPrimaryMode; size?: number }) {
  switch (mode) {
    case 'chat':
      return <ChatCircleText size={size} aria-hidden="true" />;
    case 'image':
      return <Sparkle size={size} weight="fill" aria-hidden="true" />;
    case 'video':
      return <FilmSlate size={size} aria-hidden="true" />;
    case 'audio':
      return <SpeakerHigh size={size} aria-hidden="true" />;
  }
}

/**
 * Blank untyped AI node console: standalone 4-modality selector menu.
 */
export function AiBlankModeMenu({
  modelCounts,
  onSelectMode,
}: {
  modelCounts: Record<AiPrimaryMode, number>;
  onSelectMode: (mode: AiPrimaryMode) => void;
}) {
  return (
    <div className="ai-blank-mode-menu nodrag" role="region" aria-label="选择 AI 节点类型">
      <div className="ai-blank-mode-menu__header">
        <span className="ai-blank-mode-menu__title">选择 AI 能力类型</span>
        <span className="ai-blank-mode-menu__subtitle">选定后自动匹配该类型可用模型与专属控制台，后续可随时切换</span>
      </div>
      <div className="ai-blank-mode-menu__grid" role="group" aria-label="AI 节点模式列表">
        {AI_PRIMARY_MODE_OPTIONS.map((option) => {
          const count = modelCounts[option.mode] ?? 0;
          return (
            <button
              key={option.mode}
              type="button"
              className="ai-blank-mode-card"
              data-mode={option.mode}
              style={{ '--mode-accent': option.color } as React.CSSProperties}
              onClick={() => onSelectMode(option.mode)}
            >
              <span className="ai-blank-mode-card__icon">
                <ModeIcon mode={option.mode} size={18} />
              </span>
              <span className="ai-blank-mode-card__copy">
                <span className="ai-blank-mode-card__top">
                  <strong>{option.label}</strong>
                  <span className="ai-blank-mode-card__count" data-empty={count === 0 || undefined}>
                    {count > 0 ? `${count} 模型` : '未启用'}
                  </span>
                </span>
                <span className="ai-blank-mode-card__desc">{option.description}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Compact mode switcher button embedded in typed AI console toolbars.
 */
export function AiModeSwitchButton({
  activeMode,
  modelCounts,
  open,
  onToggle,
  onSelectMode,
}: {
  activeMode: AiPrimaryMode;
  modelCounts: Record<AiPrimaryMode, number>;
  open: boolean;
  onToggle: () => void;
  onSelectMode: (mode: AiPrimaryMode) => void;
}) {
  const current = AI_PRIMARY_MODE_OPTIONS.find((item) => item.mode === activeMode) ?? AI_PRIMARY_MODE_OPTIONS[0];
  return (
    <StylePanelPopoverButton
      icon={
        <span style={{ color: current.color, display: 'inline-flex' }}>
          <ModeIcon mode={activeMode} size={15} />
        </span>
      }
      label={current.shortLabel}
      title={`当前模式：${current.label}（点击切换 AI 节点类型）`}
      open={open}
      onToggle={onToggle}
    >
      <div className="style-panel-popover-compact">
        <MenuGroup label="切换 AI 节点类型">
          <div className="style-panel-optimizer-list">
            {AI_PRIMARY_MODE_OPTIONS.map((option) => {
              const isSelected = option.mode === activeMode;
              const count = modelCounts[option.mode] ?? 0;
              return (
                <MenuItem key={option.mode} aria-pressed={isSelected} onClick={() => onSelectMode(option.mode)}>
                  <span className="ai-mode-switch-item">
                    <span className="ai-mode-switch-item__icon" style={{ color: option.color }}>
                      <ModeIcon mode={option.mode} size={14} />
                    </span>
                    <span className="ai-mode-switch-item__text">
                      <strong>{option.label}</strong>
                      <small>{count > 0 ? `${count} 个模型可用` : '暂无已启用模型'}</small>
                    </span>
                    {isSelected && <Check size={14} weight="bold" aria-hidden="true" />}
                  </span>
                </MenuItem>
              );
            })}
          </div>
        </MenuGroup>
      </div>
    </StylePanelPopoverButton>
  );
}
