import { execFileSync } from 'node:child_process';
import net from 'node:net';
import type { Dispatcher } from 'undici';
import { Agent, EnvHttpProxyAgent, ProxyAgent, FormData as UndiciFormData, fetch as undiciFetch } from 'undici';

import { createLogger } from '../logging/logger.ts';

type ProxyMode = 'system' | 'direct' | 'custom';
type ProxyStrategyMode =
  'direct' | 'app-custom' | 'env' | 'windows-registry' | 'windows-pac-unsupported' | 'macos-system';
type ProxySource =
  | 'app-direct'
  | 'app-no-proxy'
  | 'app-settings'
  | 'app-custom-empty'
  | 'environment'
  | 'windows-registry'
  | 'windows-autoconfig'
  | 'macos-system'
  | 'macos-no-proxy'
  | 'direct';

interface AppProxyConfig {
  mode: ProxyMode;
  httpProxy: string;
  httpsProxy: string;
  noProxy: string;
}

interface WindowsInternetSettings {
  enabled: boolean;
  proxyServer: string;
  proxyOverride: string;
  autoConfigUrl: string;
}

interface MacSystemProxySettings {
  httpProxy: string;
  httpsProxy: string;
  exceptions: string[];
}

interface ProxyStrategy {
  mode: ProxyStrategyMode;
  proxyUrl: string;
  proxySource: ProxySource;
}

type EnvLike = Record<string, string | undefined>;
type RegistryQueryFn = () => string;

const WINDOWS_INTERNET_SETTINGS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const logger = createLogger({ module: 'proxy-aware-fetch' });
const logInfo = logger.info as (message: string, fields?: Record<string, unknown>) => void;

let cachedWindowsInternetSettings: WindowsInternetSettings | null = null;
let cachedMacSystemProxySettings: { value: MacSystemProxySettings; expiresAt: number } | null = null;
const MAC_PROXY_CACHE_TTL_MS = 5_000;
let cachedStrategyKey = '';
const dispatcherCache = new Map<string, Dispatcher>();
let appProxyConfig: AppProxyConfig = {
  mode: 'system',
  httpProxy: '',
  httpsProxy: '',
  noProxy: '',
};

function trimToString(value: unknown): string {
  return value === undefined || value === null ? '' : String(value).trim();
}

function normalizeProxyUrl(value: unknown): string {
  const raw = trimToString(value);
  if (!raw) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    return raw;
  }
  return `http://${raw}`;
}

function redactProxyUrl(value: unknown): string {
  const proxyUrl = trimToString(value);
  if (!proxyUrl) return '';
  try {
    const url = new URL(proxyUrl);
    return `${url.protocol}//${url.host}`;
  } catch {
    return proxyUrl;
  }
}

function queryWindowsInternetSettings(execFn = execFileSync): string {
  try {
    const output = execFn('reg', ['query', WINDOWS_INTERNET_SETTINGS_KEY], {
      encoding: 'utf8',
      windowsHide: true,
    });
    return trimToString(output);
  } catch {
    return '';
  }
}

function parseRegistryValue(output: string, key: string): string {
  const match = output.match(new RegExp(`^\\s*${key}\\s+REG_\\w+\\s+(.+)$`, 'mi'));
  return trimToString(match?.[1]);
}

export function readWindowsInternetSettings(
  queryFn: RegistryQueryFn = queryWindowsInternetSettings,
): WindowsInternetSettings {
  const output = trimToString(queryFn());
  if (!output) {
    return {
      enabled: false,
      proxyServer: '',
      proxyOverride: '',
      autoConfigUrl: '',
    };
  }

  const proxyEnableRaw = parseRegistryValue(output, 'ProxyEnable');
  const enabled = proxyEnableRaw === '0x1' || proxyEnableRaw === '1';

  return {
    enabled,
    proxyServer: parseRegistryValue(output, 'ProxyServer'),
    proxyOverride: parseRegistryValue(output, 'ProxyOverride'),
    autoConfigUrl: parseRegistryValue(output, 'AutoConfigURL'),
  };
}

function getWindowsInternetSettings(): WindowsInternetSettings {
  if (process.env.APP_DISABLE_SYSTEM_PROXY_DISCOVERY === '1') {
    return { enabled: false, proxyServer: '', proxyOverride: '', autoConfigUrl: '' };
  }
  if (!cachedWindowsInternetSettings) {
    cachedWindowsInternetSettings = readWindowsInternetSettings();
  }
  return cachedWindowsInternetSettings;
}

