import { ProviderError, ValidationError } from '../../app/errors/index.ts';
import { proxyAwareFetch } from '../http/proxy-aware-fetch.ts';
import { readDownloadBuffer } from '../http/remote-download.ts';
import { validateRemoteUrl } from '../security/network-guards.ts';
import { decodeHtmlEntities } from './url-reader.ts';

const DUCKDUCKGO_HTML_ENDPOINT = 'https://html.duckduckgo.com/html/';
const DEFAULT_MAX_RESULTS = 6;
const MIN_MAX_RESULTS = 1;
const MAX_MAX_RESULTS = 10;
const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 2;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchResponse {
  query: string;
  results: WebSearchResult[];
}

export interface WebSearchOptions {
  maxResults?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof proxyAwareFetch;
}

function clampMaxResults(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_RESULTS;
  return Math.min(MAX_MAX_RESULTS, Math.max(MIN_MAX_RESULTS, Math.round(value)));
}

function clampTimeoutMs(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TIMEOUT_MS;
  return Math.min(30_000, Math.max(1_000, Math.round(value)));
}

function cleanHtmlFragment(fragment: string): string {
  return decodeHtmlEntities(fragment.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function unwrapDuckDuckGoUrl(rawHref: string): string {
  const decodedHref = decodeHtmlEntities(String(rawHref || '').trim());
  if (!decodedHref) return '';

  let normalized = decodedHref;
  if (normalized.startsWith('//')) {
    normalized = `https:${normalized}`;
  } else if (normalized.startsWith('/')) {
    normalized = `https://html.duckduckgo.com${normalized}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return '';
  }

  // Unwrap DuckDuckGo redirect links (?uddg=...)
  const uddg = parsed.searchParams.get('uddg');
  if (uddg) {
    try {
      const target = new URL(uddg);
      if (target.protocol === 'http:' || target.protocol === 'https:') {
        return target.href;
      }
      return '';
    } catch {
      return '';
    }
  }

  // Skip DuckDuckGo internal / ad redirect endpoints
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'duckduckgo.com' || hostname.endsWith('.duckduckgo.com')) {
    if (parsed.pathname.startsWith('/y.js') || parsed.pathname.startsWith('/l/')) {
      return '';
    }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '';
  }

  return parsed.href;
}

export function parseDuckDuckGoSearchHtml(html: string, maxResults = DEFAULT_MAX_RESULTS): WebSearchResult[] {
  const limit = clampMaxResults(maxResults);
  const rawHtml = String(html || '');
  if (!rawHtml.trim()) return [];

  const results: WebSearchResult[] = [];
  const seenUrls = new Set<string>();

  const pushResult = (titleRaw: string, hrefRaw: string, snippetRaw: string) => {
    if (results.length >= limit) return;
    const url = unwrapDuckDuckGoUrl(hrefRaw);
    const title = cleanHtmlFragment(titleRaw);
    const snippet = cleanHtmlFragment(snippetRaw);
    if (!url || !title || seenUrls.has(url)) return;
    seenUrls.add(url);
    results.push({ title, url, snippet });
  };

  // Strategy 1: Standard DuckDuckGo HTML endpoint (<a class="result__a"> + <a|div class="result__snippet">)
  const linkAnchorRe =
    /<a\b([^>]*\bclass\s*=\s*(?:"[^"]*\bresult__a\b[^"]*"|'[^']*\bresult__a\b[^']*')[^>]*)>([\s\S]*?)<\/a>/gi;
  const linkMatches = [...rawHtml.matchAll(linkAnchorRe)];

  for (let i = 0; i < linkMatches.length && results.length < limit; i += 1) {
    const match = linkMatches[i];
    const attrs = match[1] || '';
    const titleHtml = match[2] || '';
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '';

    const sliceStart = (match.index ?? 0) + match[0].length;
    const nextStart = i + 1 < linkMatches.length ? (linkMatches[i + 1].index ?? rawHtml.length) : rawHtml.length;
    const segment = rawHtml.slice(sliceStart, Math.min(nextStart, sliceStart + 4000));

    const snippetMatch = segment.match(
      /<(?:a|div|span|td)\b[^>]*\bclass\s*=\s*(?:"[^"]*\bresult__snippet\b[^"]*"|'[^']*\bresult__snippet\b[^']*')[^>]*>([\s\S]*?)<\/(?:a|div|span|td)>/i,
    );
    pushResult(titleHtml, href, snippetMatch?.[1] || '');
  }

  if (results.length > 0) {
    return results;
  }

  // Strategy 2: DuckDuckGo Lite fallback (<a class="result-link"> + <td class="result-snippet">)
  const liteLinkRe =
    /<a\b([^>]*\bclass\s*=\s*(?:"[^"]*\bresult-link\b[^"]*"|'[^']*\bresult-link\b[^']*')[^>]*)>([\s\S]*?)<\/a>/gi;
  const liteMatches = [...rawHtml.matchAll(liteLinkRe)];

  for (let i = 0; i < liteMatches.length && results.length < limit; i += 1) {
    const match = liteMatches[i];
    const attrs = match[1] || '';
    const titleHtml = match[2] || '';
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '';

    const sliceStart = (match.index ?? 0) + match[0].length;
    const nextStart = i + 1 < liteMatches.length ? (liteMatches[i + 1].index ?? rawHtml.length) : rawHtml.length;
    const segment = rawHtml.slice(sliceStart, Math.min(nextStart, sliceStart + 4000));

    const snippetMatch = segment.match(
      /<(?:td|div|span)\b[^>]*\bclass\s*=\s*(?:"[^"]*\bresult-snippet\b[^"]*"|'[^']*\bresult-snippet\b[^']*')[^>]*>([\s\S]*?)<\/(?:td|div|span)>/i,
    );
    pushResult(titleHtml, href, snippetMatch?.[1] || '');
  }

  return results;
}

export function formatWebSearchContext(query: string, results: WebSearchResult[]): string {
  if (!Array.isArray(results) || results.length === 0) return '';

  const lines: string[] = [
    `【在线联网检索结果】（关键词：${String(query || '').trim()}）`,
    '请结合以下实时检索资料回答用户问题，并在正文中以 [1]、[2] 等形式标注参考来源编号；若检索结果中无相关信息，请如实说明：',
    '',
  ];

  results.forEach((item, idx) => {
    lines.push(`[${idx + 1}] ${item.title}`);
    lines.push(`链接：${item.url}`);
    if (item.snippet) {
      lines.push(`摘要：${item.snippet}`);
    }
    lines.push('');
  });

  return lines.join('\n').trim();
}

function buildCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

export async function searchWeb(query: string, options: WebSearchOptions = {}): Promise<WebSearchResponse> {
  const trimmedQuery = String(query || '').trim();
  if (!trimmedQuery) {
    throw new ValidationError('VALIDATION_ERROR', '搜索关键词不能为空');
  }

  const maxResults = clampMaxResults(options.maxResults);
  const timeoutMs = clampTimeoutMs(options.timeoutMs);
  const signal = buildCombinedSignal(timeoutMs, options.signal);
  const fetcher = options.fetchImpl ?? proxyAwareFetch;

  let currentUrl = new URL(`${DUCKDUCKGO_HTML_ENDPOINT}?q=${encodeURIComponent(trimmedQuery)}`);
  let response: Response | null = null;

  for (let redirects = 0; ; redirects += 1) {
    if (signal.aborted) {
      throw new ProviderError('WEB_SEARCH_ABORTED', '联网检索已取消或超时');
    }

    let res: Response;
    try {
      res = await fetcher(currentUrl.href, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      });
    } catch (error) {
      if (error instanceof ValidationError || error instanceof ProviderError) throw error;
      if (isAbortError(error)) {
        throw new ProviderError('WEB_SEARCH_TIMEOUT', '在线联网检索超时或已取消');
      }
      throw new ProviderError('WEB_SEARCH_FAILED', '在线联网检索服务暂时不可用');
    }

    const location = res.headers.get('location');
    if (REDIRECT_STATUSES.has(res.status) && location) {
      await res.body?.cancel().catch(() => {});
      if (redirects >= MAX_REDIRECTS) {
        throw new ProviderError('WEB_SEARCH_FAILED', '联网检索重定向次数过多');
      }
      const nextUrl = new URL(location, currentUrl);
      await validateRemoteUrl(nextUrl, {
        fieldName: '搜索跳转地址',
        allowHttp: false,
        allowPrivate: false,
        allowPublicHttp: false,
      });
      currentUrl = nextUrl;
      continue;
    }

    response = res;
    break;
  }

  if (!response) {
    throw new ProviderError('WEB_SEARCH_FAILED', '在线联网检索未收到有效响应');
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ProviderError('WEB_SEARCH_FAILED', `在线联网检索返回 HTTP ${response.status}`);
  }

  let buffer: Buffer;
  try {
    buffer = await readDownloadBuffer(response, MAX_RESPONSE_BYTES, '搜索结果页面体积过大');
  } catch (error) {
    if (error instanceof ValidationError || error instanceof ProviderError) throw error;
    if (isAbortError(error)) {
      throw new ProviderError('WEB_SEARCH_TIMEOUT', '在线联网检索超时或已取消');
    }
    throw new ProviderError('WEB_SEARCH_FAILED', '读取联网检索结果失败');
  }

  const html = buffer.toString('utf8');
  const results = parseDuckDuckGoSearchHtml(html, maxResults);

  return {
    query: trimmedQuery,
    results,
  };
}

export const webSearchClient = {
  search: searchWeb,
};
