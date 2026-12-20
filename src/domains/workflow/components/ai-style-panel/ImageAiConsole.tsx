import { Crosshair, Gauge, GridNine, Image, Ruler, SlidersHorizontal } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import type { RelightConfig } from '@/domains/workflow/lib/nodeExtensionActions';
import { ChoiceGroup, ControlField, MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import { TextComposer } from '@/ui/TextComposer';
import ModelTreeSelector from '../ModelTreeSelector';
import { StylePanelPopoverButton } from '../WorkflowStylePanelShell';
import {
  FORMAT_OPTIONS,
  IMAGE_BATCH_OPTIONS,
  MIDJOURNEY_MODE_OPTIONS,
  MIDJOURNEY_RATIO_OPTIONS,
  MIDJOURNEY_VERSION_OPTIONS,
  ParameterChoices,
  RATIO_OPTIONS,
  roundToNearest16,
} from './constants';
import { ImageTaskPopover } from './ImageTaskPopover';

type ModelTreeChannel = {
  configName: string;
  configId: string;
  cats: Array<{ cat: string; label: string; models: Array<{ label: string; value: string; modelId: string }> }>;
};

export function ImageAiConsole({
  nodeId,
  nodeLabel,
  isMidjourney,
  nodeData,
  promptValue,
  onPromptValueChange,
  imagePromptEditor,
  modeSwitchButton,
  modelTree,
  selectedModel,
  modelLabel,
  seedream,
  imageResolutionOptions,
  imageResolution,
  imageFormat,
  imageBatchCount,
  ratioHint,
  sizeHint,
  formatHint,
  imageTaskMode,
  imageTaskModeHint,
  imageTaskModeTitle,
  isAdvancedImageTaskActive,
  advancedImageTasksExpanded,
  onToggleAdvancedImageTasks,
  hasMask,
  transparentBackground,
  showTransparentBgToggle,
  upscaleScale,
  upscaleMode,
  decomposeLayerCount,
  relightConfig,
  multiViewPreset,
  sceneSwapMode,
  faceEditMode,
  expressionPreset,
  hasExpressionPreset,
  mjMode,
  mjModeHint,
  mjAr,
  hasOrchestrationExtras,
  orchestrationMoreHint,
  storyBibleCount,
  openPopover,
  onSetOpenPopover,
  onExpandAdvancedImageTasks,
  onExpandStoryBible,
  onSelectModel,
  onSelectTaskMode,
  onToggleTransparentBg,
  onSetData,
  orchestrationBlock,
  promptToolsButton,
}: {
  nodeId: string;
  nodeLabel: string;
  isMidjourney: boolean;
  nodeData: Record<string, unknown>;
  promptValue: string;
  onPromptValueChange: (value: string) => void;
  imagePromptEditor: ReactNode;
  modeSwitchButton: ReactNode;
  modelTree: ModelTreeChannel[];
  selectedModel: string;
  modelLabel: string;
  seedream: boolean;
  imageResolutionOptions: Array<{ label: string; value: string }>;
  imageResolution: string;
  imageFormat: string;
  imageBatchCount: number;
  ratioHint?: string;
  sizeHint: string;
  formatHint: string;
  imageTaskMode: string;
  imageTaskModeHint: string;
  imageTaskModeTitle: string;
  isAdvancedImageTaskActive: boolean;
  advancedImageTasksExpanded: boolean;
  onToggleAdvancedImageTasks: () => void;
  hasMask: boolean;
  transparentBackground: boolean;
  showTransparentBgToggle: boolean;
  upscaleScale: '2x' | '4x';
  upscaleMode: 'faithful' | 'creative';
  decomposeLayerCount: number;
  relightConfig: RelightConfig;
  multiViewPreset: string;
  sceneSwapMode: string;
  faceEditMode: 'expression' | 'face-swap';
  expressionPreset: string;
  hasExpressionPreset: boolean;
  mjMode: string;
  mjModeHint: string;
  mjAr: string;
  hasOrchestrationExtras: boolean;
  orchestrationMoreHint?: string;
  storyBibleCount: number;
  openPopover: string | null;
  onSetOpenPopover: (next: string | null) => void;
  onExpandAdvancedImageTasks: () => void;
  onExpandStoryBible: () => void;
  onSelectModel: (value: string) => void;
  onSelectTaskMode: (nextMode: string) => void;
  onToggleTransparentBg: () => void;
  onSetData: (patch: Record<string, unknown>) => void;
  orchestrationBlock: ReactNode;
  promptToolsButton: ReactNode;
}) {
  // Midjourney models live natively inside the Image modality
  if (isMidjourney) {
    return (
      <TextComposer
        className="node-text-composer"
        label="生成提示词"
        textareaProps={{
          value: promptValue,
          onChange: (e) => {
            onPromptValueChange(e.target.value);
            onSetData({ prompt: e.target.value, promptImageRefs: undefined });
          },
          className: 'nodrag nowheel',
          placeholder: '输入 Midjourney 提示词...',
          onPointerDown: (e) => e.stopPropagation(),
        }}
      >
        <div className="nodrag ai-parameter-toolbar" aria-label="Midjourney 参数" role="group">
          {modeSwitchButton}
          <StylePanelPopoverButton
            icon={<Crosshair size={15} />}
            label="模型"
            valueHint={modelLabel}
            open={openPopover === 'model'}
            onToggle={() => onSetOpenPopover(openPopover === 'model' ? null : 'model')}
          >
            <ModelTreeSelector key="image" tree={modelTree} selectedModel={selectedModel} onSelect={onSelectModel} />
          </StylePanelPopoverButton>
          <StylePanelPopoverButton
            icon={<Gauge size={15} />}
            label="模式"
            valueHint={mjModeHint}
            open={openPopover === 'mjMode'}
            onToggle={() => onSetOpenPopover(openPopover === 'mjMode' ? null : 'mjMode')}
          >
            <ParameterChoices
              label="生成模式"
              options={MIDJOURNEY_MODE_OPTIONS}
              value={mjMode}
              onChange={(nextMjMode) => onSetData({ mjMode: nextMjMode })}
            />
          </StylePanelPopoverButton>
          <StylePanelPopoverButton
            icon={<Ruler size={15} />}
            label="比例"
            valueHint={mjAr}
            open={openPopover === 'mjAr'}
            onToggle={() => onSetOpenPopover(openPopover === 'mjAr' ? null : 'mjAr')}
          >
            <ParameterChoices
              label="画面比例"
              options={MIDJOURNEY_RATIO_OPTIONS}
              value={mjAr}
              onChange={(nextMjAr) => onSetData({ mjAr: nextMjAr })}
              showRatio
            />
          </StylePanelPopoverButton>
          <StylePanelPopoverButton
            icon={<SlidersHorizontal size={15} />}
            label="参数"
            open={openPopover === 'mjParams'}
            onToggle={() => onSetOpenPopover(openPopover === 'mjParams' ? null : 'mjParams')}
          >
            <ParameterChoices
              label="版本 (--v)"
              options={MIDJOURNEY_VERSION_OPTIONS}
              value={String(nodeData.mjVersion || '')}
              onChange={(mjVersion) => onSetData({ mjVersion: mjVersion || undefined })}
            />
            <MenuGroup label="生成参数">
              <div className="ai-parameter-dimensions">
                <ControlField label="种子 (--seed)">
                  <input
                    type="number"
                    value={String(nodeData.mjSeed ?? '')}
                    placeholder="随机"
                    onChange={(e) => onSetData({ mjSeed: e.target.value ? Number(e.target.value) : undefined })}
                  />
                </ControlField>
                <ControlField label="风格化 (--s)">
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={String(nodeData.mjStylize ?? '')}
                    placeholder="100"
                    onChange={(e) =>
                      onSetData({
                        mjStylize: e.target.value ? Math.max(0, Math.min(1000, Number(e.target.value))) : undefined,
                      })
                    }
                  />
                </ControlField>
              </div>
              <div className="ai-parameter-dimensions">
                <ControlField label="混乱度 (--c)">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={String(nodeData.mjChaos ?? '')}
                    placeholder="0"
                    onChange={(e) =>
                      onSetData({
                        mjChaos: e.target.value ? Math.max(0, Math.min(100, Number(e.target.value))) : undefined,
                      })
                    }
                  />
                </ControlField>
                <ControlField label="排除 (--no)">
                  <input
                    type="text"
                    value={String(nodeData.mjNo || '')}
                    placeholder="text, watermark"
                    onChange={(e) => onSetData({ mjNo: e.target.value })}
                  />
                </ControlField>
              </div>
            </MenuGroup>
          </StylePanelPopoverButton>
          <span className="ai-parameter-toolbar__spacer" aria-hidden="true" />
          {promptToolsButton}
        </div>
      </TextComposer>
    );
  }

  return (
    <div className="text-composer node-text-composer image-prompt">
      {imagePromptEditor}
      <div className="nodrag ai-parameter-toolbar" aria-label="图像生成参数" role="group">
        {modeSwitchButton}
        <StylePanelPopoverButton
          icon={<Crosshair size={15} />}
          label="模型"
          valueHint={modelLabel}
          open={openPopover === 'model'}
          onToggle={() => onSetOpenPopover(openPopover === 'model' ? null : 'model')}
        >
          <ModelTreeSelector key="image" tree={modelTree} selectedModel={selectedModel} onSelect={onSelectModel} />
        </StylePanelPopoverButton>
        <ImageTaskPopover
          nodeId={nodeId}
          nodeLabel={nodeLabel}
          imageTaskMode={imageTaskMode}
          imageTaskModeHint={imageTaskModeHint}
          imageTaskModeTitle={imageTaskModeTitle}
          isAdvancedImageTaskActive={isAdvancedImageTaskActive}
          advancedImageTasksExpanded={advancedImageTasksExpanded}
          onToggleAdvancedImageTasks={onToggleAdvancedImageTasks}
          hasMask={hasMask}
          transparentBackground={transparentBackground}
          showTransparentBgToggle={showTransparentBgToggle}
          upscaleScale={upscaleScale}
          upscaleMode={upscaleMode}
          decomposeLayerCount={decomposeLayerCount}
          relightConfig={relightConfig}
          multiViewPreset={multiViewPreset}
          sceneSwapMode={sceneSwapMode}
          faceEditMode={faceEditMode}
          expressionPreset={expressionPreset}
          hasExpressionPreset={hasExpressionPreset}
          open={openPopover === 'imageTaskMode'}
          onToggle={() => {
            const opening = openPopover !== 'imageTaskMode';
            if (opening && isAdvancedImageTaskActive) onExpandAdvancedImageTasks();
            onSetOpenPopover(opening ? 'imageTaskMode' : null);
          }}
          onClose={() => onSetOpenPopover(null)}
          onSelectTaskMode={onSelectTaskMode}
          onToggleTransparentBg={onToggleTransparentBg}
          onSetData={onSetData}
        />
        <StylePanelPopoverButton
          icon={<GridNine size={15} />}
          label="比例"
          valueHint={ratioHint || '自动'}
          open={openPopover === 'ratio'}
          onToggle={() => onSetOpenPopover(openPopover === 'ratio' ? null : 'ratio')}
        >
          <ParameterChoices
            label="画面比例"
            options={RATIO_OPTIONS}
            value={String(nodeData.ratio || 'auto')}
            onChange={(ratio) => onSetData(seedream ? { ratio, width: 0, height: 0 } : { ratio })}
            showRatio
          />
        </StylePanelPopoverButton>
        <StylePanelPopoverButton
          icon={<Image size={15} />}
          label="格式"
          valueHint={formatHint}
          open={openPopover === 'format'}
          onToggle={() => onSetOpenPopover(openPopover === 'format' ? null : 'format')}
        >
          <ParameterChoices
            label="输出档位"
            options={imageResolutionOptions}
            value={imageResolution}
            onChange={(nextRes) => onSetData({ imageResolution: nextRes })}
          />
          {seedream ? (
            <p className="ai-parameter-note">保留上游返回的文件格式。</p>
          ) : (
            <ParameterChoices
              label="文件格式"
              options={FORMAT_OPTIONS}
              value={imageFormat}
              onChange={(output_format) => onSetData({ output_format })}
            />
          )}
        </StylePanelPopoverButton>
        <StylePanelPopoverButton
          icon={<SlidersHorizontal size={15} />}
          label="更多"
          valueHint={
            imageBatchCount > 1 ? `${imageBatchCount} 张` : sizeHint !== '自动' ? sizeHint : orchestrationMoreHint
          }
          indicator={hasOrchestrationExtras}
          open={openPopover === 'imageMore'}
          onToggle={() => {
            const opening = openPopover !== 'imageMore';
            if (opening && storyBibleCount > 0) onExpandStoryBible();
            onSetOpenPopover(opening ? 'imageMore' : null);
          }}
        >
          <ChoiceGroup
            label="生成数量"
            options={IMAGE_BATCH_OPTIONS}
            value={String(imageBatchCount)}
            onChange={(value) => onSetData({ n: Math.max(1, Math.min(8, Number(value) || 1)) })}
            columns={4}
          />
          <MenuGroup label="自定义数量">
            <ControlField label="1–8 张" inline>
              <input
                aria-label="生成数量"
                type="number"
                value={imageBatchCount}
                min={1}
                max={8}
                onChange={(e) => onSetData({ n: Math.max(1, Math.min(8, Number(e.target.value) || 1)) })}
              />
            </ControlField>
          </MenuGroup>
          <MenuGroup label="输出尺寸">
            <div className="ai-parameter-dimensions">
              {(['width', 'height'] as const).map((axis) => (
                <ControlField key={axis} label={axis === 'width' ? '宽度（px）' : '高度（px）'}>
                  <input
                    type="number"
                    value={Number(nodeData[axis] || 0) || ''}
                    min={16}
                    step={seedream ? 1 : 16}
                    placeholder="自动"
                    onChange={(e) => onSetData({ [axis]: Number(e.target.value) || 0 })}
                    onBlur={seedream ? undefined : (e) => onSetData({ [axis]: roundToNearest16(e.target.value) })}
                  />
                </ControlField>
              ))}
            </div>
            <p className="ai-parameter-note">
              {seedream
                ? '宽高仅用于换算比例，填写后优先于画面比例。实际尺寸由输出档位决定。'
                : '留空使用自动尺寸，输入值会取整为 16 的倍数。'}
            </p>
            <MenuItem className="ui-choice-action" onClick={() => onSetData({ width: 0, height: 0 })}>
              恢复自动尺寸
            </MenuItem>
          </MenuGroup>
          {orchestrationBlock}
        </StylePanelPopoverButton>
        <span className="ai-parameter-toolbar__spacer" aria-hidden="true" />
        {promptToolsButton}
      </div>
    </div>
  );
}
