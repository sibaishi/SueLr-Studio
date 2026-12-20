import { ProviderError, ValidationError } from '../../app/errors/index.ts';
import { proxyAwareFetch } from '../http/proxy-aware-fetch.ts';
import { readDownloadBuffer } from '../http/remote-download.ts';
import { validateRemoteUrl } from '../security/network-guards.ts';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;
const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_CHARS = 12_000;
const MIN_MAX_CHARS = 200;
const MAX_MAX_CHARS = 40_000;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface ReadableUrlResult {
  url: string;
  title: string;
  description: string;
  content: string;
  charCount: number;
  truncated: boolean;
}

export interface FetchReadableUrlOptions {
  maxChars?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof proxyAwareFetch;
}

export interface ExtractedHtmlContent {
  title: string;
  description: string;
  content: string;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  bull: '•',
  laquo: '«',
  raquo: '»',
};

export function decodeHtmlEntities(input: string): string {
  if (!input?.includes('&')) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    const lower = entity.toLowerCase();
    return lower in NAMED_HTML_ENTITIES ? NAMED_HTML_ENTITIES[lower] : match;
  });
}

function normalizeInlineText(text: string): string {
  return decodeHtmlEntities(text).replace(/\s+/g, ' ').trim();
}

function extractMetaDescription(html: string): string {
  const metaTagPattern = /<meta\b[^>]*>/gi;
  let ogDescription = '';

  for (const match of html.matchAll(metaTagPattern)) {
    const tag = match[0];
    const nameMatch = tag.match(/\b(?:name|property)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const name = (nameMatch?.[1] || nameMatch?.[2] || nameMatch?.[3] || '').trim().toLowerCase();
    if (name !== 'description' && name !== 'og:description') continue;

    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const content = normalizeInlineText(contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '');
    if (!content) continue;
    if (name === 'description') return content;
    if (!ogDescription) ogDescription = content;
  }

  return ogDescription;
}

function normalizeReadableWhitespace(text: string): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim());

  const output: string[] = [];
  let blankRun = 0;

  for (const line of lines) {
    if (!line) {
      if (output.length > 0 && blankRun === 0) {
        output.push('');
      }
      blankRun += 1;
      continue;
    }
    blankRun = 0;
    output.push(line);
  }

  while (output.length > 0 && output[output.length - 1] === '') {
    output.pop();
  }

  return output.join('\n').trim();
}

