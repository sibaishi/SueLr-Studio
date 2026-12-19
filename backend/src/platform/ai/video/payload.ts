import {
  isSeedanceModel,
  resolveVideoModelCapabilities,
  supportsVideoDuration,
  supportsVideoResolution,
  VIDEO_RESOLUTION_VALUES,
} from '../../../../../src/shared/workflow/video-capabilities.ts';
import { ProviderError } from '../../../app/errors/index.ts';
import { isLocalApiMediaUrl, mediaSourceToDataUrl } from '../../media/media-resolver.ts';
import type { RequestScope } from '../../runtime/request-scope.ts';
import { buildDirectProtocolSubmitBody, resolveVideoProtocol, type VideoProtocol } from './protocols.ts';
import { isArkVideoTasksEndpoint } from './response.ts';
import {
  asRecord,
  type JsonRecord,
  type MediaInput,
  type ProgressHandler,
  type VideoAudioInput,
  type VideoGenerationPayload,
  type VideoGenerationRequest,
} from './types.ts';

export function normalizeTextInput(value: unknown): string {
  if (Array.isArray(value)) {
    return value.filter((item) => item !== undefined && item !== null && item !== '').join('\n');
  }
  return String(value || '').trim();
}

export function normalizeMediaArray(value: MediaInput): unknown[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.filter((item) => item !== undefined && item !== null && item !== '');
  }
  return [value];
}

export function summarizeMedia(value: unknown): JsonRecord | null {
  const text = String(value || '');
  const dataMatch = text.match(/^data:([^;]+);base64,(.*)$/s);
  if (dataMatch) {
    return {
      kind: 'data-url',
      mimeType: dataMatch[1],
      base64Length: dataMatch[2].replace(/\s+/g, '').length,
    };
  }
  if (text.startsWith('/api/')) return { kind: 'local-api-url', length: text.length };
  if (/^https?:\/\//i.test(text)) {
    try {
      const parsed = new URL(text);
      return { kind: 'remote-url', host: parsed.host, path: parsed.pathname };
    } catch {
      return { kind: 'remote-url', length: text.length };
    }
  }
  return text ? { kind: 'other', length: text.length } : null;
}

export function summarizeMediaList(value: MediaInput): JsonRecord[] {
  return normalizeMediaArray(value)
    .map(summarizeMedia)
    .filter((item): item is JsonRecord => Boolean(item));
}

function normalizeDuration(value: unknown, model: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const duration = Number(value);
  if (!Number.isFinite(duration) || !Number.isInteger(duration)) {
    throw new ProviderError('VIDEO_PARAM_INVALID', '视频时长 duration 必须为整数秒');
  }
  if (!supportsVideoDuration(model, duration)) {
    const capabilities = resolveVideoModelCapabilities(model);
    const supported = capabilities.durations ? capabilities.durations.join(' / ') : `4 到 ${capabilities.durationMax}`;
    throw new ProviderError(
      'VIDEO_PARAM_UNSUPPORTED',
      `当前模型不支持 ${duration} 秒的视频时长（支持 ${supported}${capabilities.allowAutoDuration ? ' 或自动' : ''}）`,
    );
  }
  return duration;
}

function normalizeVideoResolution(value: unknown, model: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const resolution = String(value).trim().toLowerCase();
  if (resolution === 'auto') return undefined;
  if (
    !(VIDEO_RESOLUTION_VALUES as readonly string[]).includes(resolution) ||
    !supportsVideoResolution(model, resolution)
  ) {
    throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', `当前模型不支持分辨率 ${resolution}`);
  }
  return resolution;
}

function normalizeOptionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new ProviderError('VIDEO_PARAM_INVALID', `${label}必须是布尔值`);
}

const AUDIO_SUBTYPE_TO_FORMAT: Record<string, string> = {
  mpeg: 'mp3',
  mp3: 'mp3',
  wav: 'wav',
  'x-wav': 'wav',
  wave: 'wav',
  ogg: 'ogg',
  flac: 'flac',
  aac: 'aac',
  mp4: 'm4a',
  'x-m4a': 'm4a',
  m4a: 'm4a',
  webm: 'webm',
};

function parseAudioSource(source: string): {
  audioInput: VideoAudioInput;
  part: Record<string, unknown>;
} {
  const dataMatch = source.match(/^data:audio\/([^;]+);base64,(.+)$/is);
  if (dataMatch) {
    const rawSubtype = dataMatch[1].trim().toLowerCase();
    const format = AUDIO_SUBTYPE_TO_FORMAT[rawSubtype] || rawSubtype || 'mp3';
    const data = dataMatch[2].replace(/\s+/g, '');
    const audioInput = { data, format };
    return {
      audioInput,
      part: { type: 'input_audio', input_audio: audioInput },
    };
  }
  if (/^https?:\/\//i.test(source)) {
    return {
      audioInput: source,
      part: { type: 'audio_url', audio_url: { url: source } },
    };
  }
  throw new ProviderError('VIDEO_AUDIO_INVALID', '视频输入音频读取失败，请重新选择音频后再试。');
}

