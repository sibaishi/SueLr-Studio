import { SlidersHorizontal } from '@phosphor-icons/react';
import type { PromptOptimizeAction } from '@/domains/workflow/lib/api/extensions';
import { ChoiceGroup } from '@/ui/MenuPrimitives';

export const PRIMARY_IMAGE_TASK_MODE_OPTIONS = [
  { label: '文生 / 图生图', shortLabel: '生图', value: 'generate' },
  { label: '高清放大', shortLabel: '放大', value: 'upscale' },
  { label: '智能抠图', shortLabel: '抠图', value: 'remove-bg' },
] as const;

export const STUDIO_ONLY_IMAGE_TASK_MODE_OPTIONS = [
  { label: '局部重绘', shortLabel: '重绘', value: 'inpaint' },
  { label: '智能消除', shortLabel: '消除', value: 'erase' },
  { label: '自由扩图', shortLabel: '扩图', value: 'outpaint' },
] as const;

export const ADVANCED_IMAGE_TASK_MODE_OPTIONS = [
  { label: 'AI 重打光', shortLabel: '打光', value: 'relight' },
  { label: '拆分图层', shortLabel: '拆层', value: 'decompose' },
  { label: '多视角 / 三视图', shortLabel: '视角', value: 'multi-view' },
  { label: '换背景 / 棚拍 / 换装', shortLabel: '换景', value: 'scene-swap' },
  { label: '换脸 / 表情微调', shortLabel: '人脸', value: 'face-edit' },
] as const;

export const IMAGE_TASK_MODE_OPTIONS = [
  ...PRIMARY_IMAGE_TASK_MODE_OPTIONS,
  ...STUDIO_ONLY_IMAGE_TASK_MODE_OPTIONS,
  ...ADVANCED_IMAGE_TASK_MODE_OPTIONS,
] as const;

export const STUDIO_ONLY_IMAGE_TASK_MODE_SET = new Set<string>(
  STUDIO_ONLY_IMAGE_TASK_MODE_OPTIONS.map((option) => option.value),
);

export const ADVANCED_IMAGE_TASK_MODE_SET = new Set<string>(
  ADVANCED_IMAGE_TASK_MODE_OPTIONS.map((option) => option.value),
);

export const FACE_EDIT_MODE_OPTIONS = [
  { label: '表情微调', value: 'expression' },
  { label: '双图换脸', value: 'face-swap' },
] as const;

export const TEXT_PRESET_OPTIONS = [
  { label: '自由对话', value: 'chat' },
  { label: '提示词工程', value: 'prompt-engineer' },
  { label: '一键分镜脚本', value: 'storyboard' },
  { label: '爆款文案改写', value: 'copywriter' },
  { label: '视觉反推', value: 'reverse-prompt' },
  { label: 'AI 审片评审', value: 'critic' },
] as const;

export const BATCH_SEPARATOR_OPTIONS = [
  { label: '自动', value: 'auto' },
  { label: '按行', value: 'lines' },
  { label: '空行', value: 'paragraphs' },
  { label: 'JSON', value: 'json' },
] as const;

export const PROMPT_OPTIMIZE_ACTIONS: ReadonlyArray<{ action: PromptOptimizeAction; label: string; hint: string }> = [
  { action: 'enhance', label: '润色扩写', hint: '丰富细节与结构' },
  { action: 'translate-en', label: '专业英译', hint: '地道英文提示词' },
  { action: 'translate-zh', label: '专业中译', hint: '精准中文表达' },
  { action: 'cinematic', label: '镜头感增强', hint: '构图与运镜层次' },
  { action: 'concise', label: '精简提炼', hint: '去冗余留核心' },
];

export const RATIO_OPTIONS = [
  { label: 'auto', value: 'auto' },
  { label: '1:1', value: '1:1' },
  { label: '4:3', value: '4:3' },
  { label: '3:4', value: '3:4' },
  { label: '16:9', value: '16:9' },
  { label: '9:16', value: '9:16' },
  { label: '3:2', value: '3:2' },
  { label: '2:3', value: '2:3' },
];

export const FORMAT_OPTIONS = [
  { label: 'PNG', value: 'png' },
  { label: 'JPEG', value: 'jpeg' },
  { label: 'WEBP', value: 'webp' },
];

export const IMAGE_BATCH_OPTIONS = Array.from({ length: 8 }, (_, index) => ({
  label: String(index + 1),
  value: String(index + 1),
}));

export const MIDJOURNEY_MODE_OPTIONS = [
  { label: 'Fast', value: 'fast' },
  { label: 'Relax', value: 'relax' },
  { label: 'Turbo', value: 'turbo' },
];

export const MIDJOURNEY_RATIO_OPTIONS = [
  ...RATIO_OPTIONS.filter(({ value }) => value !== 'auto'),
  { label: '21:9', value: '21:9' },
];

export const MIDJOURNEY_VERSION_OPTIONS = [
  { label: '默认', value: '' },
  { label: 'V8.1', value: '8.1' },
  { label: 'V7', value: '7' },
  { label: 'V6.1', value: '6.1' },
  { label: 'Niji7', value: 'niji 7' },
  { label: 'Niji6', value: 'niji 6' },
];

export function roundToNearest16(value: unknown) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 16) return 0;
  return Math.round(numeric / 16) * 16;
}

export function ParameterChoices({
  label,
  options,
  value,
  onChange,
  showRatio = false,
}: {
  label: string;
  options: { label: string; value: string }[];
  value: string;
  onChange: (value: string) => void;
  showRatio?: boolean;
}) {
  return (
    <ChoiceGroup
      label={label}
      options={options.map((option) => ({ ...option, label: option.value === 'auto' ? '自动' : option.label }))}
      value={value}
      onChange={onChange}
      columns={showRatio ? 4 : undefined}
      renderIcon={
        showRatio
          ? (ratio) => {
              const [width, height] = ratio.split(':').map(Number);
              const longestSide = Math.max(width, height);
              return longestSide ? (
                <span
                  className="workflow-ratio-preview"
                  style={{ width: (20 * width) / longestSide, height: (20 * height) / longestSide }}
                />
              ) : (
                <SlidersHorizontal size={16} />
              );
            }
          : undefined
      }
    />
  );
}