export function extractReadableTextFromHtml(html: string): ExtractedHtmlContent {
  const rawHtml = String(html || '');
  const titleMatch = rawHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? normalizeInlineText(titleMatch[1].replace(/<[^>]+>/g, '')) : '';
  const description = extractMetaDescription(rawHtml);

  const bodyMatch = rawHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let body = bodyMatch ? bodyMatch[1] : rawHtml;

  // Strip HTML comments and non-content elements.
  body = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|footer|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n')
    .replace(/<(script|style|noscript|svg|nav|footer|template)\b[^>]*\/>/gi, ' ');

  // Convert headings to Markdown headings (defer entity decoding until after tag stripping).
  body = body.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_match, levelRaw: string, inner: string) => {
    const level = Math.min(6, Math.max(1, Number(levelRaw) || 1));
    const headingText = inner
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!headingText) return '\n';
    return `\n\n${'#'.repeat(level)} ${headingText}\n\n`;
  });

  // Convert list items, line breaks, and block separators.
  body = body
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_match, inner: string) => {
      const itemText = inner
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return itemText ? `\n- ${itemText}\n` : '\n';
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n\n---\n\n')
    .replace(/<\/(p|div|section|article|main|header|blockquote|pre|tr|table|ul|ol|dl|dt|dd)>/gi, '\n\n')
    .replace(/<(p|div|section|article|main|blockquote|pre|tr|ul|ol)\b[^>]*>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ');

  // Strip remaining tags and decode entities.
  const stripped = decodeHtmlEntities(body.replace(/<[^>]+>/g, ''));
  const content = normalizeReadableWhitespace(stripped);

  return {
    title,
    description,
    content,
  };
}

function clampMaxChars(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_CHARS;
  return Math.min(MAX_MAX_CHARS, Math.max(MIN_MAX_CHARS, Math.round(value)));
}

function clampTimeoutMs(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TIMEOUT_MS;
  return Math.min(60_000, Math.max(1_000, Math.round(value)));
}

function buildCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

function assertSafePublicWebUrl(rawUrl: string | URL): Promise<URL> {
  return validateRemoteUrl(rawUrl, {
    fieldName: '网页地址',
    allowHttp: true,
    allowPrivate: false,
    allowPublicHttp: true,
  });
}

function extractMarkdownTitle(markdown: string): string {
  const match = markdown.match(/^\s*#\s+(.+)$/m);
  return match ? match[1].trim() : '';
}

function isReadableContentType(contentType: string): 'html' | 'plain' | 'markdown' | 'json' | 'unsupported' {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() || '';
  if (!mime || mime === 'text/html' || mime === 'application/xhtml+xml') return 'html';
  if (mime === 'text/markdown' || mime === 'text/x-markdown') return 'markdown';
  if (mime === 'text/plain') return 'plain';
  if (mime === 'application/json' || mime.endsWith('+json')) return 'json';
  if (mime.startsWith('text/')) return 'plain';
  return 'unsupported';
}

export async function fetchReadableUrl(
  rawUrl: string,
  options: FetchReadableUrlOptions = {},
): Promise<ReadableUrlResult> {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new ValidationError('INVALID_REMOTE_URL', '网页地址不能为空');
  }

  const maxChars = clampMaxChars(options.maxChars);
  const timeoutMs = clampTimeoutMs(options.timeoutMs);
  const signal = buildCombinedSignal(timeoutMs, options.signal);
  const fetcher = options.fetchImpl ?? proxyAwareFetch;

  let currentUrl = await assertSafePublicWebUrl(trimmed);
  let response: Response | null = null;

  for (let redirects = 0; ; redirects += 1) {
    if (signal.aborted) {
      throw new ProviderError('URL_FETCH_ABORTED', '网页读取已取消或超时');
    }

    currentUrl = await assertSafePublicWebUrl(currentUrl);

    let res: Response;
    try {
      res = await fetcher(currentUrl.href, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/markdown,text/plain,application/json;q=0.9,*/*;q=0.5',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      });
    } catch (error) {
      if (error instanceof ValidationError || error instanceof ProviderError) throw error;
      if (isAbortError(error)) {
        throw new ProviderError('URL_FETCH_TIMEOUT', '读取网页超时或已取消');
      }
      throw new ProviderError('URL_FETCH_FAILED', '无法连接到目标网页');
    }

    const location = res.headers.get('location');
    if (REDIRECT_STATUSES.has(res.status) && location) {
      await res.body?.cancel().catch(() => {});
      if (redirects >= MAX_REDIRECTS) {
        throw new ProviderError('URL_REDIRECT_LIMIT', `网页重定向次数超过限制（最多 ${MAX_REDIRECTS} 次）`);
      }
      try {
        currentUrl = new URL(location, currentUrl);
      } catch {
        throw new ValidationError('INVALID_REMOTE_URL', '网页重定向目标不是合法 URL');
      }
      continue;
    }

    response = res;
    break;
  }

  if (!response) {
    throw new ProviderError('URL_FETCH_FAILED', '未能获取目标网页响应');
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ProviderError('URL_FETCH_HTTP_ERROR', `网页返回 HTTP ${response.status} 状态码`);
  }

  const contentType = response.headers.get('content-type') || '';
  const contentKind = isReadableContentType(contentType);
  if (contentKind === 'unsupported') {
    await response.body?.cancel().catch(() => {});
    throw new ValidationError('UNSUPPORTED_CONTENT_TYPE', `不支持读取该内容类型：${contentType.split(';')[0]}`);
  }

  let buffer: Buffer;
  try {
    buffer = await readDownloadBuffer(response, MAX_DOWNLOAD_BYTES, '目标网页内容超过 2 MB 大小限制');
  } catch (error) {
    if (error instanceof ValidationError || error instanceof ProviderError) throw error;
    if (isAbortError(error)) {
      throw new ProviderError('URL_FETCH_TIMEOUT', '读取网页超时或已取消');
    }
    throw new ProviderError('URL_FETCH_FAILED', error instanceof Error ? error.message : '读取网页内容失败');
  }

  const rawText = buffer.toString('utf8');
  let title = '';
  let description = '';
  let content = '';

  if (contentKind === 'html') {
    const extracted = extractReadableTextFromHtml(rawText);
    title = extracted.title;
    description = extracted.description;
    content = extracted.content;
  } else if (contentKind === 'json') {
    try {
      content = JSON.stringify(JSON.parse(rawText), null, 2);
    } catch {
      content = rawText.trim();
    }
  } else if (contentKind === 'markdown') {
    content = normalizeReadableWhitespace(rawText);
    title = extractMarkdownTitle(content);
  } else {
    content = normalizeReadableWhitespace(rawText);
  }

  const truncated = content.length > maxChars;
  const finalContent = truncated ? content.slice(0, maxChars) : content;

  return {
    url: currentUrl.href,
    title,
    description,
    content: finalContent,
    charCount: finalContent.length,
    truncated,
  };
}