/**
 * 单图且无参考视频/音频时默认作为首帧（不写 role）；
 * 多图或与参考视频/音频混用时，图片必须显式标记为 reference_image，避免违反 Ark 场景互斥。
 */
function shouldUseReferenceImageRole(imageCount: number, videoCount = 0, audioCount = 0): boolean {
  return imageCount > 1 || (imageCount === 1 && (videoCount > 0 || audioCount > 0));
}

export function buildArkVideoContent({
  prompt,
  image_url,
  image_urls,
  video_url,
  video_urls,
  input_audio,
  input_audios,
  first_frame,
  last_frame,
  messages,
}: VideoGenerationRequest): Array<Record<string, unknown>> {
  const hasExplicitMedia = Boolean(
    image_url ||
      image_urls?.length ||
      video_url ||
      video_urls?.length ||
      input_audio ||
      input_audios?.length ||
      first_frame ||
      last_frame,
  );
  if (!hasExplicitMedia && Array.isArray(messages) && messages.length > 0) {
    const content = messages.flatMap((message) => {
      if (Array.isArray(message?.content)) return message.content;
      if (typeof message?.content === 'string' && message.content.trim()) {
        return [{ type: 'text', text: message.content.trim() }];
      }
      return [];
    });
    if (content.length > 0) return content;
  }

  const content: Array<Record<string, unknown>> = [];
  const text = normalizeTextInput(prompt);
  if (text) content.push({ type: 'text', text });

  if (first_frame) {
    content.push({ type: 'image_url', image_url: { url: first_frame }, role: 'first_frame' });
  }
  if (last_frame) {
    content.push({ type: 'image_url', image_url: { url: last_frame }, role: 'last_frame' });
  }

  const images = normalizeMediaArray(image_urls?.length ? image_urls : image_url);
  const videos = normalizeMediaArray(video_urls?.length ? video_urls : video_url);
  const audios = normalizeMediaArray(input_audios?.length ? input_audios : input_audio);
  const imageRole = shouldUseReferenceImageRole(images.length, videos.length, audios.length) ? 'reference_image' : '';

  for (const image of images) {
    content.push({
      type: 'image_url',
      image_url: { url: image },
      ...(imageRole ? { role: imageRole } : {}),
    });
  }
  for (const video of videos) {
    content.push({ type: 'video_url', video_url: { url: video }, role: 'reference_video' });
  }
  for (const audio of audios) {
    if (typeof audio === 'string' && audio.trim()) {
      content.push({
        type: 'audio_url',
        audio_url: { url: audio.trim() },
        role: 'reference_audio',
      });
      continue;
    }
    const audioRecord = asRecord(audio);
    if (typeof audioRecord.data === 'string' && audioRecord.data && typeof audioRecord.format === 'string') {
      content.push({
        type: 'audio_url',
        audio_url: { url: `data:audio/${audioRecord.format};base64,${audioRecord.data}` },
        role: 'reference_audio',
      });
    }
  }

  return content;
}

