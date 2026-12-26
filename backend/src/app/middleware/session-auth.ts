import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { errorEnvelope } from '../http/envelope.ts';

const FORBIDDEN_TOKEN_QUERY_KEYS = new Set(['token', 'sessiontoken', 'session_token', 'access_token']);

function getConfiguredSessionToken(): string {
  return String(process.env.APP_SESSION_TOKEN || '').trim();
}

export function isSessionAuthEnabled(): boolean {
  return getConfiguredSessionToken().length > 0;
}

function constantTimeTokenMatch(expected: string, candidate: string): boolean {
  if (!expected || !candidate) return false;
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, candidateDigest);
}

function hasForbiddenTokenQueryParam(req: Request): boolean {
  const query = req.query;
  if (!query || typeof query !== 'object') return false;
  return Object.keys(query).some((key) => FORBIDDEN_TOKEN_QUERY_KEYS.has(key.trim().toLowerCase()));
}

function extractHeaderToken(req: Request): string {
  const authHeader = req.get('authorization');
  if (typeof authHeader === 'string') {
    const trimmed = authHeader.trim();
    if (/^bearer\s+/i.test(trimmed)) {
      return trimmed.replace(/^bearer\s+/i, '').trim();
    }
  }

  const sessionHeader = req.get('x-studio-session-token');
  if (typeof sessionHeader === 'string' && sessionHeader.trim()) {
    return sessionHeader.trim();
  }

  return '';
}

export function sessionAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  const expectedToken = getConfiguredSessionToken();
  if (!expectedToken) {
    next();
    return;
  }

  if (req.method === 'OPTIONS') {
    next();
    return;
  }

  if (hasForbiddenTokenQueryParam(req)) {
    res.status(401).json(
      errorEnvelope({
        code: 'SESSION_TOKEN_IN_URL_FORBIDDEN',
        message: '会话凭据禁止通过 URL 参数传递',
      }),
    );
    return;
  }

  const candidate = extractHeaderToken(req);
  if (!constantTimeTokenMatch(expectedToken, candidate)) {
    res.status(401).json(
      errorEnvelope({
        code: 'UNAUTHORIZED',
        message: '本地引擎会话凭据缺失或无效',
      }),
    );
    return;
  }

  next();
}
