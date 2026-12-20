import { type FormEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type DeriveLinkedAiOptions, pickPreferredModelForMode } from '@/domains/workflow/lib/nodeExtensionActions';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { Button, Select } from '@/ui/FormPrimitives';
import { ModalSurface } from '@/ui/ModalSurface';
import {
  DECOMPOSE_LAYER_OPTIONS,
  EXPRESSION_PRESET_OPTIONS,
  MULTI_VIEW_PRESET_OPTIONS,
  SCENE_SWAP_MODE_OPTIONS,
  UPSCALE_MODE_OPTIONS,
  UPSCALE_SCALE_OPTIONS,
} from './imageTaskOptions';
import { RelightControlWidget } from './RelightControlWidget';
import {
  stopWorkflowModalEvent,
  useWorkflowModalIsolation,
  workflowModalPointerBoundary,
} from './workflowModalIsolation';
import './stylePanelExtensions.css';

function SettingSelect<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { label: string; value: T }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <label className="image-enhancement-settings__field">
      <span>{label}</span>
      <Select
        value={value}
        onChange={(nextValue) => {
          const option = options.find((item) => item.value === nextValue);
          if (option) onChange(option.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </label>
  );
}

export function ImageEnhancementSettings({
  preset,
  theme,
  onClose,
  onRun,
}: {
  preset: DeriveLinkedAiOptions;
  theme?: 'dark' | 'light';
  onClose: () => void;
  onRun: (options: DeriveLinkedAiOptions) => void | Promise<void>;
}) {
  const availableModels = useWorkflowStore((state) => state.availableModels[preset.mode]);
  const projectModels = useWorkflowStore((state) => state.projectModels);
  const isExecuting = useWorkflowStore((state) => state.isExecuting);
  const [draft, setDraft] = useState(() => ({
    ...preset,
    model: pickPreferredModelForMode(preset.mode, { preferDecompose: preset.imageTaskMode === 'decompose' }),
  }));
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);
  useWorkflowModalIsolation(panelRef);
  const models =
    availableModels.length > 0
      ? availableModels
      : projectModels
          .filter((model) => model.enabled && model.configured && model.type === preset.mode)
          .map((model) => ({ value: model.modelId, label: model.modelId }));
  const selectedModel = models.find((model) => model.value === draft.model);
  const title = preset.label || 'AI 增强';
  const update = (patch: Partial<DeriveLinkedAiOptions>) => setDraft((current) => ({ ...current, ...patch }));
  const close = () => {
    if (!isStarting) onClose();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isStarting || !selectedModel || isExecuting) return;
    setIsStarting(true);
    setError('');
    try {
      await onRun({ ...draft, model: selectedModel.value });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法开始增强，请重试。');
    } finally {
      setIsStarting(false);
    }
  };

  return createPortal(
    <ModalSurface
      ariaLabel={`${title}设置`}
      dialogOnPanel
      isolateKeyboard
      manageFocus={false}
      onClose={close}
      panelRef={panelRef}
      rootClassName="ui-workspace-dialog image-enhancement-settings"
      backdropClassName="ui-workspace-dialog__backdrop"
      panelClassName="image-enhancement-settings__panel"
      rootProps={{
        ...workflowModalPointerBoundary,
        'data-workflow-modal-overlay': '',
        ...(theme ? { 'data-theme': theme } : {}),
        onClick: stopWorkflowModalEvent,
        onMouseDown: stopWorkflowModalEvent,
      }}
    >
      <form className="image-enhancement-settings__form" onSubmit={(event) => void submit(event)}>
        <h2>{title}</h2>
        <fieldset disabled={isStarting} className="image-enhancement-settings__fields">
          {models.length > 0 ? (
            <SettingSelect
              label="模型"
              value={selectedModel?.value ?? ''}
              options={selectedModel ? models : [{ value: '', label: '请选择模型' }, ...models]}
              onChange={(model) => update({ model })}
            />
          ) : (
            <p role="status">请先在「设置 → 模型库」启用{preset.mode === 'image' ? '图像' : '对话'}模型。</p>
          )}
          {draft.imageTaskMode === 'upscale' && (
            <>
              <SettingSelect
                label="放大倍率"
                options={UPSCALE_SCALE_OPTIONS}
                value={draft.upscaleScale ?? '2x'}
                onChange={(upscaleScale) => update({ upscaleScale })}
              />
              <SettingSelect
                label="放大模式"
                options={UPSCALE_MODE_OPTIONS}
                value={draft.upscaleMode ?? 'faithful'}
                onChange={(upscaleMode) => update({ upscaleMode })}
              />
            </>
          )}
          {draft.imageTaskMode === 'decompose' && (
            <SettingSelect
              label="拆分图层数"
              options={DECOMPOSE_LAYER_OPTIONS}
              value={String(draft.layerCount ?? 4)}
              onChange={(value) => update({ layerCount: Number(value) })}
            />
          )}
          {draft.imageTaskMode === 'relight' && (
            <RelightControlWidget value={draft.relightConfig} onChange={(relightConfig) => update({ relightConfig })} />
          )}
          {draft.imageTaskMode === 'multi-view' && (
            <SettingSelect
              label="多视角预设"
              options={MULTI_VIEW_PRESET_OPTIONS}
              value={draft.multiViewPreset ?? 'three-view'}
              onChange={(multiViewPreset) => update({ multiViewPreset })}
            />
          )}
          {draft.imageTaskMode === 'scene-swap' && draft.sceneSwapMode !== 'virtual-tryon' && (
            <SettingSelect
              label="场景模式"
              options={SCENE_SWAP_MODE_OPTIONS.filter((option) => option.value !== 'virtual-tryon')}
              value={draft.sceneSwapMode ?? 'replace-bg'}
              onChange={(sceneSwapMode) => update({ sceneSwapMode })}
            />
          )}
          {draft.imageTaskMode === 'face-edit' && draft.faceEditMode === 'expression' && (
            <SettingSelect
              label="表情与视线"
              options={EXPRESSION_PRESET_OPTIONS}
              value={draft.expressionPreset ?? 'smile'}
              onChange={(expressionPreset) => update({ expressionPreset })}
            />
          )}
          <label className="image-enhancement-settings__field">
            <span>提示词（可选）</span>
            <textarea
              className="ui-form-control"
              rows={3}
              value={draft.prompt ?? ''}
              onChange={(event) => update({ prompt: event.target.value })}
            />
          </label>
        </fieldset>
        {error && (
          <p role="alert" className="ui-status-notice" data-tone="error">
            {error}
          </p>
        )}
        <div className="image-enhancement-settings__buttons">
          <Button variant="secondary" onClick={close} disabled={isStarting}>
            取消
          </Button>
          <Button type="submit" disabled={isStarting || !selectedModel || isExecuting}>
            {isStarting ? '正在准备…' : '开始执行'}
          </Button>
        </div>
      </form>
    </ModalSurface>,
    document.body,
  );
}
