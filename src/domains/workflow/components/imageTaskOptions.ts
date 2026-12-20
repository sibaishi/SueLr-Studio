export const MULTI_VIEW_PRESET_OPTIONS = [
  { label: '三视图', value: 'three-view' },
  { label: '四视角设定', value: 'turnaround' },
  { label: '多机位镜头', value: 'multi-angle' },
] as const;

export const SCENE_SWAP_MODE_OPTIONS = [
  { label: '智能换背景', value: 'replace-bg' },
  { label: '电商棚拍', value: 'ecommerce-studio' },
  { label: '虚拟换装', value: 'virtual-tryon' },
] as const;

export const EXPRESSION_PRESET_OPTIONS = [
  { label: '微笑', value: 'smile' },
  { label: '大笑', value: 'laugh' },
  { label: '严肃', value: 'serious' },
  { label: '惊讶', value: 'surprised' },
  { label: '闭眼', value: 'closed-eyes' },
  { label: '看镜头', value: 'look-camera' },
] as const;

export const UPSCALE_SCALE_OPTIONS = [
  { label: '2x', value: '2x' },
  { label: '4x', value: '4x' },
];

export const UPSCALE_MODE_OPTIONS = [
  { label: '忠实超分', value: 'faithful' },
  { label: '创意细节', value: 'creative' },
];

export const DECOMPOSE_LAYER_OPTIONS = [2, 3, 4, 5, 6].map((count) => ({
  label: `${count} 层`,
  value: String(count),
}));