function queryMacSystemProxySettings(execFn = execFileSync): string {
  for (const binary of ['/usr/sbin/scutil', 'scutil']) {
    try {
      const output = execFn(binary, ['--proxy'], { encoding: 'utf8' });
      const trimmed = trimToString(output);
      if (trimmed) return trimmed;
    } catch {
      // Try next path or fall back to direct
    }
  }
  return '';
}

function parseScutilValue(output: string, key: string): string {
  const match = output.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'm'));
  return trimToString(match?.[1]);
}

function formatMacProxyEndpoint(host: string, port: string): string {
  const cleanHost = trimToString(host);
  if (!cleanHost) return '';
  const cleanPort = trimToString(port);
  const hostPart = cleanHost.includes(':') && !cleanHost.startsWith('[') ? `[${cleanHost}]` : cleanHost;
  return normalizeProxyUrl(cleanPort ? `${hostPart}:${cleanPort}` : hostPart);
}

export function readMacSystemProxySettings(
  queryFn: RegistryQueryFn = queryMacSystemProxySettings,
): MacSystemProxySettings {
  const output = trimToString(queryFn());
  if (!output) {
    return { httpProxy: '', httpsProxy: '', exceptions: [] };
  }

  const httpEnabled = parseScutilValue(output, 'HTTPEnable') === '1';
  const httpsEnabled = parseScutilValue(output, 'HTTPSEnable') === '1';
  const httpProxy = httpEnabled
    ? formatMacProxyEndpoint(parseScutilValue(output, 'HTTPProxy'), parseScutilValue(output, 'HTTPPort'))
    : '';
  const httpsProxy = httpsEnabled
    ? formatMacProxyEndpoint(parseScutilValue(output, 'HTTPSProxy'), parseScutilValue(output, 'HTTPSPort'))
    : '';

  const exceptions: string[] = [];
  const exceptionsBlock = output.match(/ExceptionsList\s*:\s*<array>\s*\{([\s\S]*?)\}/m);
  if (exceptionsBlock?.[1]) {
    for (const line of exceptionsBlock[1].split('\n')) {
      const entry = line.match(/^\s*\d+\s*:\s*(.+)$/);
      const value = trimToString(entry?.[1]);
      if (value) exceptions.push(value);
    }
  }

  return { httpProxy, httpsProxy, exceptions };
}

function getMacSystemProxySettings(): MacSystemProxySettings {
  if (process.env.APP_DISABLE_SYSTEM_PROXY_DISCOVERY === '1') {
    return { httpProxy: '', httpsProxy: '', exceptions: [] };
  }
  const now = Date.now();
  if (cachedMacSystemProxySettings && cachedMacSystemProxySettings.expiresAt > now) {
    return cachedMacSystemProxySettings.value;
  }
  const value = readMacSystemProxySettings();
  cachedMacSystemProxySettings = { value, expiresAt: now + MAC_PROXY_CACHE_TTL_MS };
  return value;
}

function ipv4ToUint32(ip: string): number {
  return ip.split('.').reduce((acc, part) => ((acc << 8) >>> 0) + Number(part), 0) >>> 0;
}

function matchesIpv4Cidr(host: string, pattern: string): boolean {
  const slash = pattern.indexOf('/');
  if (slash <= 0 || net.isIP(host) !== 4) return false;
  const network = pattern.slice(0, slash);
  const prefix = Number(pattern.slice(slash + 1));
  if (net.isIP(network) !== 4 || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipv4ToUint32(host) & mask) === (ipv4ToUint32(network) & mask);
}

function getEnvProxyForProtocol(env: EnvLike, protocol: string): string {
  if (!env || typeof env !== 'object') return '';
  const isHttps = protocol === 'https:';
  const candidates = isHttps
    ? [env.HTTPS_PROXY, env.https_proxy, env.HTTP_PROXY, env.http_proxy, env.ALL_PROXY, env.all_proxy]
    : [env.HTTP_PROXY, env.http_proxy, env.ALL_PROXY, env.all_proxy, env.HTTPS_PROXY, env.https_proxy];
  return normalizeProxyUrl(candidates.find((value) => trimToString(value)));
}

