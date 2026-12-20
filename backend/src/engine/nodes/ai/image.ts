import type {
  ImageBackground,
  ImageFaceEditMode,
  ImageMultiViewPreset,
  ImageRelightConfig,
  ImageSceneSwapMode,
  ImageTaskMode,
  ImageUpscaleMode,
  ImageUpscaleScale,
} from '../../../platform/ai/image/normalization.ts';
import { runImageGeneration } from '../../../platform/ai/image-service.ts';
import { resolveModelRuntime, type resolveRuntimeApiConfig } from '../../helpers/apiConfig.ts';
import { normalizeImageResolution } from '../../helpers/imageGeneration.ts';
import type { ProgressCallback, RuntimeApiConfig } from '../types.ts';
import { recordGenerationResult } from './generation-record.ts';
import { dedupePreferUrl } from './helpers.ts';

type ImageGenerationResultLike = {
  images: string[];
  request?: Record<string, unknown>;
};

const VALID_TASK_MODES = new Set<ImageTaskMode>([
  'generate',
  'inpaint',
  'erase',
  'outpaint',
  'upscale',
  'decompose',
  'remove-bg',
  'relight',
  'multi-view',
  'scene-swap',
  'face-edit',
]);

const VALID_BACKGROUNDS = new Set<ImageBackground>(['auto', 'opaque', 'transparent']);
const VALID_UPSCALE_MODES = new Set<ImageUpscaleMode>(['faithful', 'creative']);
const VALID_UPSCALE_SCALES = new Set<ImageUpscaleScale>(['2x', '4x']);
const VALID_MULTI_VIEW_PRESETS = new Set<ImageMultiViewPreset>(['three-view', 'turnaround', 'multi-angle']);
const VALID_SCENE_SWAP_MODES = new Set<ImageSceneSwapMode>(['replace-bg', 'ecommerce-studio', 'virtual-tryon']);
const VALID_FACE_EDIT_MODES = new Set<ImageFaceEditMode>(['face-swap', 'expression']);

const EXPRESSION_PRESET_LABELS: Record<string, string> = {
  smile: '自然温和的微笑（gentle natural smile，嘴角微扬、眼神松弛有亲和力）',
  laugh: '开怀灿烂的大笑（joyful open laugh，眉眼舒展、笑容真挚自然）',
  serious: '冷静严肃的神情（calm serious expression，双唇轻闭、目光专注坚定）',
  surprised: '自然惊讶的神情（surprised expression，眉梢轻扬、双眼微睁）',
  'closed-eyes': '安详闭目神情（peaceful closed eyes，眼睑自然轻合、神态柔和放松）',
  'look-camera': '直视镜头的眼神接触（direct eye contact looking straight into the camera，视线聚焦镜头）',
  'side-glance': '自然侧目回眸/斜视镜头外（subtle side glance looking off-camera，构图富有电影叙事感）',
};

const RELIGHT_PRESET_DIRECTIVES: Record<string, string> = {
  rembrandt:
    '伦勃朗经典人像布光（Rembrandt lighting）：侧前方 45° 高位主光在暗侧脸颊形成标志性倒三角高光，明暗立体层次分明',
  rim: '戏剧性轮廓逆光（Dramatic rim lighting）：强劲后侧逆光精准勾勒主体边缘、发丝与肩部轮廓高光，暗部深邃克制',
  'neon-dual':
    '赛博双色霓虹光（Dual-tone neon lighting）：青蓝（cyan）与品红/洋红（magenta）冷暖双侧逆向补光交织，高对比都市夜景反射质感',
  window:
    '柔和自然窗光（Soft directional window light）：大面积漫射侧窗自然光照亮主体，阴影边缘细腻渐变、室内氛围真实克制',
  'golden-hour': '黄金时刻落日暖光（Golden-hour warm sunlight）：低角度琥珀金色斜射日光、柔和拉长投影与温暖空气逆光晕',
};