export async function buildVideoGenerationPayload(
  prompt: string,
  inputs: VideoGenerationRequest,
  scope?: RequestScope,
  sendProgress?: ProgressHandler,
): Promise<VideoGenerationPayload> {
  const parts: Array<Record<string, unknown>> = [];

  if (prompt) {
    parts.push({ type: 'text', text: prompt });
  }

  async function addImage(source: unknown): Promise<string> {
    const url = await mediaSourceToDataUrl(source, { scope });
    if (!url || isLocalApiMediaUrl(url) || !/^(?:data:image\/[^,]+,.|https?:\/\/)/i.test(url)) {
      throw new ProviderError('VIDEO_IMAGE_INVALID', '视频输入图片读取失败，请重新选择图片后再试。');
    }
    parts.push({ type: 'image_url', image_url: { url } });
    return url;
  }

  async function addVideo(source: unknown): Promise<string> {
    const url = await mediaSourceToDataUrl(source, { scope });
    if (!url || isLocalApiMediaUrl(url) || !/^(?:data:video\/[^,]+,.|https?:\/\/)/i.test(url)) {
      throw new ProviderError('VIDEO_INPUT_INVALID', '视频输入参考视频读取失败，请重新选择视频后再试。');
    }
    parts.push({ type: 'video_url', video_url: { url } });
    return url;
  }

  const firstFrame = inputs.first_frame ? await addImage(inputs.first_frame) : undefined;
  const lastFrame = inputs.last_frame ? await addImage(inputs.last_frame) : undefined;
  const images: string[] = [];
  const references = normalizeMediaArray(inputs.reference);
  const sources = references.length
    ? references
    : normalizeMediaArray(inputs.image_urls?.length ? inputs.image_urls : inputs.image_url);
  for (const source of sources) {
    images.push(await addImage(source));
  }

  const videos: string[] = [];
  for (const videoUrl of normalizeMediaArray(inputs.video || inputs.video_url || inputs.video_urls)) {
    videos.push(await addVideo(videoUrl));
  }

  const audios: VideoAudioInput[] = [];
  for (const audioSource of normalizeMediaArray(inputs.audio || inputs.input_audio || inputs.input_audios)) {
    if (audioSource && typeof audioSource === 'object') {
      const record = asRecord(audioSource);
      if (typeof record.data === 'string' && record.data && typeof record.format === 'string') {
        const audioInput = { data: record.data, format: record.format };
        audios.push(audioInput);
        parts.push({ type: 'input_audio', input_audio: audioInput });
        continue;
      }
    }
    const resolved = await mediaSourceToDataUrl(audioSource, { scope });
    if (!resolved || isLocalApiMediaUrl(resolved)) {
      throw new ProviderError('VIDEO_AUDIO_INVALID', '视频输入音频读取失败，请重新选择音频后再试。');
    }
    const { audioInput, part } = parseAudioSource(resolved);
    audios.push(audioInput);
    parts.push(part);
  }

  const imageCount = images.length + Number(Boolean(firstFrame)) + Number(Boolean(lastFrame));
  const frameInfo = lastFrame ? '（首帧、尾帧）' : firstFrame ? '（首帧）' : '';
  sendProgress?.(`已整理输入素材: 图片 ${imageCount}${frameInfo}，视频 ${videos.length}，音频 ${audios.length}`);

  return { parts, images, videos, audios, firstFrame, lastFrame };
}

