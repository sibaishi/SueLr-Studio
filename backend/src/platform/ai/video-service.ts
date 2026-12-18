import { ProviderError } from '../../app/errors/index.ts';
import { createLogger } from '../logging/logger.ts';
import { getProviderAdapter } from '../providers/index.ts';
import { formatVideoProviderStatus } from '../providers/provider-http.ts';
import { waitForAsyncTask } from './async-task-runner.ts';
import { resolveModelRuntime } from './runtime-config.ts';
import {
  downloadRemoteVideo,
  saveGeneratedVideoDataUrl,
  saveVideoPayload,
  videoPayloadToDataUrl,
  writeGeneratedVideoFile,
} from './video/download.ts';
import {
  buildVideoGenerationPayload,
  normalizeTextInput,
  prepareVideoSubmitBody,
  summarizeMedia,
  summarizeMediaList,
} from './video/payload.ts';
import {
  extractVideoTaskError,
  extractVideoTaskId,
  extractVideoTaskStatus,
  extractVideoUrl,
  isArkVideoTasksEndpoint,
  normalizeVideoTaskStatus,
  resolveVideoResultUrl,
  resolveVideoTasksEndpoint,
} from './video/response.ts';
import {
  asRecord,
  getNestedRecord,
  getString,
  type PollVideoTaskRequest,
  type ProgressHandler,
  type SubmitVideoGenerationRequest,
  type VideoGenerationRequest,
  type VideoPayload,
  type VideoResultTask,
  type VideoRuntimeConfig,
  type VideoTask,
  type WaitForVideoTaskRequest,
} from './video/types.ts';

export type { VideoResultTask };

const logger = createLogger({ module: 'video-service' });

export async function submitVideoGeneration(request: SubmitVideoGenerationRequest): Promise<VideoTask> {
  const {
    apiKey,
    baseUrl,
    providerConfig,
    projectModels,
    model,
    prompt,
    aspect_ratio,
    image_url,
    image_urls,
    video_url,
    video_urls,
    input_audio,
    input_audios,
    first_frame,
    last_frame,
    messages,
    signal,
    sendProgress,
  } = request;

  if (!apiKey) {
    throw new Error('Missing API Key');
  }
  if (!model) {
    throw new Error('缺少视频模型 model');
  }
  if (
    !normalizeTextInput(prompt) &&
    !(
      image_url ||
      image_urls?.length ||
      video_url ||
      video_urls?.length ||
      input_audio ||
      input_audios?.length ||
      first_frame ||
      last_frame ||
      messages?.length
    )
  ) {
    throw new Error('缺少视频生成输入');
  }

  const runtimeConfig = { apiKey, baseUrl, providerConfig, projectModels };
  const adapter = getProviderAdapter();
  const resolved = resolveModelRuntime(runtimeConfig, model, { expectedType: 'video', purpose: 'video' });
  const resolvedModelId = resolved.model?.modelId || model;
  const endpoint = resolveVideoTasksEndpoint(baseUrl, providerConfig, resolved.endpoint);
  const { body, mode, normalizedDuration, normalizedResolution, normalizedWatermark, normalizedGenerateAudio } =
    prepareVideoSubmitBody(request, resolvedModelId, endpoint);

  sendProgress?.(`调用视频生成接口: ${endpoint}; model=${resolvedModelId}`);
  logger.info('video generation request prepared', {
    endpoint,
    model: resolvedModelId,
    mode,
    promptLength: normalizeTextInput(prompt).length,
    duration: normalizedDuration,
    aspectRatio: aspect_ratio || '',
    resolution: normalizedResolution || '',
    watermark: normalizedWatermark,
    generateAudio: normalizedGenerateAudio,
    firstFrame: summarizeMedia(first_frame),
    lastFrame: summarizeMedia(last_frame),
    imageUrl: summarizeMedia(image_url),
    imageUrls: summarizeMediaList(image_urls),
    videoUrl: summarizeMedia(video_url),
    videoUrls: summarizeMediaList(video_urls),
    inputAudio: summarizeMedia(input_audio),
    inputAudios: summarizeMediaList(input_audios),
    messagesCount: Array.isArray(body.messages) ? body.messages.length : 0,
  });

  const response = await adapter.jsonRequest({
    apiKey,
    providerConfig,
    baseUrl,
    endpoint,
    method: 'POST',
    signal,
    errorCode: 'VIDEO_SUBMIT_FAILED',
    body,
  });

  const data = await response.json().catch(() => ({}));
  const dataRecord = asRecord(data);
  const dataError = asRecord(dataRecord.error);
  if (!response.ok) {
    throw new ProviderError(
      'VIDEO_SUBMIT_FAILED',
      getString(dataError.message) || getString(dataRecord.message) || 'VIDEO_SUBMIT_FAILED',
    );
  }

  const videoUrl = extractVideoUrl(data);
  const status = normalizeVideoTaskStatus(extractVideoTaskStatus(data));
  if (status === 'failed' || status === 'cancelled') {
    throw new ProviderError('VIDEO_SUBMIT_FAILED', '供应商未能完成视频生成');
  }
  if (videoUrl && status !== 'queued' && status !== 'processing') {
    return {
      mode: 'sync',
      videoUrl: resolveVideoResultUrl(videoUrl, response.url || adapter.buildEndpoint(baseUrl, endpoint)),
      raw: data,
    };
  }

  const taskId = extractVideoTaskId(data);
  if (taskId) {
    sendProgress?.(`视频生成任务已提交: taskId=${taskId}; endpoint=${endpoint}`);
    return { mode: 'poll', taskId, endpoint, raw: data };
  }

  throw new ProviderError('VIDEO_RESULT_INVALID', '供应商响应缺少任务 ID 和可用的视频地址');
}