function cleanText(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeTaskMode(value: unknown): ImageTaskMode {
  const normalized = cleanText(value).toLowerCase() as ImageTaskMode;
  return VALID_TASK_MODES.has(normalized) ? normalized : 'generate';
}

function normalizeBackground(value: unknown): ImageBackground | undefined {
  const normalized = cleanText(value).toLowerCase() as ImageBackground;
  return VALID_BACKGROUNDS.has(normalized) ? normalized : undefined;
}

function normalizeUpscaleMode(value: unknown): ImageUpscaleMode {
  const normalized = cleanText(value).toLowerCase() as ImageUpscaleMode;
  return VALID_UPSCALE_MODES.has(normalized) ? normalized : 'faithful';
}

function normalizeUpscaleScale(value: unknown): ImageUpscaleScale {
  const normalized = cleanText(value).toLowerCase() as ImageUpscaleScale;
  return VALID_UPSCALE_SCALES.has(normalized) ? normalized : '2x';
}

function normalizeLayerCount(value: unknown): number {
  const parsed = Math.round(Number(value));
  if (!Number.isFinite(parsed) || parsed <= 0) return 4;
  return Math.max(2, Math.min(6, parsed));
}

function normalizeMultiViewPreset(value: unknown): ImageMultiViewPreset {
  const normalized = cleanText(value).toLowerCase() as ImageMultiViewPreset;
  return VALID_MULTI_VIEW_PRESETS.has(normalized) ? normalized : 'three-view';
}

function normalizeSceneSwapMode(value: unknown): ImageSceneSwapMode {
  const normalized = cleanText(value).toLowerCase() as ImageSceneSwapMode;
  return VALID_SCENE_SWAP_MODES.has(normalized) ? normalized : 'replace-bg';
}

function normalizeFaceEditMode(value: unknown): ImageFaceEditMode {
  const normalized = cleanText(value).toLowerCase() as ImageFaceEditMode;
  return VALID_FACE_EDIT_MODES.has(normalized) ? normalized : 'expression';
}

function normalizeExpressionPreset(value: unknown): string | undefined {
  const trimmed = cleanText(value).slice(0, 120);
  return trimmed || undefined;
}

function parseOptionalFiniteNumber(value: unknown, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.max(min, Math.min(max, parsed));
}

function normalizeNodeRelightConfig(value: unknown): ImageRelightConfig | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const azimuth = parseOptionalFiniteNumber(raw.azimuth, -360, 360);
  const elevation = parseOptionalFiniteNumber(raw.elevation, -90, 90);
  const colorTemp = parseOptionalFiniteNumber(raw.colorTemp, 1500, 12000);
  const intensity = parseOptionalFiniteNumber(raw.intensity, 0, 100);
  const preset = cleanText(raw.preset).slice(0, 64).toLowerCase() || undefined;
  const config: ImageRelightConfig = {
    ...(azimuth !== undefined ? { azimuth } : {}),
    ...(elevation !== undefined ? { elevation } : {}),
    ...(colorTemp !== undefined ? { colorTemp } : {}),
    ...(intensity !== undefined ? { intensity } : {}),
    ...(preset ? { preset } : {}),
  };
  return Object.keys(config).length > 0 ? config : undefined;
}

function describeRelightAzimuth(azimuth: number): string {
  const deg = ((azimuth % 360) + 360) % 360;
  const rounded = Math.round(deg);
  if (deg < 22.5 || deg >= 337.5) return `正面顺光（front key light，方位角 ${rounded}°）`;
  if (deg < 67.5) return `右前侧顺光（front-right 45° key light，方位角 ${rounded}°）`;
  if (deg < 112.5) return `右侧主光（right-side key light，方位角 ${rounded}°）`;
  if (deg < 157.5) return `右后侧逆光（back-right rim/kicker light，方位角 ${rounded}°）`;
  if (deg < 202.5) return `正后逆光与轮廓光（backlight / rim light，方位角 ${rounded}°）`;
  if (deg < 247.5) return `左后侧逆光（back-left rim/kicker light，方位角 ${rounded}°）`;
  if (deg < 292.5) return `左侧主光（left-side key light，方位角 ${rounded}°）`;
  return `左前侧顺光（front-left 45° key light，方位角 ${rounded}°）`;
}

function describeRelightElevation(elevation: number): string {
  const rounded = Math.round(elevation);
  if (elevation < -10) return `低角度仰射光（low-angle uplight，仰角 ${rounded}°）`;
  if (elevation <= 15) return `水平眼平光（eye-level lighting，仰角 ${rounded}°）`;
  if (elevation <= 55) return `高位斜射主光（high-angle key light，仰角 ${rounded}°）`;
  return `高顶光/顶射光（top-down overhead lighting，仰角 ${rounded}°）`;
}

