import { resolveVideoModelFamily } from '../../../../../src/shared/workflow/video-capabilities.ts';
import { ARK_VIDEO_TASKS_ENDPOINT, type JsonRecord, type VideoProviderConfig } from './types.ts';

export type VideoProtocol =
  'ark' | 'kling' | 'dashscope' | 'openai-sora' | 'gemini-veo' | 'runway' | 'vidu' | 'minimax' | 'relay';

function safeHostname(rawUrl: unknown): string {
  const value = String(rawUrl || '').trim();
  if (!value) return '';
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isVolcengineArkRuntime(baseUrl: unknown): boolean {
  const value = String(baseUrl || '').toLowerCase();
  if (!value) return false;
  if (value.includes('/contents/generations/tasks')) return true;
  if (value.includes('volces.com')) return true;
  const host = safeHostname(value);
  return host.startsWith('ark.') || host.includes('.ark.');
}

export function isArkVideoTasksEndpoint(endpoint: unknown): boolean {
  return String(endpoint || '')
    .toLowerCase()
    .includes('/contents/generations/tasks');
}

export function resolveVideoProtocol(baseUrl: unknown, endpoint?: unknown, modelId?: unknown): VideoProtocol {
  const ep = String(endpoint || '').toLowerCase();
  const host = safeHostname(baseUrl);
  const family = resolveVideoModelFamily(modelId);

  if (isArkVideoTasksEndpoint(ep) || isVolcengineArkRuntime(baseUrl)) return 'ark';
  if (ep.includes('/services/aigc/video-generation') || host.includes('dashscope.aliyuncs.com')) return 'dashscope';
  if (ep.includes(':predictlongrunning') || host.includes('generativelanguage.googleapis.com')) return 'gemini-veo';
  if (ep.includes('/videos/text2video') || ep.includes('/videos/image2video') || host.includes('klingai.com')) {
    return 'kling';
  }
  if (ep.includes('/ent/v2/') || host.includes('api.vidu.')) return 'vidu';
  if (ep.includes('/image_to_video') || ep.includes('/text_to_video') || host.includes('runwayml.com')) {
    return 'runway';
  }
  if (ep.includes('/video_generation') || host.includes('minimax.chat') || host.includes('minimaxi.com')) {
    return 'minimax';
  }
  if (/(?:^|\/)v1\/videos\/?(?:[?#]|$)/i.test(ep) || (host === 'api.openai.com' && family === 'sora')) {
    return 'openai-sora';
  }
  return 'relay';
}

export function resolveProtocolSubmitEndpoint(options: {
  protocol: VideoProtocol;
  baseUrl: unknown;
  providerConfig?: VideoProviderConfig;
  explicitEndpoint?: unknown;
  modelId?: string;
  hasImages?: boolean;
  hasFirstLastFrame?: boolean;
  hasReferenceImages?: boolean;
}): string {
  const {
    protocol,
    baseUrl,
    providerConfig,
    explicitEndpoint,
    modelId,
    hasImages,
    hasFirstLastFrame,
    hasReferenceImages,
  } = options;
  const custom = String(explicitEndpoint || '').trim();
  const configured = String(providerConfig?.videoEndpoint || '').trim();

  if (protocol === 'ark') {
    return isArkVideoTasksEndpoint(custom) ? custom : ARK_VIDEO_TASKS_ENDPOINT;
  }
  if (custom) return custom;
  if (configured) return configured;

  if (protocol === 'kling') {
    return hasImages || hasFirstLastFrame ? '/v1/videos/image2video' : '/v1/videos/text2video';
  }
  if (protocol === 'dashscope') {
    return hasFirstLastFrame
      ? '/api/v1/services/aigc/image2video/video-synthesis'
      : '/api/v1/services/aigc/video-generation/video-synthesis';
  }
  if (protocol === 'openai-sora') {
    return '/v1/videos';
  }
  if (protocol === 'gemini-veo') {
    const cleanModel = String(modelId || 'veo-3.0-generate-001').replace(/^models\//, '');
    return `/v1beta/models/${encodeURIComponent(cleanModel)}:predictLongRunning`;
  }
  if (protocol === 'runway') {
    return hasImages || hasFirstLastFrame ? '/v1/image_to_video' : '/v1/text_to_video';
  }
  if (protocol === 'vidu') {
    if (hasFirstLastFrame) return '/ent/v2/start-end2video';
    if (hasReferenceImages) return '/ent/v2/reference2video';
    return hasImages ? '/ent/v2/img2video' : '/ent/v2/text2video';
  }
  if (protocol === 'minimax') {
    return '/v1/video_generation';
  }

  return isVolcengineArkRuntime(baseUrl) ? ARK_VIDEO_TASKS_ENDPOINT : '/v1/video/generations';
}

export function resolveProtocolPollEndpoint(protocol: VideoProtocol, submitEndpoint: string, taskId: string): string {
  const encodedId = encodeURIComponent(taskId);
  if (protocol === 'dashscope') {
    return `/api/v1/tasks/${encodedId}`;
  }
  if (protocol === 'runway') {
    return `/v1/tasks/${encodedId}`;
  }
  if (protocol === 'vidu') {
    return `/ent/v2/tasks/${encodedId}/creations`;
  }
  if (protocol === 'minimax') {
    return `/v1/query/video_generation?task_id=${encodedId}`;
  }
  if (protocol === 'gemini-veo') {
    const trimmed = taskId.replace(/^\/+/, '');
    return trimmed.startsWith('v1beta/') || trimmed.startsWith('v1/') ? `/${trimmed}` : `/v1beta/${trimmed}`;
  }
  const cleanSubmit = submitEndpoint.replace(/\/+$/, '');
  return `${cleanSubmit}/${encodedId}`;
}

export function buildProtocolExtraHeaders(protocol: VideoProtocol, apiKey?: string): Record<string, string> {
  if (protocol === 'dashscope') {
    return { 'X-DashScope-Async': 'enable' };
  }
  if (protocol === 'runway') {
    return { 'X-Runway-Version': '2024-11-06' };
  }
  if (protocol === 'gemini-veo' && apiKey) {
    return { 'x-goog-api-key': apiKey };
  }
  return {};
}

export function buildProtocolDownloadHeaders(
  protocol: VideoProtocol,
  apiKey: string | undefined,
  videoUrl: string,
  baseUrl: string,
): Record<string, string> | undefined {
  if (!apiKey) return undefined;
  if (protocol !== 'openai-sora' && protocol !== 'gemini-veo') return undefined;
  try {
    const targetOrigin = new URL(videoUrl).origin;
    const providerOrigin = new URL(baseUrl).origin;
    if (targetOrigin !== providerOrigin) return undefined;
  } catch {
    return undefined;
  }
  if (protocol === 'gemini-veo') {
    return { 'x-goog-api-key': apiKey };
  }
  return { Authorization: `Bearer ${apiKey}` };
}

export function resolveSoraSize(ratio?: string, resolution?: string): string {
  const high = resolution === '1080p' || resolution === '4k';
  if (ratio === '9:16') return high ? '1024x1792' : '720x1280';
  if (ratio === '1:1') return '1024x1024';
  if (ratio === '16:9' || !ratio || ratio === 'auto') return high ? '1792x1024' : '1280x720';
  return '1280x720';
}

export function resolveDashScopeSize(ratio?: string, resolution?: string): string | undefined {
  const res = String(resolution || '').toLowerCase();
  if (res === '1080p') {
    if (ratio === '9:16') return '1080*1920';
    if (ratio === '1:1') return '1440*1440';
    if (ratio === '4:3') return '1632*1248';
    if (ratio === '3:4') return '1248*1632';
    return '1920*1080';
  }
  if (res === '480p') {
    if (ratio === '9:16') return '480*832';
    if (ratio === '1:1') return '624*624';
    return '832*480';
  }
  if (ratio === '9:16') return '720*1280';
  if (ratio === '1:1') return '960*960';
  if (ratio === '4:3') return '1088*832';
  if (ratio === '3:4') return '832*1088';
  if (ratio === '16:9' || res === '720p') return '1280*720';
  return undefined;
}

export function resolveRunwayRatio(ratio?: string): string | undefined {
  if (ratio === '16:9') return '1280:720';
  if (ratio === '9:16') return '720:1280';
  if (ratio === '1:1') return '960:960';
  if (ratio === '4:3') return '1104:832';
  if (ratio === '3:4') return '832:1104';
  if (ratio === '21:9') return '1584:672';
  return undefined;
}

function stripDataUrlPrefix(value: string): string {
  const match = value.match(/^data:[^;]+;base64,(.*)$/s);
  return match ? match[1] : value;
}

function parseDataUrlParts(value: string): { mimeType: string; data: string } | null {
  const match = value.match(/^data:([^;]+);base64,(.*)$/s);
  if (!match) return null;
  return { mimeType: match[1].toLowerCase(), data: match[2] };
}

export function buildDirectProtocolSubmitBody(options: {
  protocol: Exclude<VideoProtocol, 'ark' | 'relay'>;
  model: string;
  prompt: string;
  duration?: number;
  ratio?: string;
  resolution?: string;
  watermark?: boolean;
  generateAudio?: boolean;
  images: string[];
  videos: string[];
  audios: Array<string | { data: string; format: string }>;
  firstFrame?: string;
  lastFrame?: string;
}): JsonRecord {
  const {
    protocol,
    model,
    prompt,
    duration,
    ratio,
    resolution,
    watermark,
    generateAudio,
    images,
    audios,
    firstFrame,
    lastFrame,
  } = options;

  const primaryImage = firstFrame || images[0];
  const secondaryImage = lastFrame || (firstFrame ? undefined : images[1]);
  const primaryAudioUrl =
    typeof audios[0] === 'string'
      ? audios[0]
      : audios[0]?.data
        ? `data:audio/${audios[0].format || 'mp3'};base64,${audios[0].data}`
        : undefined;

  if (protocol === 'kling') {
    const mode = resolution === '1080p' || resolution === '4k' ? 'pro' : 'std';
    return {
      model_name: model,
      ...(prompt ? { prompt } : {}),
      ...(duration ? { duration: String(duration) } : {}),
      ...(ratio ? { aspect_ratio: ratio } : {}),
      mode,
      ...(primaryImage ? { image: stripDataUrlPrefix(primaryImage) } : {}),
      ...(secondaryImage ? { image_tail: stripDataUrlPrefix(secondaryImage) } : {}),
      ...(generateAudio !== undefined ? { sound: generateAudio ? 'on' : 'off' } : {}),
    };
  }

  if (protocol === 'dashscope') {
    const size = resolveDashScopeSize(ratio, resolution);
    const input: JsonRecord = {
      ...(prompt ? { prompt } : {}),
      ...(firstFrame ? { first_frame_url: firstFrame } : primaryImage ? { img_url: primaryImage } : {}),
      ...(lastFrame ? { last_frame_url: lastFrame } : {}),
      ...(primaryAudioUrl ? { audio_url: primaryAudioUrl } : {}),
    };
    const parameters: JsonRecord = {
      ...(size ? { size } : {}),
      ...(resolution ? { resolution: resolution.toUpperCase() } : {}),
      ...(duration ? { duration } : {}),
      ...(watermark !== undefined ? { watermark } : {}),
      ...(generateAudio !== undefined ? { audio: generateAudio } : {}),
    };
    return { model, input, parameters };
  }

  if (protocol === 'openai-sora') {
    return {
      model,
      ...(prompt ? { prompt } : {}),
      ...(duration ? { seconds: String(duration) } : {}),
      size: resolveSoraSize(ratio, resolution),
    };
  }

  if (protocol === 'gemini-veo') {
    const instance: JsonRecord = { ...(prompt ? { prompt } : {}) };
    if (primaryImage) {
      const parsed = parseDataUrlParts(primaryImage);
      instance.image = parsed
        ? { bytesBase64Encoded: parsed.data, mimeType: parsed.mimeType }
        : { gcsUri: primaryImage };
    }
    if (secondaryImage) {
      const parsed = parseDataUrlParts(secondaryImage);
      instance.lastFrame = parsed
        ? { bytesBase64Encoded: parsed.data, mimeType: parsed.mimeType }
        : { gcsUri: secondaryImage };
    }
    const parameters: JsonRecord = {
      ...(ratio ? { aspectRatio: ratio } : {}),
      ...(duration ? { durationSeconds: duration } : {}),
      ...(resolution ? { resolution } : {}),
      ...(generateAudio !== undefined ? { generateAudio } : {}),
    };
    return { instances: [instance], parameters };
  }

  if (protocol === 'runway') {
    const runwayRatio = resolveRunwayRatio(ratio);
    return {
      model,
      ...(prompt ? { promptText: prompt } : {}),
      ...(primaryImage ? { promptImage: primaryImage } : {}),
      ...(duration ? { duration } : {}),
      ...(runwayRatio ? { ratio: runwayRatio } : {}),
    };
  }

  if (protocol === 'vidu') {
    const viduImages = [firstFrame, lastFrame].filter((item): item is string => Boolean(item));
    const finalImages = viduImages.length > 0 ? viduImages : images;
    return {
      model,
      ...(prompt ? { prompt } : {}),
      ...(finalImages.length > 0 ? { images: finalImages } : {}),
      ...(duration ? { duration } : {}),
      ...(ratio ? { aspect_ratio: ratio } : {}),
      ...(resolution ? { resolution } : {}),
      ...(generateAudio !== undefined ? { audio: generateAudio } : {}),
    };
  }

  // minimax
  return {
    model,
    ...(prompt ? { prompt } : {}),
    ...(primaryImage ? { first_frame_image: primaryImage } : {}),
    ...(secondaryImage ? { last_frame_image: secondaryImage } : {}),
    ...(duration ? { duration } : {}),
    ...(resolution ? { resolution: resolution.toUpperCase() } : {}),
  };
}
