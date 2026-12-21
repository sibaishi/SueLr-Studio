import { CaretDown, MagicWand, PaintBrush, X } from '@phosphor-icons/react';
import {
  OPEN_CANVAS_STUDIO_EVENT,
  type OpenCanvasStudioDetail,
  type RelightConfig,
} from '@/domains/workflow/lib/nodeExtensionActions';
import { ChoiceGroup, MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import {
  DECOMPOSE_LAYER_OPTIONS,
  EXPRESSION_PRESET_OPTIONS,
  MULTI_VIEW_PRESET_OPTIONS,
  SCENE_SWAP_MODE_OPTIONS,
  UPSCALE_MODE_OPTIONS,
  UPSCALE_SCALE_OPTIONS,
} from '../imageTaskOptions';
import { RelightControlWidget } from '../RelightControlWidget';
import { StylePanelPopoverButton } from '../WorkflowStylePanelShell';
import {
  ADVANCED_IMAGE_TASK_MODE_OPTIONS,
  FACE_EDIT_MODE_OPTIONS,
  PRIMARY_IMAGE_TASK_MODE_OPTIONS,
  STUDIO_ONLY_IMAGE_TASK_MODE_SET,
} from './constants';

export function ImageTaskPopover({
  nodeId,
  nodeLabel,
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
  open,
  onToggle,
  onClose,
  onSelectTaskMode,
  onToggleTransparentBg,
  onSetData,
}: {
  nodeId: string;
  nodeLabel: string;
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
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSelectTaskMode: (nextMode: string) => void;
  onToggleTransparentBg: () => void;
  onSetData: (patch: Record<string, unknown>) => void;
}) {
  return (
    <StylePanelPopoverButton
      icon={<MagicWand size={15} />}
      label="任务"
      valueHint={imageTaskModeHint}
      title={imageTaskModeTitle}
      indicator={hasMask || imageTaskMode !== 'generate' || transparentBackground}
      open={open}
      onToggle={onToggle}
    >
      {STUDIO_ONLY_IMAGE_TASK_MODE_SET.has(imageTaskMode) && (
        <div className="style-panel-studio-task-banner">
          <div className="style-panel-studio-task-banner__info">
            <PaintBrush size={13} weight="bold" aria-hidden="true" />
            <span>在图像工作室操作 · {imageTaskModeTitle}</span>
          </div>
          <div className="style-panel-studio-task-banner__actions">
            <button
              type="button"
              className="style-panel-primary-btn"
              onClick={() => {
                onClose();
                const detail: OpenCanvasStudioDetail = {
                  nodeId,
                  nodeLabel: nodeLabel || imageTaskModeTitle,
                  initialStudioTab: imageTaskMode === 'outpaint' ? 'outpaint' : 'inpaint',
                  initialInpaintTaskMode: imageTaskMode === 'erase' ? 'erase' : 'inpaint',
                };
                window.dispatchEvent(new CustomEvent<OpenCanvasStudioDetail>(OPEN_CANVAS_STUDIO_EVENT, { detail }));
              }}
            >
              编辑蒙版
            </button>
            <button
              type="button"
              className="style-panel-secondary-btn"
              onClick={() => {
                onSetData({ imageTaskMode: 'generate', mask: undefined });
                onClose();
              }}
            >
              切换到图片生成
            </button>
          </div>
        </div>
      )}

      <MenuGroup label="常用图像任务">
        <div className="style-panel-task-grid">
          {PRIMARY_IMAGE_TASK_MODE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              data-span={option.value === 'generate' ? 'full' : undefined}
              aria-pressed={imageTaskMode === option.value}
              onClick={() => onSelectTaskMode(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="ai-parameter-note" style={{ marginTop: 6 }}>
          局部重绘、智能消除与自由扩图请从图片卡片或预览点击「画板」发起。
        </p>
      </MenuGroup>

      <div className="style-panel-task-section">
        <div className="story-bible-section">
          <button
            type="button"
            className="story-bible-section__trigger"
            aria-expanded={advancedImageTasksExpanded}
            onClick={(event) => {
              event.stopPropagation();
              onToggleAdvancedImageTasks();
            }}
          >
            <span className="story-bible-section__title">
              <span>高级图像任务</span>
            </span>
            <span className="story-bible-section__meta">
              {isAdvancedImageTaskActive && <span className="story-bible-count-badge">{imageTaskModeHint}</span>}
              <CaretDown
                size={12}
                aria-hidden="true"
                className={
                  advancedImageTasksExpanded ? 'story-bible-section__caret is-open' : 'story-bible-section__caret'
                }
              />
            </span>
          </button>
          {advancedImageTasksExpanded && (
            <div className="style-panel-task-grid style-panel-collapsible-list">
              {ADVANCED_IMAGE_TASK_MODE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={imageTaskMode === option.value}
                  onClick={() => onSelectTaskMode(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {imageTaskMode === 'upscale' && (
        <div className="style-panel-task-section">
          <ChoiceGroup
            label="放大倍率"
            options={UPSCALE_SCALE_OPTIONS}
            value={upscaleScale}
            onChange={(value) => onSetData({ upscaleScale: value })}
          />
          <ChoiceGroup
            label="放大模式"
            options={UPSCALE_MODE_OPTIONS}
            value={upscaleMode}
            onChange={(value) => onSetData({ upscaleMode: value })}
          />
        </div>
      )}

      {imageTaskMode === 'decompose' && (
        <div className="style-panel-task-section">
          <ChoiceGroup
            label="拆分图层数"
            options={DECOMPOSE_LAYER_OPTIONS}
            value={String(decomposeLayerCount)}
            onChange={(value) =>
              onSetData({
                layerCount: Math.max(2, Math.min(6, Number(value) || 4)),
                background: 'transparent',
                output_format: 'png',
              })
            }
          />
        </div>
      )}

      {imageTaskMode === 'relight' && (
        <div className="style-panel-task-section">
          <RelightControlWidget
            value={relightConfig}
            onChange={(nextConfig) => onSetData({ relightConfig: nextConfig })}
          />
        </div>
      )}

      {imageTaskMode === 'multi-view' && (
        <div className="style-panel-task-section">
          <MenuGroup label="多视角预设">
            <div className="style-panel-optimizer-list">
              {MULTI_VIEW_PRESET_OPTIONS.map((option) => (
                <MenuItem
                  key={option.value}
                  aria-pressed={multiViewPreset === option.value}
                  onClick={() => {
                    onSetData({ multiViewPreset: option.value });
                    onClose();
                  }}
                >
                  <span>{option.label}</span>
                </MenuItem>
              ))}
            </div>
          </MenuGroup>
        </div>
      )}

      {imageTaskMode === 'scene-swap' && (
        <div className="style-panel-task-section">
          <MenuGroup label="场景与换装模式">
            <div className="style-panel-optimizer-list">
              {SCENE_SWAP_MODE_OPTIONS.map((option) => (
                <MenuItem
                  key={option.value}
                  aria-pressed={sceneSwapMode === option.value}
                  onClick={() => {
                    onSetData({ sceneSwapMode: option.value });
                    onClose();
                  }}
                >
                  <span>{option.label}</span>
                </MenuItem>
              ))}
            </div>
            {sceneSwapMode === 'virtual-tryon' && (
              <p className="ai-parameter-note">连接 2 张参考图：图 1 为人物主体，图 2 为目标服装。</p>
            )}
          </MenuGroup>
        </div>
      )}

      {imageTaskMode === 'face-edit' && (
        <div className="style-panel-task-section">
          <ChoiceGroup
            label="人脸编辑模式"
            options={[...FACE_EDIT_MODE_OPTIONS]}
            value={faceEditMode}
            onChange={(value) => {
              const nextMode = value === 'face-swap' ? 'face-swap' : 'expression';
              onSetData({
                faceEditMode: nextMode,
                ...(nextMode === 'expression' && !hasExpressionPreset ? { expressionPreset: 'smile' } : {}),
              });
            }}
          />
          {faceEditMode === 'expression' ? (
            <div className="style-panel-task-section">
              <MenuGroup label="表情与视线快捷预设">
                <div className="style-panel-expression-grid">
                  {EXPRESSION_PRESET_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={expressionPreset === option.value}
                      onClick={() => {
                        onSetData({ faceEditMode: 'expression', expressionPreset: option.value });
                        onClose();
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </MenuGroup>
            </div>
          ) : (
            <p className="ai-parameter-note">连接 2 张参考图：图 1 为目标场景/身姿，图 2 为目标人脸。</p>
          )}
        </div>
      )}

      {(showTransparentBgToggle || hasMask) && (
        <div className="style-panel-task-section">
          {showTransparentBgToggle && (
            <button
              type="button"
              className="style-panel-inline-toggle"
              aria-pressed={transparentBackground}
              onClick={onToggleTransparentBg}
            >
              <span className="story-bible-section__title">
                <span>透明背景（PNG）</span>
              </span>
              <span className="story-bible-section__meta">
                <span className={transparentBackground ? 'story-bible-count-badge' : 'style-panel-state-off'}>
                  {transparentBackground ? '已开启' : '关闭'}
                </span>
              </span>
            </button>
          )}
          {hasMask && (
            <span className="style-panel-status-chip nodrag" role="status" title="已附加局部蒙版">
              <span>已附加局部蒙版</span>
              <button
                type="button"
                className="style-panel-status-chip-clear"
                aria-label="清除蒙版"
                title="清除蒙版"
                onClick={() => onSetData({ mask: undefined })}
              >
                <X size={11} weight="bold" />
              </button>
            </span>
          )}
        </div>
      )}
    </StylePanelPopoverButton>
  );
}