function describeRelightColorTemp(colorTemp: number): string {
  const rounded = Math.round(colorTemp);
  if (colorTemp <= 4000) return `暖钨丝暖色调光（warm tungsten light，色温 ${rounded}K）`;
  if (colorTemp <= 6000) return `中性自然日光色温（neutral daylight，色温 ${rounded}K）`;
  return `清冷蓝调高色温光（cool blue-tinted light，色温 ${rounded}K）`;
}

function describeRelightIntensity(intensity: number): string {
  const rounded = Math.round(intensity);
  if (intensity <= 30) return `柔和克制的微弱补光强度（subtle soft light intensity ${rounded}%）`;
  if (intensity <= 70) return `自然均衡的电影布光强度（balanced cinematic light intensity ${rounded}%）`;
  return `强烈高对比戏剧布光强度（strong high-contrast dramatic light intensity ${rounded}%）`;
}

function buildRelightPrompt(userPrompt: string, relightConfig?: ImageRelightConfig): string {
  const base =
    '智能重打光与光影融合任务（Relight）：请在保持画面主体身份、姿态、材质细节与构图布局不变的前提下，重新统一并融合全局光照、主光方向、环境光遮蔽、投影、色温与表面反光，使前景与背景光影自然协调。';
  const directives: string[] = [];

  if (relightConfig?.preset) {
    const presetText = RELIGHT_PRESET_DIRECTIVES[relightConfig.preset] || `布光风格预设：${relightConfig.preset}`;
    directives.push(`- 电影布光方案：${presetText}`);
  }
  if (relightConfig?.azimuth !== undefined) {
    directives.push(`- 主光方位：${describeRelightAzimuth(relightConfig.azimuth)}`);
  }
  if (relightConfig?.elevation !== undefined) {
    directives.push(`- 主光高度：${describeRelightElevation(relightConfig.elevation)}`);
  }
  if (relightConfig?.colorTemp !== undefined) {
    directives.push(`- 光源色温：${describeRelightColorTemp(relightConfig.colorTemp)}`);
  }
  if (relightConfig?.intensity !== undefined) {
    directives.push(`- 光照强度：${describeRelightIntensity(relightConfig.intensity)}`);
  }

  const parts = [base];
  if (directives.length > 0) {
    parts.push(`精确三维布光参数：\n${directives.join('\n')}`);
  }
  if (userPrompt) {
    parts.push(`目标光影与氛围要求：${userPrompt}`);
  }
  return parts.join('\n');
}

function buildMultiViewPrompt(preset: ImageMultiViewPreset, userPrompt: string): string {
  let base: string;
  switch (preset) {
    case 'turnaround':
      base =
        '四视角转面设定图任务（Four-Angle Turnaround Reference Sheet）：请基于参考图生成一张干净规范的四视角转面角色/产品设定图，从左到右依次呈现正面（front）、左前四分之三侧面（3/4 left）、正侧面（side profile）与背面（back）四个视角。统一置于纯净中性棚拍背景上，保持完全一致的比例尺度、地平线对齐、柔和均匀照明，并严格锁定人物/主体的身份特征、服装配饰、色彩与材质细节。';
      break;
    case 'multi-angle':
      base =
        '2×2 多机位电影分镜拼图任务（2×2 Multi-Angle Cinematic Camera Sheet）：请基于参考图生成一张 2×2 四宫格多机位电影镜头图，分别呈现全景/广角（wide shot）、中景（medium shot）、特写（close-up）与低机位仰拍（low-angle shot）。四格画面必须严格保持同一主体身份、服装道具、光照氛围与场景空间连续性。';
      break;
    case 'three-view':
      base =
        '三视图设定表任务（Orthographic Three-View Reference Sheet）：请基于参考图生成一张标准全身/全物正交三视图设定表，清晰并排展示正面视图（front view）、侧面轮廓视图（side profile view）与背面视图（back view）。置于纯净中性工作室背景上，严格锁定主体身份、身材比例、服装结构、色彩方案与表面材质，确保三个视角高度与关键结构严格对齐。';
      break;
  }
  return userPrompt ? `${base}\n补充设定说明：${userPrompt}` : base;
}

