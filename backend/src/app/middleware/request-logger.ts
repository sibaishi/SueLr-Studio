import { createLogger } from '../../platform/logging/logger.ts';

type NextFunction = (error?: unknown) => void;

interface RequestLoggerRequest {
  method: string;
  originalUrl: string;
}

interface RequestLoggerResponse {
  statusCode: number;
  on(event: 'finish', listener: () => void): unknown;
}

const requestLogger = createLogger({ module: 'http' });
const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'sessiontoken',
  'session_token',
  'access_token',
  'apikey',
  'api_key',
  'key',
]);

function sanitizePathForLog(rawUrl: string): string {
  const queryIndex = rawUrl.indexOf('?');
  if (queryIndex === -1) return rawUrl;

  const pathname = rawUrl.slice(0, queryIndex);
  const queryString = rawUrl.slice(queryIndex + 1);
  if (!queryString) return pathname;

  const params = new URLSearchParams(queryString);
  let redacted = false;
  for (const key of [...params.keys()]) {
    if (SENSITIVE_QUERY_KEYS.has(key.trim().toLowerCase())) {
      params.set(key, '[REDACTED]');
      redacted = true;
    }
  }
  return redacted ? `${pathname}?${params.toString()}` : rawUrl;
}

export function requestLoggerMiddleware(
  req: RequestLoggerRequest,
  res: RequestLoggerResponse,
  next: NextFunction,
): void {
  const startedAt = Date.now();
  const safePath = sanitizePathForLog(req.originalUrl);
  requestLogger.info('request started', {
    method: req.method,
    path: safePath,
  });

  res.on('finish', () => {
    requestLogger.info('request finished', {
      method: req.method,
      path: safePath,
      status: res.statusCode,
      durationMs: Date.now() - startedAt,
    });
  });

  next();
}
