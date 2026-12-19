import {
  resolveSeedanceVersion,
  resolveVideoModelCapabilities,
  supportsVideoDuration,
  supportsVideoRatio,
  supportsVideoResolution,
} from '../../../../../src/shared/workflow/video-capabilities.ts';
import { executeVideoGeneration, type VideoResultTask } from '../../../platform/ai/video-service.ts';
import type { resolveRuntimeApiConfig } from '../../helpers/apiConfig.ts';
import type { ProgressCallback, RuntimeApiConfig } from '../types.ts';
import { recordGenerationResult } from './generation-record.ts';

export async function executeVideoMode(
  prompt: string,
  images: unknown[],
  videos: unknown[],
  audios: unknown[],
  nodeData: Record<string, unknown>,
  runtimeConfig: ReturnType<typeof resolveRuntimeApiConfig>,
  apiConfig: RuntimeApiConfig,
  sendProgress: ProgressCallback,
  nodeId: string,
) {
  const model = String(runtimeConfig.model || nodeData.model || 'cogvideox');
  const capabilities = resolveVideoModelCapabilities(model);
  const firstLastFrame = Boolean(nodeData.firstLastFrame) && capabilities.firstLastFrame;
  if (firstLastFrame && images.length < 2) {
    throw new Error('首尾帧模式需要两张图片，请连接首帧和尾帧，或关闭首尾帧模式。');
  }
  const firstFrame = firstLastFrame ? images[0] : undefined;
  const lastFrame = firstLastFrame ? images[1] : undefined;
  const referenceImages = firstLastFrame ? images.slice(2) : images;

  const requestedDuration = Number(nodeData.duration ?? 5);
  const duration = supportsVideoDuration(model, requestedDuration)
    ? requestedDuration
    : (capabilities.durations?.[0] ?? Math.min(5, capabilities.durationMax));
  let aspectRatio = supportsVideoRatio(model, nodeData.ratio) ? String(nodeData.ratio) : 'auto';
  // 官方文档：Seedance-2.5 的单图首帧/首尾帧任务仅支持 ratio=adaptive（混入参考视频/音频时为多模态参考模式）。
  const isSingleFrameTask = !firstLastFrame && images.length === 1 && videos.length === 0 && audios.length === 0;
  if (resolveSeedanceVersion(model) === '2.5' && (firstLastFrame || isSingleFrameTask)) {
    aspectRatio = 'adaptive';
  }
  const resolution = supportsVideoResolution(model, nodeData.videoResolution) ? nodeData.videoResolution : undefined;
  const watermark = capabilities.watermark ? nodeData.watermark : undefined;
  const generateAudio = capabilities.generateAudio ? nodeData.generateAudio : undefined;

  const recordRecovery = (task: VideoResultTask) =>
    apiConfig.recordVideoRecovery?.({
      ...task,
      nodeId,
      model: String(nodeData.model || ''),
      configId: runtimeConfig.configId,
    });
  const vConfig = {
    ...runtimeConfig,
    baseUrl: String(runtimeConfig.baseUrl || ''),
    abortSignal: apiConfig.abortSignal,
    scope: apiConfig.scope,
    // 直接落盘为 /api/outputs/videos/...，彻底避免 150MB 视频转 200MB Base64 字符串和三倍写盘。
    persistGeneratedOutputs: true,
    onTaskSubmitted: recordRecovery,
    onDownloadFailed: recordRecovery,
  };
  if (!vConfig.apiKey) throw new Error('未配置 API Key，请在工作室设置的「连接」中填写。');
  const videoResult = await executeVideoGeneration(
    {
      model,
      prompt,
      reference: referenceImages,
      video: videos.length > 0 ? videos : undefined,
      audio: audios.length > 0 ? audios : undefined,
      duration,
      aspect_ratio: aspectRatio,
      resolution,
      watermark,
      generate_audio: generateAudio,
      first_frame: firstFrame,
      last_frame: lastFrame,
    },
    vConfig,
    sendProgress,
  );
  return recordGenerationResult(
    { result: videoResult.video },
    {
      mode: 'video',
      model,
      prompt,
      duration,
      ratio: aspectRatio,
      ...(resolution && resolution !== 'auto' ? { videoResolution: resolution } : {}),
      ...(watermark !== undefined ? { watermark } : {}),
      ...(generateAudio !== undefined ? { generateAudio } : {}),
      ...(firstLastFrame ? { firstLastFrame: true } : {}),
    },
    [
      ...images.map((url) => ({ url: String(url), kind: 'image' as const })),
      ...videos.map((url) => ({ url: String(url), kind: 'video' as const })),
      ...audios.map((url) => ({ url: String(url), kind: 'audio' as const })),
    ],
    nodeData,
    apiConfig,
  );
}
