/**
 * 视频模型能力表。
 *
 * 画布参数面板与后端执行器共用同一份能力描述，避免「界面能选、供应商不支持」
 * 或者「供应商支持、界面没有入口」的两头不一致。
 *
 * Seedance 数据来自火山方舟「创建视频生成任务」接口文档
 * （docs.volcengine.com/docs/ark/create-video-generation-task-api，2026-12 抓取）：
 * - 2.5 系列：时长 [4, 30] 秒或 -1；分辨率 480p/720p/1080p/4k（flash 仅 480p/720p）
 * - 2.0 系列：时长 [4, 15] 秒或 -1；分辨率 480p/720p/1080p/4k（fast/mini 仅 480p/720p）
 * - 参考图/视频/音频数量上限与音频时长限制按系列区分
 * - 该接口没有 seed / camera_fixed 参数，首帧、首尾帧与全模态参考三种场景互斥
 *
 * 1.0 系列为旧版模型，文档已不再收录，保留保守的兼容值。
 * 未知模型回退到通用能力，不发送供应商可能不识别的字段。
 */

export interface VideoReferenceAudioLimits {
  /** 最多可传入的参考音频段数。 */
  maxCount: number;
  /** 单段音频最短秒数。 */
  minSeconds: number;
  /** 单段音频最长秒数。 */
  maxSeconds: number;
  /** 全部参考音频合计最长秒数。 */
  maxTotalSeconds: number;
}

export interface VideoModelCapabilities {
  /** 允许的固定时长（秒）；null 表示从 4 秒到 durationMax 的整数区间。 */
  durations: number[] | null;
  /** 区间时长的上限；固定时长模型等于最大值。 */
  durationMax: number;
  /** 是否允许 -1「自动时长」。 */
  allowAutoDuration: boolean;
  /** 允许的画面比例，首项为 auto 时表示允许自动。 */
  ratios: string[];
  /** 允许的分辨率档位；空数组表示不提供分辨率选项。 */
  resolutions: string[];
  /** 是否支持首帧 / 尾帧。 */
  firstLastFrame: boolean;
  /** 最多可传入的参考图数量。 */
  maxReferenceImages: number;
  /** 最多可传入的参考视频数量。 */
  maxReferenceVideos: number;
  /** 参考音频限制；null 表示不支持参考音频。 */
  referenceAudio: VideoReferenceAudioLimits | null;
  /** 是否支持水印开关。 */
  watermark: boolean;
  /** 是否支持生成原生音频。 */
  generateAudio: boolean;
}

export const VIDEO_RESOLUTION_VALUES = ['auto', '480p', '720p', '1080p', '4k'] as const;

const ARK_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
const GENERIC_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'];
const SEEDANCE_25_AUDIO_LIMITS: VideoReferenceAudioLimits = {
  maxCount: 10,
  minSeconds: 2,
  maxSeconds: 30,
  maxTotalSeconds: 30,
};
const SEEDANCE_25_FLASH_AUDIO_LIMITS: VideoReferenceAudioLimits = {
  maxCount: 5,
  minSeconds: 2,
  maxSeconds: 30,
  maxTotalSeconds: 30,
};
const SEEDANCE_20_AUDIO_LIMITS: VideoReferenceAudioLimits = {
  maxCount: 3,
  minSeconds: 2,
  maxSeconds: 15,
  maxTotalSeconds: 15,
};

const GENERIC_CAPABILITIES: VideoModelCapabilities = {
  durations: null,
  durationMax: 15,
  allowAutoDuration: true,
  ratios: ['auto', ...GENERIC_RATIOS],
  resolutions: [],
  firstLastFrame: false,
  maxReferenceImages: 4,
  maxReferenceVideos: 4,
  referenceAudio: null,
  watermark: false,
  generateAudio: false,
};

/** 2.5 / 2.0 系列共用的 Ark 内容协议能力骨架。 */
function seedanceCapabilities(overrides: Partial<VideoModelCapabilities> = {}): VideoModelCapabilities {
  return {
    durations: null,
    durationMax: 15,
    allowAutoDuration: true,
    ratios: ['auto', ...ARK_RATIOS],
    resolutions: ['auto', '480p', '720p', '1080p', '4k'],
    firstLastFrame: true,
    maxReferenceImages: 9,
    maxReferenceVideos: 3,
    referenceAudio: SEEDANCE_20_AUDIO_LIMITS,
    watermark: true,
    generateAudio: true,
    ...overrides,
  };
}