function buildSceneSwapPrompt(mode: ImageSceneSwapMode, userPrompt: string): string {
  let base: string;
  switch (mode) {
    case 'ecommerce-studio':
      base =
        '商业电商棚拍任务（Commercial E-Commerce Studio Shoot）：请严格锁定参考图中商品的精准几何外形、结构比例、品牌 Logo、文字标签与材质质感；将商品自然置于精致极简的高端商业摄影台面与棚拍场景中，配备柔光箱主光（softbox key light）、立体轮廓光（rim light）以及干净真实的桌面接触阴影与微弱倒影。';
      break;
    case 'virtual-tryon':
      base =
        '虚拟试穿/智能换装任务（Virtual Try-On）：请将第一张参考图（参考图1）中的人物换穿上第二张参考图（参考图2）所展示的服装/穿搭。严格保留参考图1人物的五官身份、发型、身材比例、肢体姿态与背景环境不变，同时高保真还原参考图2服装的版型、面料材质、图案花纹、自然垂坠褶皱与一致的环境受光。';
      break;
    case 'replace-bg':
      base =
        '智能场景与背景替换任务（Scene / Background Swap）：请严格锁定前景主体的原始身份、姿态、服装、轮廓边缘与细节特征不变，将其无缝置入全新的目标背景环境中；同时依据新环境的透视关系、色温与光源方向，自动匹配主体的环境光反射、边缘溢色融合与真实地面接触阴影。';
      break;
  }
  return userPrompt ? `${base}\n目标场景与细节要求：${userPrompt}` : base;
}

function buildFaceEditPrompt(
  mode: ImageFaceEditMode,
  expressionPreset: string | undefined,
  userPrompt: string,
): string {
  if (mode === 'face-swap') {
    const base =
      '人脸身份替换任务（Identity Face Swap）：请将第二张参考图（参考图2）中人物的面部身份特征（眉眼、鼻梁、唇形与面部骨骼轮廓）自然精准地迁移融合到第一张参考图（参考图1）的主体面部上；严格保持参考图1的发型、姿态、服装、光影角度、肤色过渡、胶片颗粒感与背景环境完全自然协调，无拼接痕迹。';
    return userPrompt ? `${base}\n融合补充说明：${userPrompt}` : base;
  }

  const presetKey = cleanText(expressionPreset).toLowerCase();
  const resolvedExpression = presetKey ? EXPRESSION_PRESET_LABELS[presetKey] || expressionPreset : '';
  const base =
    '微表情与视线调整任务（Expression & Gaze Adjustment）：请严格锁定参考图人物的身份特征、发型、服装、身体姿态、布光与背景环境完全不变，仅对面部微表情与眼神视线进行自然细腻的调整，保持真实皮肤纹理与五官结构一致性。';
  const parts = [base];
  if (resolvedExpression) {
    parts.push(`目标表情/视线设定：${resolvedExpression}`);
  }
  if (userPrompt) {
    parts.push(`用户补充微调要求：${userPrompt}`);
  }
  return parts.join('\n');
}

export function buildDecomposeLayerLabels(count: number): string[] {
  if (count <= 0) return [];
  if (count === 1) return ['图层 1'];
  if (count === 2) return ['背景层', '主体层'];
  if (count === 3) return ['背景层', '主体层', '前景元素层'];
  if (count === 4) return ['背景层', '中景层', '主体层', '前景与文字层'];
  if (count === 5) return ['背景层', '远中景层', '主体层', '装饰道具层', '前景与文字层'];
  if (count === 6) return ['背景层', '远景层', '中景层', '主体层', '前景道具层', '文字与叠加层'];
  return ['背景层', ...Array.from({ length: count - 2 }, (_, idx) => `中间层 ${idx + 1}`), '前景层'];
}

export function isGeminiLayerModel(model: string, runtimeConfig: ReturnType<typeof resolveRuntimeApiConfig>): boolean {
  const lowerModel = cleanText(model).toLowerCase();
  if (lowerModel.includes('nano-banana') || lowerModel.includes('gemini')) {
    return true;
  }
  const directEndpoint = cleanText(runtimeConfig.endpoint).toLowerCase();
  if (directEndpoint.includes(':generatecontent')) {
    return true;
  }
  try {
    const resolved = resolveModelRuntime(
      { endpoint: runtimeConfig.endpoint, projectModels: runtimeConfig.projectModels },
      model,
      { expectedType: 'image', purpose: 'image' },
    );
    if (cleanText(resolved.endpoint).toLowerCase().includes(':generatecontent')) {
      return true;
    }
  } catch {
    // 忽略模型端点解析异常，回退按普通编辑模型处理
  }
  return false;
}

