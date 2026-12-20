import { CaretDown, Crosshair, Globe, SlidersHorizontal } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import { TextComposer } from '@/ui/TextComposer';
import ModelTreeSelector from '../ModelTreeSelector';
import { StylePanelPopoverButton } from '../WorkflowStylePanelShell';
import { TEXT_PRESET_OPTIONS } from './constants';

type ModelTreeChannel = {
  configName: string;
  configId: string;
  cats: Array<{ cat: string; label: string; models: Array<{ label: string; value: string; modelId: string }> }>;
};

export function TextAiConsole({
  systemPrompt,
  modeSwitchButton,
  modelTree,
  selectedModel,
  modelLabel,
  webSearchEnabled,
  webSearchLabel,
  webSearchTitle,
  textPreset,
  textPresetLabel,
  textPresetExpanded,
  hasChatToolExtras,
  chatToolsHint,
  storyBibleCount,
  openPopover,
  onSetOpenPopover,
  onToggleTextPresetExpanded,
  onExpandStoryBible,
  onSelectModel,
  onSetData,
  orchestrationBlock,
  promptToolsButton,
}: {
  systemPrompt: string;
  modeSwitchButton: ReactNode;
  modelTree: ModelTreeChannel[];
  selectedModel: string;
  modelLabel: string;
  webSearchEnabled: boolean;
  webSearchLabel: string;
  webSearchTitle: string;
  textPreset: string;
  textPresetLabel: string;
  textPresetExpanded: boolean;
  hasChatToolExtras: boolean;
  chatToolsHint?: string;
  storyBibleCount: number;
  openPopover: string | null;
  onSetOpenPopover: (next: string | null) => void;
  onToggleTextPresetExpanded: () => void;
  onExpandStoryBible: () => void;
  onSelectModel: (value: string) => void;
  onSetData: (patch: Record<string, unknown>) => void;
  orchestrationBlock: ReactNode;
  promptToolsButton: ReactNode;
}) {
  return (
    <TextComposer
      className="node-text-composer"
      label="系统提示词"
      textareaProps={{
        value: systemPrompt,
        onChange: (e) => onSetData({ systemPrompt: e.target.value }),
        className: 'nodrag nowheel',
        placeholder: '输入指令或系统提示词（支持 {{1}} / {{节点名}} 引用上游文本）...',
        onPointerDown: (e) => e.stopPropagation(),
      }}
    >
      <div className="nodrag ai-parameter-toolbar" aria-label="文本参数" role="group">
        {modeSwitchButton}
        <StylePanelPopoverButton
          icon={<Crosshair size={15} />}
          label="模型"
          valueHint={modelLabel}
          open={openPopover === 'model'}
          onToggle={() => onSetOpenPopover(openPopover === 'model' ? null : 'model')}
        >
          <ModelTreeSelector key="chat" tree={modelTree} selectedModel={selectedModel} onSelect={onSelectModel} />
        </StylePanelPopoverButton>
        <StylePanelPopoverButton
          icon={<SlidersHorizontal size={15} />}
          label="工具"
          valueHint={chatToolsHint}
          indicator={hasChatToolExtras}
          open={openPopover === 'chatTools'}
          onToggle={() => {
            const opening = openPopover !== 'chatTools';
            if (opening) {
              if (textPreset !== 'chat' && !textPresetExpanded) onToggleTextPresetExpanded();
              if (storyBibleCount > 0) onExpandStoryBible();
            }
            onSetOpenPopover(opening ? 'chatTools' : null);
          }}
        >
          <div className="style-panel-popover-tools">
            <MenuGroup label="检索与场景">
              <div className="style-panel-orchestration-group">
                <button
                  type="button"
                  className="style-panel-inline-toggle"
                  aria-pressed={webSearchEnabled}
                  title={webSearchTitle}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSetData({ enableWebSearch: !webSearchEnabled });
                  }}
                >
                  <span className="story-bible-section__title">
                    <Globe size={13} aria-hidden="true" />
                    <span>{webSearchLabel}</span>
                  </span>
                  <span className="story-bible-section__meta">
                    <span className={webSearchEnabled ? 'story-bible-count-badge' : 'style-panel-state-off'}>
                      {webSearchEnabled ? '已开启' : '关闭'}
                    </span>
                  </span>
                </button>

                <div className="story-bible-section">
                  <button
                    type="button"
                    className="story-bible-section__trigger"
                    aria-expanded={textPresetExpanded}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleTextPresetExpanded();
                    }}
                  >
                    <span className="story-bible-section__title">
                      <span>文本场景预设</span>
                    </span>
                    <span className="story-bible-section__meta">
                      {textPreset !== 'chat' && <span className="story-bible-count-badge">{textPresetLabel}</span>}
                      <CaretDown
                        size={12}
                        aria-hidden="true"
                        className={
                          textPresetExpanded ? 'story-bible-section__caret is-open' : 'story-bible-section__caret'
                        }
                      />
                    </span>
                  </button>
                  {textPresetExpanded && (
                    <div className="style-panel-optimizer-list style-panel-collapsible-list">
                      {TEXT_PRESET_OPTIONS.map((option) => (
                        <MenuItem
                          key={option.value}
                          aria-pressed={textPreset === option.value}
                          onClick={() => {
                            onSetData({ textPreset: option.value });
                            onSetOpenPopover(null);
                          }}
                        >
                          <span>{option.label}</span>
                        </MenuItem>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </MenuGroup>
            {orchestrationBlock}
          </div>
        </StylePanelPopoverButton>
        <span className="ai-parameter-toolbar__spacer" aria-hidden="true" />
        {promptToolsButton}
      </div>
    </TextComposer>
  );
}
