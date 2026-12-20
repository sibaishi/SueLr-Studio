import { Clock, Crosshair, GridNine, Ruler, SlidersHorizontal } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { ChoiceGroup } from '@/ui/MenuPrimitives';
import ModelTreeSelector from '../ModelTreeSelector';
import { StylePanelPopoverButton } from '../WorkflowStylePanelShell';
import { ParameterChoices } from './constants';

type ModelTreeChannel = {
  configName: string;
  configId: string;
  cats: Array<{ cat: string; label: string; models: Array<{ label: string; value: string; modelId: string }> }>;
};

export function VideoAiConsole({
  videoPromptEditor,
  modeSwitchButton,
  modelTree,
  selectedModel,
  modelLabel,
  videoDurationOptions,
  videoDuration,
  durationHint,
  videoRatioOptions,
  videoRatio,
  videoResolutionOptions,
  videoResolution,
  videoResolutionHint,
  hasResolutions,
  videoFirstLastFrame,
  videoWatermark,
  videoGenerateAudio,
  supportsFirstLastFrame,
  supportsWatermark,
  supportsGenerateAudio,
  videoParamWarnings,
  hasOrchestrationExtras,
  orchestrationMoreHint,
  storyBibleCount,
  openPopover,
  onSetOpenPopover,
  onExpandStoryBible,
  onSelectModel,
  onSetData,
  orchestrationBlock,
  promptToolsButton,
}: {
  videoPromptEditor: ReactNode;
  modeSwitchButton: ReactNode;
  modelTree: ModelTreeChannel[];
  selectedModel: string;
  modelLabel: string;
  videoDurationOptions: Array<{ label: string; value: string }>;
  videoDuration: string;
  durationHint: string;
  videoRatioOptions: Array<{ label: string; value: string }>;
  videoRatio: string;
  videoResolutionOptions: Array<{ label: string; value: string }>;
  videoResolution: string;
  videoResolutionHint: string;
  hasResolutions: boolean;
  videoFirstLastFrame: boolean;
  videoWatermark: string;
  videoGenerateAudio: string;
  supportsFirstLastFrame: boolean;
  supportsWatermark: boolean;
  supportsGenerateAudio: boolean;
  videoParamWarnings: string[];
  hasOrchestrationExtras: boolean;
  orchestrationMoreHint?: string;
  storyBibleCount: number;
  openPopover: string | null;
  onSetOpenPopover: (next: string | null) => void;
  onExpandStoryBible: () => void;
  onSelectModel: (value: string) => void;
  onSetData: (patch: Record<string, unknown>) => void;
  orchestrationBlock: ReactNode;
  promptToolsButton: ReactNode;
}) {
  return (
    <div className="text-composer node-text-composer image-prompt">
      {videoPromptEditor}
      <div className="nodrag ai-parameter-toolbar" aria-label="视频生成参数" role="group">
        {modeSwitchButton}
        <StylePanelPopoverButton
          icon={<Crosshair size={15} />}
          label="模型"
          valueHint={modelLabel}
          open={openPopover === 'model'}
          onToggle={() => onSetOpenPopover(openPopover === 'model' ? null : 'model')}
        >
          <ModelTreeSelector key="video" tree={modelTree} selectedModel={selectedModel} onSelect={onSelectModel} />
        </StylePanelPopoverButton>
        <StylePanelPopoverButton
          icon={<Clock size={15} />}
          label="时长"
          valueHint={durationHint}
          open={openPopover === 'duration'}
          onToggle={() => onSetOpenPopover(openPopover === 'duration' ? null : 'duration')}
        >
          <ParameterChoices
            label="视频时长"
            options={videoDurationOptions}
            value={videoDuration}
            onChange={(duration) => onSetData({ duration: Number(duration) })}
          />
        </StylePanelPopoverButton>
        <StylePanelPopoverButton
          icon={<GridNine size={15} />}
          label="比例"
          valueHint={videoRatio === 'auto' ? '自动' : videoRatio}
          indicator={videoParamWarnings.length > 0}
          title={videoParamWarnings.length > 0 ? videoParamWarnings.join('；') : '画面比例'}
          open={openPopover === 'ratio'}
          onToggle={() => onSetOpenPopover(openPopover === 'ratio' ? null : 'ratio')}
        >
          <ParameterChoices
            label="画面比例"
            options={videoRatioOptions}
            value={videoRatio}
            onChange={(ratio) => onSetData({ ratio })}
            showRatio
          />
          {videoParamWarnings.length > 0 && (
            <div className="style-panel-task-section" role="status">
              {videoParamWarnings.map((warning) => (
                <p
                  key={warning}
                  className="workflow-video-param-hint"
                  style={{ margin: 0, color: 'var(--color-warning)' }}
                >
                  {warning}
                </p>
              ))}
            </div>
          )}
        </StylePanelPopoverButton>
        {hasResolutions && (
          <StylePanelPopoverButton
            icon={<Ruler size={15} />}
            label="分辨率"
            valueHint={videoResolutionHint}
            open={openPopover === 'resolution'}
            onToggle={() => onSetOpenPopover(openPopover === 'resolution' ? null : 'resolution')}
          >
            <ParameterChoices
              label="视频分辨率"
              options={videoResolutionOptions}
              value={videoResolution}
              onChange={(resolution) => onSetData({ videoResolution: resolution })}
            />
          </StylePanelPopoverButton>
        )}
        <StylePanelPopoverButton
          icon={<SlidersHorizontal size={15} />}
          label="更多"
          valueHint={orchestrationMoreHint}
          indicator={hasOrchestrationExtras}
          open={openPopover === 'advanced'}
          onToggle={() => {
            const opening = openPopover !== 'advanced';
            if (opening && storyBibleCount > 0) onExpandStoryBible();
            onSetOpenPopover(opening ? 'advanced' : null);
          }}
        >
          {supportsFirstLastFrame && (
            <ChoiceGroup
              label="首尾帧"
              options={[
                { label: '关闭', value: 'off' },
                { label: '开启', value: 'on' },
              ]}
              value={videoFirstLastFrame ? 'on' : 'off'}
              onChange={(value) => onSetData({ firstLastFrame: value === 'on' })}
            />
          )}
          {supportsWatermark && (
            <ChoiceGroup
              label="水印"
              options={[
                { label: '默认', value: 'default' },
                { label: '开启', value: 'on' },
                { label: '关闭', value: 'off' },
              ]}
              value={videoWatermark}
              onChange={(value) => onSetData({ watermark: value === 'default' ? undefined : value === 'on' })}
            />
          )}
          {supportsGenerateAudio && (
            <ChoiceGroup
              label="生成音频"
              options={[
                { label: '默认', value: 'default' },
                { label: '开启', value: 'on' },
                { label: '关闭', value: 'off' },
              ]}
              value={videoGenerateAudio}
              onChange={(value) => onSetData({ generateAudio: value === 'default' ? undefined : value === 'on' })}
            />
          )}
          <div className="style-panel-popover-tools">{orchestrationBlock}</div>
        </StylePanelPopoverButton>
        <span className="ai-parameter-toolbar__spacer" aria-hidden="true" />
        {promptToolsButton}
      </div>
    </div>
  );
}