function buildDecomposeMultiLayerPrompt(layerCount: number, userPrompt: string): string {
  const labels = buildDecomposeLayerLabels(layerCount);
  const layerPlan = labels
    .map((label, index) => {
      if (index === 0) {
        return `第 ${index + 1} 层（${label}）：完整干净的背景底图，移除全部前景主体并无缝补全被遮挡区域`;
      }
      if (label === '主体层') {
        return `第 ${index + 1} 层（${label}）：核心主体精准分离在纯透明 RGBA 背景上（alpha=0），保留清晰干净的边缘细节`;
      }
      if (index === labels.length - 1) {
        return `第 ${index + 1} 层（${label}）：前景装饰、叠加元素或文字排版，分离在纯透明 RGBA 背景上`;
      }
      return `第 ${index + 1} 层（${label}）：对应的中景环境、次要道具或光影层次，分离在纯透明 RGBA 背景上`;
    })
    .join('\n');

  const lines = [
    `图层拆分任务（RGBA Layer Decomposition）：请将输入图像拆分为 ${layerCount} 张像素级对齐的独立 RGBA 透明 PNG 图层，并按从底到顶（bottom-to-top）的叠放顺序依次输出全部 ${layerCount} 张图片。`,
    '硬性要求：',
    '1. 所有图层必须严格保持与原图一致的画布尺寸、镜头视角、构图比例和像素坐标位置，按顺序叠加后可完整还原原图。',
    '2. 除第 1 层背景底图外，其余所有图层必须在非元素区域输出纯透明通道（alpha=0），不得残留底色或杂边。',
    '目标图层顺序（从底到顶）：',
    layerPlan,
  ];
  if (userPrompt) {
    lines.push(`用户补充拆分说明：${userPrompt}`);
  }
  return lines.join('\n');
}

function buildBackgroundPlatePassPrompt(userPrompt: string): string {
  const base =
    '图层拆分 — 第1层（背景层）：请彻底移除画面中的所有前景主体、核心人物/物体及前景叠加元素，并依据环境透视与光影无缝补全被遮挡的区域，输出一张干净完整的纯背景底图。画布尺寸与构图坐标必须与原图严格一致。';
  return userPrompt ? `${base}\n用户补充说明：${userPrompt}` : base;
}

function buildMainSubjectPassPrompt(userPrompt: string): string {
  const base =
    '图层拆分 — 第2层（主体层）：请精准提取画面中的核心前景主体，输出在纯透明 RGBA PNG 背景上（背景及非主体区域 alpha=0）。严格保持与原图一致的画布尺寸、主体位置、比例与像素级对齐，边缘清晰干净无残留杂边。';
  return userPrompt ? `${base}\n用户补充说明：${userPrompt}` : base;
}

function buildSecondaryElementsPassPrompt(userPrompt: string): string {
  const base =
    '图层拆分 — 第3层（前景/道具与文字层）：请精准提取画面中的次要中景/前景道具、漂浮装饰物、光效或文字排版元素，输出在纯透明 RGBA PNG 背景上（背景及核心主体所在区域保持完全透明 alpha=0）。严格保持与原图一致的画布尺寸、位置与像素级对齐。';
  return userPrompt ? `${base}\n用户补充说明：${userPrompt}` : base;
}