/** 把模型名规整成小写标识，去掉空白与多余分隔符。 */
export function normalizeVideoModelId(modelId: unknown): string {
  return String(modelId ?? '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .trim();
}

/** 是否为火山方舟 Seedance 系列模型。 */
export function isSeedanceModel(modelId: unknown): boolean {
  return normalizeVideoModelId(modelId).includes('seedance');
}

export function isSeedance2Model(modelId: unknown): boolean {
  const id = normalizeVideoModelId(modelId);
  return id.includes('seedance-2') || id.includes('seedance2');
}

/**
 * Seedance 版本号（2.5 / 2.0 / 1.0）；用于按版本选择能力。
 *
 * 官方 Model ID 使用 `doubao-seedance-2-5-260628` 形式；第三方中转常用
 * `seedance2.5（满血版）`、`seedance 2.5` 这类别名，因此分隔符允许 `.`、`_`、
 * `-` 和空格，避免把 2.5 误判成 2.0 而只给出 4–15 秒。
 */
export function resolveSeedanceVersion(modelId: unknown): '1.0' | '2.0' | '2.5' | '' {
  const id = normalizeVideoModelId(modelId);
  if (!id.includes('seedance')) return '';
  const match = id.match(/seedance[\s._-]*([12])(?:[\s._-]+([05]))?/);
  if (!match) return '';
  if (match[1] === '1') return '1.0';
  return match[2] === '5' ? '2.5' : '2.0';
}

/**
 * 解析模型能力。未知模型返回保守的通用能力。
 */
export function resolveVideoModelCapabilities(modelId: unknown): VideoModelCapabilities {
  const id = normalizeVideoModelId(modelId);

  if (!isSeedanceModel(id)) {
    return { ...GENERIC_CAPABILITIES, ratios: [...GENERIC_CAPABILITIES.ratios] };
  }

  const version = resolveSeedanceVersion(id);

  if (version === '2.5') {
    if (id.includes('flash')) {
      return seedanceCapabilities({
        durationMax: 30,
        resolutions: ['auto', '480p', '720p'],
        maxReferenceImages: 10,
        maxReferenceVideos: 5,
        referenceAudio: SEEDANCE_25_FLASH_AUDIO_LIMITS,
      });
    }
    return seedanceCapabilities({
      durationMax: 30,
      resolutions: ['auto', '480p', '720p', '1080p', '4k'],
      maxReferenceImages: 30,
      maxReferenceVideos: 10,
      referenceAudio: SEEDANCE_25_AUDIO_LIMITS,
    });
  }

  if (version === '2.0') {
    if (id.includes('fast') || id.includes('mini')) {
      return seedanceCapabilities({
        resolutions: ['auto', '480p', '720p'],
      });
    }
    return seedanceCapabilities();
  }

  if (version === '1.0') {
    const lite = id.includes('lite');
    const proFast = id.includes('pro-fast') || id.includes('profast');
    return {
      durations: [5, 10],
      durationMax: 10,
      allowAutoDuration: false,
      ratios: ['auto', ...ARK_RATIOS],
      resolutions: lite ? ['auto', '480p', '720p'] : proFast ? ['auto', '720p'] : ['auto', '720p', '1080p'],
      firstLastFrame: false,
      maxReferenceImages: 1,
      maxReferenceVideos: 0,
      referenceAudio: null,
      watermark: true,
      generateAudio: false,
    };
  }

  return seedanceCapabilities();
}

/** 允许的视频时长列表（不含 -1 自动）。 */
export function getVideoDurationValues(modelId: unknown): number[] {
  const capabilities = resolveVideoModelCapabilities(modelId);
  if (capabilities.durations) return capabilities.durations;
  return Array.from({ length: Math.max(1, capabilities.durationMax - 3) }, (_, index) => index + 4);
}

/** 模型是否支持指定时长。 */
export function supportsVideoDuration(modelId: unknown, duration: unknown): boolean {
  if (duration === -1 || duration === '-1') return resolveVideoModelCapabilities(modelId).allowAutoDuration;
  const numeric = Number(duration);
  return Number.isInteger(numeric) && getVideoDurationValues(modelId).includes(numeric);
}

/** 模型是否支持指定的画面比例。 */
export function supportsVideoRatio(modelId: unknown, ratio: unknown): boolean {
  const value = String(ratio ?? '');
  return resolveVideoModelCapabilities(modelId).ratios.includes(value);
}

/** 模型是否支持指定分辨率。 */
export function supportsVideoResolution(modelId: unknown, resolution: unknown): boolean {
  const value = String(resolution ?? '');
  return resolveVideoModelCapabilities(modelId).resolutions.includes(value);
}