export function prepareVideoSubmitBody(
  request: VideoGenerationRequest,
  resolvedModelId: string,
  endpoint: string,
  protocolOverride?: VideoProtocol,
): {
  body: JsonRecord;
  mode: 'content' | 'seedance-relay' | 'flat' | Exclude<VideoProtocol, 'ark' | 'relay'>;
  normalizedDuration?: number;
  normalizedResolution?: string;
  normalizedWatermark?: boolean;
  normalizedGenerateAudio?: boolean;
} {
  const {
    prompt,
    duration,
    aspect_ratio,
    resolution,
    watermark,
    generate_audio,
    image_url,
    image_urls,
    video_url,
    video_urls,
    input_audio,
    input_audios,
    first_frame,
    last_frame,
    messages,
  } = request;

  const protocol = protocolOverride || resolveVideoProtocol('', endpoint, resolvedModelId);
  const usesArkVideoTasks = protocol === 'ark' || isArkVideoTasksEndpoint(endpoint);
  const capabilities = resolveVideoModelCapabilities(resolvedModelId);
  const imageInputs = normalizeMediaArray(image_urls?.length ? image_urls : image_url);
  const videoInputs = normalizeMediaArray(video_urls?.length ? video_urls : video_url);
  const audioInputs = normalizeMediaArray(input_audios?.length ? input_audios : input_audio);

  if (imageInputs.length > capabilities.maxReferenceImages) {
    throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', `当前模型最多接收 ${capabilities.maxReferenceImages} 张图片`);
  }
  if (videoInputs.length > capabilities.maxReferenceVideos) {
    throw new ProviderError(
      'VIDEO_PARAM_UNSUPPORTED',
      `当前模型最多接收 ${capabilities.maxReferenceVideos} 个参考视频`,
    );
  }
  if (audioInputs.length > 0) {
    if (!capabilities.referenceAudio) {
      throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', '当前模型不支持参考音频');
    }
    if (audioInputs.length > capabilities.referenceAudio.maxCount) {
      throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', `参考音频最多 ${capabilities.referenceAudio.maxCount} 段`);
    }
  }

  const normalizedDuration = normalizeDuration(duration, resolvedModelId);
  const normalizedResolution = normalizeVideoResolution(resolution, resolvedModelId);
  const normalizedWatermark = normalizeOptionalBoolean(watermark, '水印');
  const normalizedGenerateAudio = normalizeOptionalBoolean(generate_audio, '生成音频');

  if (normalizedWatermark !== undefined && !capabilities.watermark) {
    throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', '当前模型不支持水印开关');
  }
  if (normalizedGenerateAudio !== undefined && !capabilities.generateAudio) {
    throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', '当前模型不支持生成音频');
  }
  if ((first_frame || last_frame) && !capabilities.firstLastFrame) {
    throw new ProviderError('VIDEO_PARAM_UNSUPPORTED', '当前模型不支持首帧/尾帧');
  }
  if (last_frame && !first_frame) {
    throw new ProviderError('VIDEO_PARAM_INVALID', '使用尾帧时需要同时提供首帧');
  }
  // 首帧、首尾帧与全模态参考（参考图/视频/音频）三种场景互斥。
  if ((first_frame || last_frame) && (imageInputs.length > 0 || videoInputs.length > 0 || audioInputs.length > 0)) {
    throw new ProviderError('VIDEO_PARAM_INVALID', '首帧/尾帧不能与参考图、参考视频或参考音频同时使用');
  }

  const optionalVideoParams = {
    ...(normalizedResolution ? { resolution: normalizedResolution } : {}),
    ...(normalizedWatermark !== undefined ? { watermark: normalizedWatermark } : {}),
    ...(normalizedGenerateAudio !== undefined ? { generate_audio: normalizedGenerateAudio } : {}),
  };

  const durationParams = normalizedDuration !== undefined ? { duration: normalizedDuration } : {};
  const ratio = aspect_ratio && aspect_ratio !== 'auto' ? aspect_ratio : undefined;
  const frameInputs = [first_frame, last_frame].filter(Boolean);
  const images = frameInputs.length ? frameInputs : imageInputs;
  const hasAnyMedia = images.length > 0 || videoInputs.length > 0 || audioInputs.length > 0;
  const usesSeedanceRelay =
    isSeedanceModel(resolvedModelId) && /(?:^|\/)v1\/video\/generations\/?(?:[?#]|$)/i.test(endpoint) && hasAnyMedia;
  const media = { image_url, image_urls, video_url, video_urls, input_audio, input_audios, first_frame, last_frame };
  const controls = { ...durationParams, ...(ratio ? { ratio } : {}), ...optionalVideoParams };
  const flatParams = {
    model: resolvedModelId,
    ...(prompt ? { prompt } : {}),
    ...durationParams,
    ...(ratio ? { aspect_ratio: ratio } : {}),
    ...optionalVideoParams,
  };

  if (usesArkVideoTasks) {
    return {
      body: { model: resolvedModelId, content: buildArkVideoContent({ prompt, ...media, messages }), ...controls },
      mode: 'content',
      normalizedDuration,
      normalizedResolution,
      normalizedWatermark,
      normalizedGenerateAudio,
    };
  }

  if (protocol !== 'relay') {
    const directBody = buildDirectProtocolSubmitBody({
      protocol,
      model: resolvedModelId,
      prompt: normalizeTextInput(prompt),
      duration: normalizedDuration,
      ratio,
      resolution: normalizedResolution,
      watermark: normalizedWatermark,
      generateAudio: normalizedGenerateAudio,
      images: imageInputs.map((item) => String(item)),
      videos: videoInputs.map((item) => String(item)),
      audios: audioInputs as VideoAudioInput[],
      firstFrame: first_frame ? String(first_frame) : undefined,
      lastFrame: last_frame ? String(last_frame) : undefined,
    });
    return {
      body: directBody,
      mode: protocol,
      normalizedDuration,
      normalizedResolution,
      normalizedWatermark,
      normalizedGenerateAudio,
    };
  }

  if (usesSeedanceRelay) {
    // New API reads images, then its Doubao adapter uses metadata.content for explicit media roles.
    // The prompt is appended by the adapter. Don't repeat it or attach a third copy via messages.
    return {
      body: {
        ...flatParams,
        ...(images.length > 0 ? { images } : {}),
        metadata: { ...controls, content: buildArkVideoContent(media) },
      },
      mode: 'seedance-relay',
      normalizedDuration,
      normalizedResolution,
      normalizedWatermark,
      normalizedGenerateAudio,
    };
  }

  return {
    body: {
      ...flatParams,
      ...(image_url ? { image_url } : {}),
      ...(image_urls?.length ? { image_urls } : {}),
      ...(video_url ? { video_url } : {}),
      ...(video_urls?.length ? { video_urls } : {}),
      ...(input_audio ? { input_audio } : {}),
      ...(input_audios?.length ? { input_audios } : {}),
      ...(first_frame ? { first_frame } : {}),
      ...(last_frame ? { last_frame } : {}),
      ...(!hasAnyMedia && messages?.length ? { messages } : {}),
    },
    mode: 'flat',
    normalizedDuration,
    normalizedResolution,
    normalizedWatermark,
    normalizedGenerateAudio,
  };
}