export function buildImageTaskPrompt(
  taskMode: ImageTaskMode,
  userPrompt: string,
  options: {
    upscaleMode?: ImageUpscaleMode;
    upscaleScale?: ImageUpscaleScale;
    layerCount?: number;
    multiViewPreset?: ImageMultiViewPreset;
    sceneSwapMode?: ImageSceneSwapMode;
    faceEditMode?: ImageFaceEditMode;
    expressionPreset?: string;
    relightConfig?: ImageRelightConfig;
  } = {},
): string {
  const trimmed = cleanText(userPrompt);
  switch (taskMode) {
    case 'generate':
      return userPrompt;
    case 'inpaint': {
      const base =
        '局部重绘任务（Inpainting）：请严格保持蒙版之外的所有区域完全不变（构图、光线、色调、纹理与主体身份保持一致），仅在蒙版标注的目标区域内进行自然、无缝的修改与重绘。';
      return trimmed ? `${base}\n用户编辑要求：${trimmed}` : `${base}\n请依据周边画面自然补全并优化蒙版区域。`;
    }
    case 'erase': {
      const base =
        '智能消除任务（Erase）：请将蒙版标注区域内的目标物体、瑕疵、文字或水印彻底且无缝地消除，并依据周围环境的透视、光照与纹理自然重建被遮挡的背景细节。蒙版之外的区域必须严格保持原样。';
      return trimmed ? `${base}\n补充说明：${trimmed}` : base;
    }
    case 'outpaint': {
      const base =
        '画面扩展任务（Outpainting）：请将原图向蒙版或扩展画布边界区域自然延展，严格匹配原图的透视关系、光影方向、色彩氛围与材质纹理，保持原始画面主体区域完整不变且边界无缝衔接。';
      return trimmed ? `${base}\n扩展内容要求：${trimmed}` : base;
    }
    case 'upscale': {
      const upscaleMode = options.upscaleMode || 'faithful';
      const upscaleScale = options.upscaleScale || '2x';
      if (upscaleMode === 'creative') {
        const base = `创意超清放大任务（Creative Upscale ${upscaleScale}）：请将输入图像分辨率放大至 ${upscaleScale}，在保持核心构图与主体身份一致的前提下，丰富表面微纹理、材质层次、光影立体感与高分辨率细节表现。`;
        return trimmed ? `${base}\n风格与细节补充：${trimmed}` : base;
      }
      const base = `忠实高清放大任务（Faithful Upscale ${upscaleScale}）：请将输入图像分辨率忠实放大至 ${upscaleScale}，严格保留原图中的每一处结构细节、文字、色彩、构图与人物/主体身份，显著提升清晰度与边缘锐度，禁止凭空新增元素或发生风格漂移。`;
      return trimmed ? `${base}\n补充说明：${trimmed}` : base;
    }
    case 'remove-bg': {
      const base =
        '智能抠图去背景任务（Remove Background）：请精准分离画面中的主体对象，将背景完全替换为纯透明通道（RGBA PNG，背景区域 alpha=0）。保持主体姿态、色彩、光影与细节完整不变，边缘过渡干净自然（包括发丝、半透明材质与细小轮廓），不残留背景色边或杂色。';
      return trimmed ? `${base}\n抠图说明：${trimmed}` : base;
    }
    case 'relight':
      return buildRelightPrompt(trimmed, options.relightConfig);
    case 'multi-view':
      return buildMultiViewPrompt(options.multiViewPreset || 'three-view', trimmed);
    case 'scene-swap':
      return buildSceneSwapPrompt(options.sceneSwapMode || 'replace-bg', trimmed);
    case 'face-edit':
      return buildFaceEditPrompt(options.faceEditMode || 'expression', options.expressionPreset, trimmed);
    case 'decompose':
      return buildDecomposeMultiLayerPrompt(normalizeLayerCount(options.layerCount), trimmed);
  }
}