async function fetchVideoTask({
  baseUrl,
  apiKey,
  providerConfig,
  taskId,
  endpoint: taskEndpoint,
  signal,
}: PollVideoTaskRequest): Promise<{ data: unknown; requestUrl: string }> {
  const endpoint = resolveVideoTasksEndpoint(baseUrl, providerConfig, taskEndpoint || providerConfig?.videoEndpoint);
  const adapter = getProviderAdapter();
  const pollEndpoint = `${endpoint}/${encodeURIComponent(taskId)}`;
  const response = await adapter.rawRequest({
    apiKey,
    providerConfig,
    baseUrl,
    endpoint: pollEndpoint,
    signal,
    errorCode: 'VIDEO_STATUS_FAILED',
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new ProviderError('VIDEO_STATUS_FAILED', formatVideoProviderStatus(response.status, 'poll'));
  }

  return {
    data: await response.json().catch(() => ({})),
    requestUrl: response.url || adapter.buildEndpoint(baseUrl, pollEndpoint),
  };
}

async function refreshVideoResultUrl(request: PollVideoTaskRequest) {
  const { data, requestUrl } = await fetchVideoTask(request);
  const url = extractVideoUrl(data);
  if (!url || normalizeVideoTaskStatus(extractVideoTaskStatus(data), true) !== 'completed') {
    throw new ProviderError('VIDEO_RESULT_UNAVAILABLE', '供应商暂未返回可取回的视频。');
  }
  return resolveVideoResultUrl(url, requestUrl);
}

export async function recoverVideoResult(request: PollVideoTaskRequest) {
  const url = await refreshVideoResultUrl(request);
  if (url.startsWith('data:')) {
    const output = await saveGeneratedVideoDataUrl(url, request.scope);
    if (!output) throw new ProviderError('VIDEO_RESULT_INVALID', '视频文件无法保存。');
    return output;
  }
  const payload = await downloadRemoteVideo(url, request.signal);
  return writeGeneratedVideoFile(payload.buffer, payload.mimeType, request.scope);
}

export async function pollVideoTask(request: PollVideoTaskRequest): Promise<unknown> {
  return (await fetchVideoTask(request)).data;
}

/** 用户手动停止后，尽力通知供应商取消仍在排队的任务；失败不影响本地停止。 */
async function cancelVideoTask(request: PollVideoTaskRequest): Promise<void> {
  const endpoint = resolveVideoTasksEndpoint(request.baseUrl, request.providerConfig, request.endpoint);
  if (!isArkVideoTasksEndpoint(endpoint)) return;
  const adapter = getProviderAdapter();
  const response = await adapter.rawRequest({
    apiKey: request.apiKey,
    providerConfig: request.providerConfig,
    baseUrl: request.baseUrl,
    endpoint: `${endpoint}/${encodeURIComponent(request.taskId)}`,
    method: 'DELETE',
    signal: AbortSignal.timeout(5_000),
    errorCode: 'VIDEO_CANCEL_FAILED',
  });
  await response.body?.cancel();
}

export async function waitForVideoTask({
  baseUrl,
  apiKey,
  providerConfig,
  taskId,
  endpoint,
  signal,
  sendProgress,
}: WaitForVideoTaskRequest): Promise<string> {
  const maxAttempts = 240;
  const intervalMs = 5000;
  const timeoutMinutes = Math.round((maxAttempts * intervalMs) / 60_000);
  return waitForAsyncTask({
    poll: () => fetchVideoTask({ baseUrl, apiKey, providerConfig, taskId, endpoint, signal }),
    inspect: ({ data, requestUrl }) => {
      const videoUrl = extractVideoUrl(data);
      const rawStatus = extractVideoTaskStatus(data);
      const dataRecord = asRecord(data);
      const status = normalizeVideoTaskStatus(
        rawStatus,
        Boolean(videoUrl),
        Boolean(dataRecord.error || getNestedRecord(data, 'data').error),
      );

      if (status === 'completed') {
        return videoUrl
          ? ({ state: 'completed', result: resolveVideoResultUrl(videoUrl, requestUrl) } as const)
          : ({ state: 'failed', error: '视频生成完成，但供应商未返回可用的视频地址' } as const);
      }

      if (status === 'failed' || status === 'cancelled') {
        const normalizedError = extractVideoTaskError(data) || '视频生成失败';
        return { state: 'failed', error: `视频生成失败: ${normalizedError}` } as const;
      }

      const progress = dataRecord.progress || getNestedRecord(data, 'data').progress;
      return {
        state: 'pending',
        ...(typeof progress === 'number' ? { progress } : {}),
      } as const;
    },
    signal,
    intervalMs,
    maxAttempts,
    abortMessage: '工作流已手动停止',
    timeoutMessage: `视频生成超时(超过 ${timeoutMinutes} 分钟)`,
    onAttempt: (attempt) => sendProgress?.(`正在等待视频生成... (${Math.round((attempt * intervalMs) / 1000)}s)`),
    onProgress: (progress) =>
      sendProgress?.(`视频生成进度: ${Math.min(100, Math.round(progress <= 1 ? progress * 100 : progress))}%`),
    shouldRetryError: (error) => !(error instanceof ProviderError && error.code === 'VIDEO_RESULT_INVALID'),
  });
}

export async function executeVideoGeneration(
  request: VideoGenerationRequest,
  runtimeConfig: VideoRuntimeConfig,
  sendProgress?: ProgressHandler,
): Promise<{ video: string }> {
  const { apiKey, baseUrl, providerConfig, projectModels, abortSignal } = runtimeConfig;
  const shouldPersistGeneratedOutputs = runtimeConfig.persistGeneratedOutputs !== false;
  const prompt = normalizeTextInput(request.prompt);
  if (!prompt) {
    throw new Error('Missing video prompt');
  }

  sendProgress?.('正在处理输入素材...');
  const payload = await buildVideoGenerationPayload(prompt, request, runtimeConfig.scope, sendProgress);

  const task = await submitVideoGeneration({
    apiKey,
    baseUrl,
    providerConfig,
    projectModels,
    model: request.model,
    prompt,
    duration: request.duration || 5,
    aspect_ratio: request.aspect_ratio || 'auto',
    resolution: request.resolution,
    watermark: request.watermark,
    generate_audio: request.generate_audio,
    image_url: payload.images[0] || null,
    image_urls: payload.images,
    video_url: payload.videos[0] || null,
    video_urls: payload.videos,
    input_audio: payload.audios[0] || null,
    input_audios: payload.audios,
    first_frame: payload.firstFrame || null,
    last_frame: payload.lastFrame || null,
    messages:
      payload.parts.length > 0
        ? [
            {
              role: 'user',
              content:
                payload.parts.length === 1 && payload.parts[0].type === 'text' ? payload.parts[0].text : payload.parts,
            },
          ]
        : [],
    signal: abortSignal,
    sendProgress,
  });

  const pollRequest =
    task.mode === 'poll'
      ? { baseUrl, apiKey, providerConfig, taskId: task.taskId, endpoint: task.endpoint, signal: abortSignal }
      : null;
  let videoUrl: string;
  try {
    videoUrl =
      task.mode === 'sync'
        ? task.videoUrl
        : await waitForVideoTask({
            baseUrl,
            apiKey,
            providerConfig,
            taskId: task.taskId,
            endpoint: task.endpoint,
            signal: abortSignal,
            sendProgress,
          });
  } catch (error) {
    if (task.mode === 'poll' && abortSignal?.aborted) {
      await cancelVideoTask({ baseUrl, apiKey, providerConfig, taskId: task.taskId, endpoint: task.endpoint }).catch(
        () => undefined,
      );
    }
    throw error;
  }
  const download = async (url: string): Promise<VideoPayload> =>
    url.startsWith('data:') ? { dataUrl: url } : downloadRemoteVideo(url, abortSignal);

  sendProgress?.(shouldPersistGeneratedOutputs ? '正在下载并保存视频...' : '正在下载视频...');
  let videoPayload: VideoPayload;
  try {
    videoPayload = await download(videoUrl);
  } catch (error) {
    abortSignal?.throwIfAborted();
    if (!(error instanceof ProviderError) || error.code !== 'VIDEO_DOWNLOAD_FAILED') throw error;
    const status = Number(asRecord(error.details).upstreamStatus);
    const expired = [401, 403, 404, 410].includes(status);
    // 网络类失败已由 downloadRemoteVideo 内部重试过；这里只处理 HTTP 状态类重试，
    // 免得多层重试把一次失败放大成四次请求。
    const transientStatus = status === 408 || status === 429 || status >= 500;
    if (!(transientStatus || (expired && pollRequest))) throw error;
    sendProgress?.('视频已生成，正在重试取回结果...');
    let retryUrl = videoUrl;
    try {
      if (pollRequest && expired) retryUrl = await refreshVideoResultUrl(pollRequest);
      videoPayload = await download(retryUrl);
    } catch (retryError) {
      abortSignal?.throwIfAborted();
      if (pollRequest) {
        const { taskId, endpoint } = pollRequest;
        runtimeConfig.onDownloadFailed?.({ taskId, endpoint, baseUrl });
      }
      throw retryError;
    }
  }
  return {
    video: shouldPersistGeneratedOutputs
      ? await saveVideoPayload(videoPayload, runtimeConfig.scope)
      : videoPayloadToDataUrl(videoPayload),
  };
}
