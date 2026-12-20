import { Crosshair, SpeakerHigh } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { ControlField } from '@/ui/MenuPrimitives';
import ModelTreeSelector from '../ModelTreeSelector';
import { StylePanelPopoverButton } from '../WorkflowStylePanelShell';

type ModelTreeChannel = {
  configName: string;
  configId: string;
  cats: Array<{ cat: string; label: string; models: Array<{ label: string; value: string; modelId: string }> }>;
};

export function AudioAiConsole({
  promptEditor,
  voice,
  modeSwitchButton,
  modelTree,
  selectedModel,
  modelLabel,
  openPopover,
  onSetOpenPopover,
  onSelectModel,
  onSetData,
}: {
  promptEditor: ReactNode;
  voice: string;
  modeSwitchButton: ReactNode;
  modelTree: ModelTreeChannel[];
  selectedModel: string;
  modelLabel: string;
  openPopover: string | null;
  onSetOpenPopover: (next: string | null) => void;
  onSelectModel: (value: string) => void;
  onSetData: (patch: Record<string, unknown>) => void;
}) {
  return (
    <div className="text-composer node-text-composer image-prompt">
      {promptEditor}
      <div className="nodrag ai-parameter-toolbar" aria-label="语音合成参数" role="group">
        {modeSwitchButton}
        <StylePanelPopoverButton
          icon={<Crosshair size={15} />}
          label="模型"
          valueHint={modelLabel}
          open={openPopover === 'model'}
          onToggle={() => onSetOpenPopover(openPopover === 'model' ? null : 'model')}
        >
          <ModelTreeSelector key="audio" tree={modelTree} selectedModel={selectedModel} onSelect={onSelectModel} />
        </StylePanelPopoverButton>
        <StylePanelPopoverButton
          icon={<SpeakerHigh size={15} />}
          label="音色"
          valueHint={voice || 'alloy'}
          open={openPopover === 'voice'}
          onToggle={() => onSetOpenPopover(openPopover === 'voice' ? null : 'voice')}
        >
          <ControlField label="音色标识">
            <input
              className="nodrag"
              value={voice}
              placeholder="alloy"
              onChange={(event) => onSetData({ voice: event.target.value })}
            />
          </ControlField>
        </StylePanelPopoverButton>
      </div>
    </div>
  );
}
