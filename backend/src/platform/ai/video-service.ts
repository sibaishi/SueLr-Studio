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
  normalizeMediaArray,
  normalizeTextInput,
  prepareVideoSubmitBody,
  summarizeMedia,
  summarizeMediaList,
} from './video/payload.ts';
import {
  buildProtocolDownloadHeaders,
  buildProtocolExtraHeaders,
  isArkVideoTasksEndpoint,
  resolveProtocolPollEndpoint,
  resolveProtocolSubmitEndpoint,
  resolveVideoProtocol,
  type VideoProtocol,
} from './video/protocols.ts';
import {
  extractVideoFileId,
  extractVideoTaskError,
  extractVideoTaskId,
  extractVideoTaskStatus,
  extractVideoUrl,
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
  REMOTE_VIDEO_POLL_TIMEOUT_MS,
  REMOTE_VIDEO_SUBMIT_TIMEOUT_MS,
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

function combineTimeoutSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function isFatalPollHttpError(error: unknown): boolean {
  if (!(error instanceof ProviderError)) return false;
  if (error.code === 'VIDEO_RESULT_INVALID') return true;
  if (error.code === 'VIDEO_STATUS_FAILED') {
    const status = Number(asRecord(error.details).upstreamStatus);
    if ([400, 401, 403, 404, 422].includes(status)) return true;
  }
  return false;
}

function buildSoraMultipartBody(body: Record<string, unknown>, referenceImage: string): FormData | null {
  const match = referenceImage.match(/^data:(image\/[^;]+);base64,(.*)$/s);
  if (!match) return null;
  const form = new FormData();
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined && value !== null && value !== '') {
      form.append(key, String(value));
    }
  }
  const mimeType = match[1].toLowerCase();
  const ext = mimeType.split('/')[1] || 'png';
  const bytes = Buffer.from(match[2], 'base64');
  form.append('input_reference', new Blob([bytes], { type: mimeType }), `reference.${ext}`);
  return form;
}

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
    throw new Error('未配置 API 密钥');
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
  const customEndpoint =
    resolved.model && 'endpointMode' in resolved.model && resolved.model.endpointMode === 'custom'
      ? resolved.endpoint
      : undefined;
  const imageInputs = normalizeMediaArray(image_urls?.length ? image_urls : image_url);
  const hasFirstLastFrame = Boolean(first_frame || last_frame);
  const protocol = resolveVideoProtocol(baseUrl, customEndpoint || providerConfig?.videoEndpoint, resolvedModelId);
  const endpoint = resolveProtocolSubmitEndpoint({
    protocol,
    baseUrl,
    providerConfig,
    explicitEndpoint: customEndpoint,
    modelId: resolvedModelId,
    hasImages: imageInputs.length > 0,
    hasFirstLastFrame,
    hasReferenceImages: imageInputs.length > 1,
  });
  const { body, mode, normalizedDuration, normalizedResolution, normalizedWatermark, normalizedGenerateAudio } =
    prepareVideoSubmitBody(request, resolvedModelId, endpoint, protocol);
  const extraHeaders = buildProtocolExtraHeaders(protocol, apiKey);

  sendProgress?.(`调用视频生成接口: ${endpoint}; model=${resolvedModelId}`, { nodeProgress: { phase: 'submitting' } });
  logger.info('video generation request prepared', {
    endpoint,
    protocol,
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

  const submitSignal = combineTimeoutSignal(signal, REMOTE_VIDEO_SUBMIT_TIMEOUT_MS);
  const primaryImage = first_frame ? String(first_frame) : imageInputs[0] ? String(imageInputs[0]) : '';
  const multipartBody = protocol === 'openai-sora' && primaryImage ? buildSoraMultipartBody(body, primaryImage) : null;

  const response = multipartBody
    ? await adapter.rawRequest({
        apiKey,
        providerConfig,
        baseUrl,
        endpoint,
        method: 'POST',
        body: multipartBody,
        headers: extraHeaders,
        signal: submitSignal,
        errorCode: 'VIDEO_SUBMIT_FAILED',
      })
    : await adapter.jsonRequest({
        apiKey,
        providerConfig,
        baseUrl,
        endpoint,
        method: 'POST',
        headers: extraHeaders,
        signal: submitSignal,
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
    throw new ProviderError('VIDEO_SUBMIT_FAILED', extractVideoTaskError(data) || '供应商未能完成视频生成');
  }
  if (videoUrl && status !== 'queued' && status !== 'processing') {
    return {
      mode: 'sync',
      videoUrl: resolveVideoResultUrl(videoUrl, response.url || adapter.buildEndpoint(baseUrl, endpoint)),
      protocol,
      raw: data,
    };
  }

  const taskId = extractVideoTaskId(data);
  if (taskId) {
    sendProgress?.(`视频生成任务已提交: taskId=${taskId}; endpoint=${endpoint}`);
    return { mode: 'poll', taskId, endpoint, protocol, raw: data };
  }

  throw new ProviderError('VIDEO_RESULT_INVALID', '供应商响应缺少任务 ID 和可用的视频地址');
}

async function resolveMiniMaxDownloadUrl(request: PollVideoTaskRequest, fileId: string): Promise<string> {
  const adapter = getProviderAdapter();
  const response = await adapter.rawRequest({
    apiKey: request.apiKey,
    providerConfig: request.providerConfig,
    baseUrl: request.baseUrl,
    endpoint: `/v1/files/retrieve?file_id=${encodeURIComponent(fileId)}`,
    signal: combineTimeoutSignal(request.signal, REMOTE_VIDEO_POLL_TIMEOUT_MS),
    errorCode: 'VIDEO_STATUS_FAILED',
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ProviderError('VIDEO_STATUS_FAILED', formatVideoProviderStatus(response.status, 'poll'), {
      upstreamStatus: response.status,
    });
  }
  const data = await response.json().catch(() => ({}));
  const url = extractVideoUrl(data);
  if (!url) {
    throw new ProviderError('VIDEO_RESULT_INVALID', 'MiniMax 未返回可下载的视频地址');
  }
  return resolveVideoResultUrl(url, response.url || adapter.buildEndpoint(request.baseUrl, '/v1/files/retrieve'));
}

async function fetchVideoTask({
  baseUrl,
  apiKey,
  providerConfig,
  taskId,
  endpoint: taskEndpoint,
  model,
  signal,
}: PollVideoTaskRequest): Promise<{ data: unknown; requestUrl: string; protocol: VideoProtocol }> {
  const endpoint = resolveVideoTasksEndpoint(baseUrl, providerConfig, taskEndpoint || providerConfig?.videoEndpoint);
  const protocol = resolveVideoProtocol(baseUrl, endpoint, model);
  const adapter = getProviderAdapter();
  const pollEndpoint = resolveProtocolPollEndpoint(protocol, endpoint, taskId);
  const extraHeaders = buildProtocolExtraHeaders(protocol, apiKey);
  const response = await adapter.rawRequest({
    apiKey,
    providerConfig,
    baseUrl,
    endpoint: pollEndpoint,
    headers: extraHeaders,
    signal: combineTimeoutSignal(signal, REMOTE_VIDEO_POLL_TIMEOUT_MS),
    errorCode: 'VIDEO_STATUS_FAILED',
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new ProviderError('VIDEO_STATUS_FAILED', formatVideoProviderStatus(response.status, 'poll'), {
      upstreamStatus: response.status,
    });
  }

  return {
    data: await response.json().catch(() => ({})),
    requestUrl: response.url || adapter.buildEndpoint(baseUrl, pollEndpoint),
    protocol,
  };
}

async function resolveCompletedVideoUrlFromPoll(
  request: PollVideoTaskRequest,
  data: unknown,
  requestUrl: string,
  protocol: VideoProtocol,
): Promise<string> {
  const directUrl = extractVideoUrl(data);
  if (directUrl) {
    return resolveVideoResultUrl(directUrl, requestUrl);
  }
  if (protocol === 'openai-sora') {
    const adapter = getProviderAdapter();
    const endpoint = resolveVideoTasksEndpoint(request.baseUrl, request.providerConfig, request.endpoint);
    const clean = endpoint.replace(/\/+$/, '');
    const contentEndpoint = `${clean}/${encodeURIComponent(request.taskId)}/content`;
    return resolveVideoResultUrl(adapter.buildEndpoint(request.baseUrl, contentEndpoint), requestUrl);
  }
  if (protocol === 'minimax') {
    const fileId = extractVideoFileId(data);
    if (fileId) {
      return resolveMiniMaxDownloadUrl(request, fileId);
    }
  }
  return '';
}

async function refreshVideoResultUrl(request: PollVideoTaskRequest): Promise<{ url: string; protocol: VideoProtocol }> {
  const { data, requestUrl, protocol } = await fetchVideoTask(request);
  const status = normalizeVideoTaskStatus(extractVideoTaskStatus(data), Boolean(extractVideoUrl(data)));
  if (status !== 'completed') {
    throw new ProviderError('VIDEO_RESULT_UNAVAILABLE', '供应商暂未返回可取回的视频。');
  }
  const url = await resolveCompletedVideoUrlFromPoll(request, data, requestUrl, protocol);
  if (!url) {
    throw new ProviderError('VIDEO_RESULT_UNAVAILABLE', '供应商暂未返回可取回的视频。');
  }
  return { url, protocol };
}

export async function recoverVideoResult(request: PollVideoTaskRequest) {
  const { url, protocol } = await refreshVideoResultUrl(request);
  if (url.startsWith('data:')) {
    const output = await saveGeneratedVideoDataUrl(url, request.scope);
    if (!output) throw new ProviderError('VIDEO_RESULT_INVALID', '视频文件无法保存。');
    return output;
  }
  const downloadHeaders = buildProtocolDownloadHeaders(protocol, request.apiKey, url, request.baseUrl);
  const payload = await downloadRemoteVideo(url, request.signal, downloadHeaders);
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
  model,
  signal,
  sendProgress,
}: WaitForVideoTaskRequest): Promise<string> {
  const maxAttempts = 240;
  const intervalMs = 5000;
  const timeoutMinutes = Math.round((maxAttempts * intervalMs) / 60_000);
  const pollReq: PollVideoTaskRequest = { baseUrl, apiKey, providerConfig, taskId, endpoint, model, signal };

  const completedPayload = await waitForAsyncTask({
    poll: () => fetchVideoTask(pollReq),
    inspect: ({ data, requestUrl, protocol }) => {
      const videoUrl = extractVideoUrl(data);
      const fileId = protocol === 'minimax' ? extractVideoFileId(data) : '';
      const rawStatus = extractVideoTaskStatus(data);
      const dataRecord = asRecord(data);
      const status = normalizeVideoTaskStatus(
        rawStatus,
        Boolean(videoUrl || fileId),
        Boolean(dataRecord.error || getNestedRecord(data, 'data').error),
      );

      if (status === 'completed') {
        if (videoUrl) {
          return { state: 'completed', result: { data, requestUrl, protocol, directUrl: videoUrl } } as const;
        }
        if (protocol === 'openai-sora' || (protocol === 'minimax' && fileId)) {
          return { state: 'completed', result: { data, requestUrl, protocol, directUrl: '' } } as const;
        }
        return { state: 'failed', error: '视频生成完成，但供应商未返回可用的视频地址' } as const;
      }

      if (status === 'failed' || status === 'cancelled') {
        const normalizedError = extractVideoTaskError(data) || '视频生成失败';
        return { state: 'failed', error: `视频生成失败: ${normalizedError}` } as const;
      }

      const progress = dataRecord.progress ?? getNestedRecord(data, 'data').progress;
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
    onAttempt: (attempt) =>
      sendProgress?.(`正在等待视频生成... (${Math.round((attempt * intervalMs) / 1000)}s)`, {
        nodeProgress: { phase: 'waiting' },
      }),
    onProgress: (progress) => {
      if (progress < 0 || progress > 100) return;
      const percent = Math.round(progress <= 1 ? progress * 100 : progress);
      sendProgress?.(`视频生成进度: ${percent}%`, { nodeProgress: { phase: 'generating', percent } });
    },
    shouldRetryError: (error) => !isFatalPollHttpError(error),
  });

  if (completedPayload.directUrl) {
    return resolveVideoResultUrl(completedPayload.directUrl, completedPayload.requestUrl);
  }
  const resolvedUrl = await resolveCompletedVideoUrlFromPoll(
    pollReq,
    completedPayload.data,
    completedPayload.requestUrl,
    completedPayload.protocol,
  );
  if (!resolvedUrl) {
    throw new ProviderError('VIDEO_RESULT_INVALID', '视频生成完成，但供应商未返回可用的视频地址');
  }
  return resolvedUrl;
}

export async function executeVideoGeneration(
  request: VideoGenerationRequest,
  runtimeConfig: VideoRuntimeConfig,
  sendProgress?: ProgressHandler,
): Promise<{ video: string }> {
  const { apiKey, baseUrl, providerConfig, projectModels, abortSignal } = runtimeConfig;
  const shouldPersistGeneratedOutputs = runtimeConfig.persistGeneratedOutputs !== false;
  const prompt = normalizeTextInput(request.prompt);
  const hasMediaInput = Boolean(
    request.image_url ||
      request.image_urls?.length ||
      request.reference ||
      request.video ||
      request.video_url ||
      request.video_urls?.length ||
      request.audio ||
      request.input_audio ||
      request.input_audios?.length ||
      request.first_frame ||
      request.last_frame,
  );
  if (!prompt && !hasMediaInput) {
    throw new Error('Missing video prompt');
  }

  sendProgress?.('正在准备视频素材…', { nodeProgress: { phase: 'preparing' } });
  const payload = await buildVideoGenerationPayload(prompt, request, runtimeConfig.scope, sendProgress);

  const task = await submitVideoGeneration({
    apiKey,
    baseUrl,
    providerConfig,
    projectModels,
    model: request.model,
    prompt,
    duration: request.duration ?? 5,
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

  if (task.mode === 'poll') {
    runtimeConfig.onTaskSubmitted?.({ taskId: task.taskId, endpoint: task.endpoint, baseUrl });
  }

  const protocol =
    (task.protocol as VideoProtocol | undefined) ||
    resolveVideoProtocol(baseUrl, task.mode === 'poll' ? task.endpoint : '', request.model);
  const pollRequest: PollVideoTaskRequest | null =
    task.mode === 'poll'
      ? {
          baseUrl,
          apiKey,
          providerConfig,
          taskId: task.taskId,
          endpoint: task.endpoint,
          model: request.model,
          signal: abortSignal,
        }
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
            model: request.model,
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

  const download = async (url: string): Promise<VideoPayload> => {
    if (url.startsWith('data:')) return { dataUrl: url };
    const headers = buildProtocolDownloadHeaders(protocol, apiKey, url, baseUrl);
    return downloadRemoteVideo(url, abortSignal, headers);
  };

  sendProgress?.(shouldPersistGeneratedOutputs ? '正在取回并保存视频…' : '正在取回视频…', {
    nodeProgress: { phase: 'retrieving' },
  });
  let videoPayload: VideoPayload;
  try {
    videoPayload = await download(videoUrl);
  } catch (error) {
    abortSignal?.throwIfAborted();
    if (!(error instanceof ProviderError) || error.code !== 'VIDEO_DOWNLOAD_FAILED') throw error;
    const details = asRecord(error.details);
    const status = Number(details.upstreamStatus);
    const expired = [401, 403, 404, 410].includes(status);
    const transientStatus = status === 408 || status === 429 || status >= 500;

    // 网络/超时类下载失败已在 downloadRemoteVideo 内部重试过，直接登记断点恢复避免丢掉已扣费任务。
    if (!(transientStatus || (expired && pollRequest))) {
      if (pollRequest) {
        runtimeConfig.onDownloadFailed?.({
          taskId: pollRequest.taskId,
          endpoint: pollRequest.endpoint,
          baseUrl,
        });
      }
      throw error;
    }

    sendProgress?.('视频已生成，正在重试下载…', { nodeProgress: { phase: 'retrieving' } });
    let retryUrl = videoUrl;
    try {
      if (pollRequest && expired) {
        retryUrl = (await refreshVideoResultUrl(pollRequest)).url;
      }
      videoPayload = await download(retryUrl);
    } catch (retryError) {
      abortSignal?.throwIfAborted();
      if (pollRequest) {
        runtimeConfig.onDownloadFailed?.({
          taskId: pollRequest.taskId,
          endpoint: pollRequest.endpoint,
          baseUrl,
        });
      }
      throw retryError;
    }
  }
  if (shouldPersistGeneratedOutputs) {
    sendProgress?.('正在保存视频…', { nodeProgress: { phase: 'saving' } });
  }
  return {
    video: shouldPersistGeneratedOutputs
      ? await saveVideoPayload(videoPayload, runtimeConfig.scope)
      : videoPayloadToDataUrl(videoPayload),
  };
}