export async function executeImageMode(
  prompt: string,
  images: unknown[],
  nodeData: Record<string, unknown>,
  runtimeConfig: ReturnType<typeof resolveRuntimeApiConfig>,
  apiConfig: RuntimeApiConfig,
  sendProgress: ProgressCallback,
  numberImages = false,
) {
  const imageTaskMode = normalizeTaskMode(nodeData.imageTaskMode);
  const requestedBackground = normalizeBackground(nodeData.background);
  const upscaleMode = normalizeUpscaleMode(nodeData.upscaleMode);
  const upscaleScale = normalizeUpscaleScale(nodeData.upscaleScale);
  const layerCount = normalizeLayerCount(nodeData.layerCount);
  const multiViewPreset = normalizeMultiViewPreset(nodeData.multiViewPreset);
  const sceneSwapMode = normalizeSceneSwapMode(nodeData.sceneSwapMode);
  const faceEditMode = normalizeFaceEditMode(nodeData.faceEditMode);
  const expressionPreset = normalizeExpressionPreset(nodeData.expressionPreset);
  const relightConfig = normalizeNodeRelightConfig(nodeData.relightConfig);

  const explicitResolution = cleanText(nodeData.imageResolution) || normalizeImageResolution(nodeData.resolution);
  const effectiveResolution =
    imageTaskMode === 'upscale' && (!explicitResolution || explicitResolution === 'auto')
      ? upscaleScale === '4x'
        ? '4k'
        : '2k'
      : (nodeData.imageResolution ?? normalizeImageResolution(nodeData.resolution));

  const effectiveBackground: ImageBackground | undefined =
    imageTaskMode === 'remove-bg' || imageTaskMode === 'decompose' ? 'transparent' : requestedBackground;
  const effectiveOutputFormat =
    imageTaskMode === 'remove-bg' || imageTaskMode === 'decompose' ? 'png' : nodeData.output_format;
  const effectiveModel = String(runtimeConfig.model || nodeData.model || 'gpt-image-2');

  const imgConfig = {
    ...runtimeConfig,
    numberImages,
    abortSignal: apiConfig?.abortSignal,
    persistGeneratedOutputs: false,
  };

  if (imageTaskMode === 'decompose') {
    const baseRequest = {
      model: effectiveModel,
      ratio: nodeData.ratio || 'auto',
      width: nodeData.width,
      height: nodeData.height,
      quality: nodeData.quality,
      resolution: effectiveResolution,
      n: 1,
      output_format: 'png',
      background: 'transparent' as ImageBackground,
      imageTaskMode: 'decompose' as ImageTaskMode,
      layerCount,
      image: images.length > 0 ? images : undefined,
      mask: nodeData.mask,
    };

    const userPrompt = cleanText(prompt);
    let layers: string[] = [];
    let lastRequestRecord: Record<string, unknown> | undefined;

    if (isGeminiLayerModel(effectiveModel, runtimeConfig)) {
      sendProgress?.(`正在使用原生多图层模式拆分 ${layerCount} 个 RGBA 图层...`);
      const primaryRequest = {
        ...baseRequest,
        prompt: buildDecomposeMultiLayerPrompt(layerCount, userPrompt),
      };
      const primaryResult = (await runImageGeneration(
        primaryRequest,
        imgConfig,
        sendProgress,
      )) as ImageGenerationResultLike;
      lastRequestRecord = primaryResult.request;
      const primaryImages = dedupePreferUrl(primaryResult.images);

      if (primaryImages.length >= 2) {
        layers = primaryImages;
        sendProgress?.(`原生图层拆分完成，共获得 ${layers.length} 个可编辑 RGBA 图层`);
      } else {
        apiConfig?.abortSignal?.throwIfAborted();
        sendProgress?.('模型首轮仅返回 1 张图像，正在补充生成纯背景补全底图...');
        const bgRequest = {
          ...baseRequest,
          background: 'opaque' as ImageBackground,
          prompt: buildBackgroundPlatePassPrompt(userPrompt),
        };
        const bgResult = (await runImageGeneration(bgRequest, imgConfig, sendProgress)) as ImageGenerationResultLike;
        const bgImages = dedupePreferUrl(bgResult.images);
        layers = dedupePreferUrl([...bgImages, ...primaryImages]);
      }
    } else {
      const totalPasses = layerCount >= 3 ? 3 : 2;
      sendProgress?.(`正在执行多通道图层拆分（共 ${totalPasses} 个通道，从底到顶）...`);

      sendProgress?.(`图层拆分 [1/${totalPasses}]：正在提取并补全纯背景底图...`);
      const pass1Result = (await runImageGeneration(
        {
          ...baseRequest,
          background: 'opaque' as ImageBackground,
          prompt: buildBackgroundPlatePassPrompt(userPrompt),
        },
        imgConfig,
        sendProgress,
      )) as ImageGenerationResultLike;
      lastRequestRecord = pass1Result.request;
      const pass1Images = dedupePreferUrl(pass1Result.images);
      if (pass1Images[0]) layers.push(pass1Images[0]);

      apiConfig?.abortSignal?.throwIfAborted();
      sendProgress?.(`图层拆分 [2/${totalPasses}]：正在提取透明主体层...`);
      const pass2Result = (await runImageGeneration(
        {
          ...baseRequest,
          background: 'transparent' as ImageBackground,
          prompt: buildMainSubjectPassPrompt(userPrompt),
        },
        imgConfig,
        sendProgress,
      )) as ImageGenerationResultLike;
      lastRequestRecord = pass2Result.request || lastRequestRecord;
      const pass2Images = dedupePreferUrl(pass2Result.images);
      if (pass2Images[0]) layers.push(pass2Images[0]);

      if (totalPasses >= 3) {
        apiConfig?.abortSignal?.throwIfAborted();
        sendProgress?.(`图层拆分 [3/${totalPasses}]：正在提取透明前景/道具与文字层...`);
        const pass3Result = (await runImageGeneration(
          {
            ...baseRequest,
            background: 'transparent' as ImageBackground,
            prompt: buildSecondaryElementsPassPrompt(userPrompt),
          },
          imgConfig,
          sendProgress,
        )) as ImageGenerationResultLike;
        lastRequestRecord = pass3Result.request || lastRequestRecord;
        const pass3Images = dedupePreferUrl(pass3Result.images);
        if (pass3Images[0]) layers.push(pass3Images[0]);
      }
    }

    const effective = {
      ...baseRequest,
      prompt: buildDecomposeMultiLayerPrompt(layerCount, userPrompt),
      ...lastRequestRecord,
    };
    const layerLabels = buildDecomposeLayerLabels(layers.length);
    return recordGenerationResult(
      {
        result: layers,
        meta: {
          model: lastRequestRecord?.model || effectiveModel,
          count: layers.length,
          imageTaskMode: 'decompose' as ImageTaskMode,
          layerLabels,
        },
      },
      { ...effective, mode: 'image', imageResolution: effective.resolution },
      [
        ...images.map((url) => ({ url: String(url), kind: 'image' as const })),
        ...(typeof effective.mask === 'string' && effective.mask
          ? [{ url: effective.mask, kind: 'image' as const, role: 'mask' as const }]
          : []),
      ],
      nodeData,
      apiConfig,
    );
  }

  const effectivePrompt = buildImageTaskPrompt(imageTaskMode, prompt, {
    upscaleMode,
    upscaleScale,
    layerCount,
    multiViewPreset,
    sceneSwapMode,
    faceEditMode,
    expressionPreset,
    relightConfig,
  });

  const request = {
    model: effectiveModel,
    prompt: effectivePrompt,
    ratio: nodeData.ratio || 'auto',
    width: nodeData.width,
    height: nodeData.height,
    quality: nodeData.quality,
    resolution: effectiveResolution,
    n: nodeData.n,
    output_format: effectiveOutputFormat,
    ...(imageTaskMode !== 'generate' ? { imageTaskMode } : {}),
    ...(effectiveBackground ? { background: effectiveBackground } : {}),
    ...(imageTaskMode === 'upscale' ? { upscaleMode, upscaleScale } : {}),
    ...(imageTaskMode === 'multi-view' ? { multiViewPreset } : {}),
    ...(imageTaskMode === 'scene-swap' ? { sceneSwapMode } : {}),
    ...(imageTaskMode === 'face-edit' ? { faceEditMode, ...(expressionPreset ? { expressionPreset } : {}) } : {}),
    ...(imageTaskMode === 'relight' && relightConfig ? { relightConfig } : {}),
    image: images.length > 0 ? images : undefined,
    mask: nodeData.mask,
  };

  const result = (await runImageGeneration(request, imgConfig, sendProgress)) as ImageGenerationResultLike;

  const deduped = dedupePreferUrl(result.images);
  const effective = { ...request, ...result.request };
  return recordGenerationResult(
    {
      result: deduped,
      meta: {
        model: result.request?.model || request.model,
        count: deduped.length,
        ...(imageTaskMode !== 'generate' ? { imageTaskMode } : {}),
      },
    },
    { ...effective, mode: 'image', imageResolution: effective.resolution },
    [
      ...images.map((url) => ({ url: String(url), kind: 'image' as const })),
      ...(typeof effective.mask === 'string' && effective.mask
        ? [{ url: effective.mask, kind: 'image' as const, role: 'mask' as const }]
        : []),
    ],
    nodeData,
    apiConfig,
  );
}
