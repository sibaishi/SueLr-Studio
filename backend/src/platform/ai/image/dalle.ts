import { fetchRemoteDownload, readDownloadBuffer } from '../../http/remote-download.ts';
import type { ProviderRequestResult } from '../../providers/base-adapter.ts';
import {
  type LooseRecord,
  logOutgoingRequest,
  type ProgressCallback,
  REMOTE_IMAGE_DOWNLOAD_TIMEOUT_MS,
  REMOTE_IMAGE_MAX_BYTES,
  requestImageApi,
  summarizeFormData,
} from './shared.ts';

export function dataUrlToBlob(dataUrl: unknown): Blob {
  const text = String(dataUrl);
  const matches = text.match(/^data:([^;]+);base64,(.+)$/);
  if (!matches) {
    return new Blob([text], { type: 'application/octet-stream' });
  }
  const mime = matches[1] || 'application/octet-stream';
  const buffer = Buffer.from(matches[2], 'base64');
  return new Blob([buffer], { type: mime });
}

export async function imageSourceToBlob(imageSource: unknown): Promise<Blob | null> {
  if (!imageSource) return null;
  const source = String(imageSource);
  if (source.startsWith('data:')) {
    return dataUrlToBlob(source);
  }
  if (source.startsWith('http://') || source.startsWith('https://')) {
    const response = await fetchRemoteDownload(
      source,
      '编辑图片地址',
      AbortSignal.timeout(REMOTE_IMAGE_DOWNLOAD_TIMEOUT_MS),
    );
    if (!response.ok) {
      throw new Error(`下载编辑图片失败: HTTP ${response.status}`);
    }

    const buffer = await readDownloadBuffer(response, REMOTE_IMAGE_MAX_BYTES, '下载编辑图片失败: 文件超过大小限制');

    return new Blob([buffer], {
      type: response.headers.get('content-type') || 'application/octet-stream',
    });
  }
  return new Blob([source], { type: 'application/octet-stream' });
}

export async function callImageEditApiWithAdapter(
  request: ProviderRequestResult,
  payload: LooseRecord,
  timeoutMs: number,
  sendProgress: ProgressCallback,
  externalSignal: AbortSignal | undefined,
) {
  sendProgress?.(`正在调用图像编辑接口: ${request.url}`);
  logOutgoingRequest(sendProgress, {
    type: 'form-data',
    url: request.url,
    method: 'POST',
    body: request.options.body instanceof FormData ? summarizeFormData(request.options.body) : request.options.body,
  });

  return requestImageApi(
    request.url,
    request.options,
    timeoutMs,
    externalSignal,
    sendProgress,
    '图像编辑',
    typeof payload.model === 'string' ? payload.model : undefined,
  );
}
