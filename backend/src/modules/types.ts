import type { RequestScope } from '../platform/runtime/request-scope.ts';

export type PlainObject = Record<string, unknown>;

export type RequestLike = {
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  params?: Record<string, string>;
  query?: Record<string, unknown>;
  file?: {
    filename?: string;
    mimetype?: string;
    originalname?: string;
    path?: string;
    size?: number;
  };
  on: (event: 'aborted', listener: () => void) => unknown;
  off?: (event: 'aborted', listener: () => void) => unknown;
  scope?: RequestScope;
};

export type ResponseLike = {
  json(data: unknown): unknown;
  status?: (code: number) => ResponseLike;
  setHeader?: (name: string, value: string | number | readonly string[]) => unknown;
  flushHeaders?: () => void;
  on: (event: 'close' | 'finish', listener: () => void) => unknown;
  off?: (event: 'close' | 'finish', listener: () => void) => unknown;
  write: (chunk: string | Uint8Array) => boolean;
  writeHead: (statusCode: number, headers?: Record<string, string | number | readonly string[]>) => unknown;
  end: (chunk?: unknown) => unknown;
  writableEnded: boolean;
  destroyed?: boolean;
};

export type NextFunctionLike = (error?: unknown) => void;
