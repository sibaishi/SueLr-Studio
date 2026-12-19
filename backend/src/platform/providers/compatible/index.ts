import { ProviderError } from '../../../app/errors/index.ts';
import { proxyAwareFetch } from '../../http/proxy-aware-fetch.ts';
import { createLogger } from '../../logging/logger.ts';
import { assertSafeProviderBaseUrl } from '../../security/network-guards.ts';
import type { ProviderConfig, ProviderHeaders } from '../base-adapter.ts';
import { formatVideoProviderStatus, parseProviderErrorResponse, toProviderError } from '../provider-http.ts';
import { CompatibleProviderAdapter } from './compatible-adapter.ts';

interface CompatibleRequestInput {
  apiKey?: unknown;
  providerConfig?: ProviderConfig;
  baseUrl: string;
  endpoint?: string;
  method?: string;
  body?: unknown;
  headers?: ProviderHeaders;
  signal?: AbortSignal;
  errorCode?: string;
}

const logger = createLogger({ module: 'compatible-provider' });

function summarizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '';
  }
}

async function readResponseSnippet(response: Response): Promise<string> {
  try {
    const text = await response.clone().text();
    return text.replace(/\s+/g, ' ').slice(0, 1000);
  } catch {
    return '';
  }
}

export class CompatibleHttpAdapter extends CompatibleProviderAdapter {
  async jsonRequest({
    apiKey,
    providerConfig,
    baseUrl,
    endpoint,
    method = 'POST',
    headers = {},
    body,
    signal,
    errorCode = 'PROVIDER_REQUEST_FAILED',
  }: CompatibleRequestInput): Promise<Response> {
    const request = this.buildJsonRequest({ apiKey, providerConfig, baseUrl, endpoint, method, headers, body, signal });
    await assertSafeProviderBaseUrl(request.url, 'Base URL');

    let response: Response;
    try {
      response = await proxyAwareFetch(request.url, request.options);
    } catch (error) {
      throw toProviderError(error, errorCode, request.url);
    }

    if (!response.ok) {
      logger.warn('upstream provider response not ok', {
        status: response.status,
        errorCode,
        method,
        url: summarizeUrl(request.url),
        upstreamBody: await readResponseSnippet(response),
      });
      if (errorCode === 'VIDEO_SUBMIT_FAILED') {
        await response.body?.cancel();
        throw new ProviderError(errorCode, formatVideoProviderStatus(response.status, 'submit'));
      }
      throw new ProviderError(errorCode, await parseProviderErrorResponse(response, '上游 API 调用失败'));
    }

    return response;
  }

  async rawRequest({
    apiKey,
    providerConfig,
    baseUrl,
    endpoint,
    method = 'GET',
    headers = {},
    body,
    signal,
    errorCode = 'PROVIDER_REQUEST_FAILED',
  }: CompatibleRequestInput): Promise<Response> {
    const request = this.buildRawRequest({ apiKey, providerConfig, baseUrl, endpoint, method, headers, body, signal });
    await assertSafeProviderBaseUrl(request.url, 'Base URL');

    let response: Response;
    try {
      response = await proxyAwareFetch(request.url, request.options);
    } catch (error) {
      throw toProviderError(error, errorCode, request.url);
    }

    return response;
  }
}

export const compatibleHttpAdapter = new CompatibleHttpAdapter();