function normalizeAppProxyConfig(value: Partial<AppProxyConfig> = {}): AppProxyConfig {
  const mode = value.mode && ['system', 'direct', 'custom'].includes(value.mode) ? value.mode : 'system';
  return {
    mode,
    httpProxy: normalizeProxyUrl(value.httpProxy),
    httpsProxy: normalizeProxyUrl(value.httpsProxy),
    noProxy: trimToString(value.noProxy),
  };
}

export function configureOutboundProxy(value: Partial<AppProxyConfig> = {}): void {
  appProxyConfig = normalizeAppProxyConfig(value);
  cachedStrategyKey = '';
}

function wildcardToRegExp(pattern: string): RegExp {
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');
}

function matchesNoProxy(hostname: string, noProxy: string): boolean {
  const host = trimToString(hostname).toLowerCase();
  if (!host) return false;

  return trimToString(noProxy)
    .split(/[;,]/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .some((pattern) => {
      if (pattern === '*') return true;
      if (pattern === '<local>') return !host.includes('.');
      if (pattern.includes('/')) return matchesIpv4Cidr(host, pattern);
      if (pattern.startsWith('.')) return host === pattern.slice(1) || host.endsWith(pattern);
      if (pattern.includes('*')) return wildcardToRegExp(pattern).test(host);
      return host === pattern || host.endsWith(`.${pattern}`);
    });
}

export function selectWindowsProxyServer(proxyServer: string, protocol = 'https:'): string {
  const raw = trimToString(proxyServer);
  if (!raw) return '';

  if (!raw.includes('=')) {
    return normalizeProxyUrl(raw);
  }

  const segments = raw
    .split(';')
    .map((segment) => segment.trim())
    .filter(Boolean);
  const pairs = new Map<string, string>();
  let fallback = '';

  for (const segment of segments) {
    const [key, ...rest] = segment.split('=');
    if (rest.length === 0) {
      fallback ||= normalizeProxyUrl(key);
      continue;
    }
    pairs.set(key.trim().toLowerCase(), normalizeProxyUrl(rest.join('=')));
  }

  if (protocol === 'https:') {
    return pairs.get('https') || pairs.get('http') || fallback;
  }

  return pairs.get('http') || pairs.get('https') || fallback;
}

export function resolveProxyStrategy(
  targetUrl: string | URL,
  env: EnvLike = process.env,
  platform = process.platform,
  macProxyOverride?: MacSystemProxySettings,
): ProxyStrategy {
  const parsedTarget = new URL(targetUrl);
  const protocol = parsedTarget.protocol;
  const configuredProxy = normalizeAppProxyConfig(appProxyConfig);

  if (configuredProxy.mode === 'direct') {
    return {
      mode: 'direct',
      proxyUrl: '',
      proxySource: 'app-direct',
    };
  }

  if (configuredProxy.mode === 'custom') {
    if (matchesNoProxy(parsedTarget.hostname, configuredProxy.noProxy)) {
      return {
        mode: 'direct',
        proxyUrl: '',
        proxySource: 'app-no-proxy',
      };
    }

    const proxyUrl =
      protocol === 'https:'
        ? configuredProxy.httpsProxy || configuredProxy.httpProxy
        : configuredProxy.httpProxy || configuredProxy.httpsProxy;
    return {
      mode: proxyUrl ? 'app-custom' : 'direct',
      proxyUrl,
      proxySource: proxyUrl ? 'app-settings' : 'app-custom-empty',
    };
  }

  const envProxyUrl = getEnvProxyForProtocol(env, protocol);
  if (envProxyUrl) {
    return {
      mode: 'env',
      proxyUrl: envProxyUrl,
      proxySource: 'environment',
    };
  }

  if (platform === 'win32') {
    const windowsSettings = getWindowsInternetSettings();
    if (windowsSettings.enabled) {
      const proxyUrl = selectWindowsProxyServer(windowsSettings.proxyServer, protocol);
      if (proxyUrl) {
        return {
          mode: 'windows-registry',
          proxyUrl,
          proxySource: 'windows-registry',
        };
      }

      if (windowsSettings.autoConfigUrl) {
        return {
          mode: 'windows-pac-unsupported',
          proxyUrl: '',
          proxySource: 'windows-autoconfig',
        };
      }
    }
  }

  if (platform === 'darwin') {
    const macSettings = macProxyOverride ?? getMacSystemProxySettings();
    const proxyUrl =
      protocol === 'https:'
        ? macSettings.httpsProxy || macSettings.httpProxy
        : macSettings.httpProxy || macSettings.httpsProxy;
    if (proxyUrl) {
      const host = parsedTarget.hostname.toLowerCase();
      const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
      if (
        isLoopback ||
        (macSettings.exceptions.length > 0 && matchesNoProxy(parsedTarget.hostname, macSettings.exceptions.join(',')))
      ) {
        return {
          mode: 'direct',
          proxyUrl: '',
          proxySource: 'macos-no-proxy',
        };
      }
      return {
        mode: 'macos-system',
        proxyUrl,
        proxySource: 'macos-system',
      };
    }
  }

  return {
    mode: 'direct',
    proxyUrl: '',
    proxySource: 'direct',
  };
}

function getStrategyKey(strategy: ProxyStrategy): string {
  return `${strategy.mode}:${strategy.proxyUrl || ''}`;
}

export const IMAGE_PING_MS = 20_000;
const imageConnect = { allowH2: true, preferH2: true, keepAlive: true, keepAliveInitialDelay: IMAGE_PING_MS };
const imageOptions = {
  connect: imageConnect,
  h2Options: { pingInterval: IMAGE_PING_MS },
  // The image request controls header, idle and overall timeouts through its signal.
  headersTimeout: 0,
  bodyTimeout: 0,
};

function getDispatcher(strategy: ProxyStrategy, image: boolean): Dispatcher | null {
  if (!strategy.proxyUrl && !image) return null;

  const cacheKey = (image ? 'image:' : '') + getStrategyKey(strategy);
  const cached = dispatcherCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  // Preserve CONNECT tunneling for HTTP targets after the Undici security update.
  const proxyOptions = {
    proxyTunnel: true,
    ...(image ? { ...imageOptions, requestTls: imageConnect, proxyTls: { keepAliveInitialDelay: IMAGE_PING_MS } } : {}),
  };
  const dispatcher = !strategy.proxyUrl
    ? new Agent(imageOptions)
    : strategy.mode === 'env'
      ? new EnvHttpProxyAgent(proxyOptions)
      : new ProxyAgent({ ...proxyOptions, uri: strategy.proxyUrl });
  dispatcherCache.set(cacheKey, dispatcher);
  return dispatcher;
}

function logStrategySelection(strategy: ProxyStrategy): void {
  const strategyKey = getStrategyKey(strategy);
  if (!strategyKey || strategyKey === cachedStrategyKey) {
    return;
  }

  cachedStrategyKey = strategyKey;
  logInfo('outbound proxy strategy selected', {
    mode: strategy.mode,
    proxySource: strategy.proxySource,
    proxyUrl: redactProxyUrl(strategy.proxyUrl),
  });
}

export function getOutboundProxySummary(targetUrl: string | URL): ProxyStrategy {
  const strategy = resolveProxyStrategy(targetUrl);
  return {
    mode: strategy.mode,
    proxySource: strategy.proxySource,
    proxyUrl: redactProxyUrl(strategy.proxyUrl),
  };
}

export const imageTransport = {
  fetch(targetUrl: string | URL, options: RequestInit): Promise<Response> {
    return dispatchFetch(targetUrl, options, true);
  },
};

export function proxyAwareFetch(targetUrl: string | URL, options: RequestInit = {}): Promise<Response> {
  return dispatchFetch(targetUrl, options, false);
}

async function dispatchFetch(targetUrl: string | URL, options: RequestInit, image: boolean): Promise<Response> {
  const strategy = resolveProxyStrategy(targetUrl);
  logStrategySelection(strategy);

  const requestOptions = { ...options } as RequestInit & { dispatcher?: Dispatcher };
  if (!requestOptions.dispatcher) {
    const dispatcher = getDispatcher(strategy, image);
    if (dispatcher) {
      requestOptions.dispatcher = dispatcher;
    }
  }

  if (requestOptions.dispatcher) {
    // Keep the proxy dispatcher and fetch implementation on the same Undici version.
    const init = requestOptions as NonNullable<Parameters<typeof undiciFetch>[1]>;
    // Node and npm Undici brand their FormData separately. Keep duplicate files in order.
    if (options.body instanceof FormData) {
      const form = new UndiciFormData();
      for (const [key, value] of options.body.entries()) {
        if (typeof value === 'string') form.append(key, value);
        else form.append(key, value, value.name);
      }
      init.body = form;
    }
    return (await undiciFetch(targetUrl, init)) as unknown as Response;
  }
  return fetch(targetUrl, requestOptions);
}
