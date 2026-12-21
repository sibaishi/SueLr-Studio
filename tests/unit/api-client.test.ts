import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, normalizeEnvelope } from '@/shared/api/client';

describe('apiRequest', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('presents validation constraints with field labels and keeps the original detail', () => {
    const error = { code: 'VALIDATION_ERROR', message: 'width 必须在 16 到 4096 之间' };
    expect(normalizeEnvelope({ success: false, error })).toMatchObject({
      error: '「宽度」必须在 16 到 4096 之间。',
      errorCode: 'VALIDATION_ERROR',
      errorDetails: { message: error.message },
    });
    expect(normalizeEnvelope({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: '请求体必须为对象' },
    }).error).toBe('请检查输入后重试。');
    expect(normalizeEnvelope({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Midjourney 提示词不能为空' },
    }).error).toBe('Midjourney 提示词不能为空');
  });

  it('reports HTML responses with request and response context', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!DOCTYPE html><html><body>Proxy Error</body></html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
      ),
    );

    const result = await apiRequest('/api/workflows');

    expect(result).toMatchObject({
      success: false,
      status: 502,
    });
    expect(result.error).toContain('非 JSON 响应');
    expect(result.error).toContain('HTTP 502');
    expect(result.error).toContain('/api/workflows');
    expect(result.error).toContain('text/html');
    expect(result.error).toContain('Proxy Error');
    expect(result.error).not.toContain("Unexpected token '<'");
  });

  it('reports non-JSON bodies even when the HTTP status is successful', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!DOCTYPE html><html><body>Application shell</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    );

    const result = await apiRequest('/api/status');

    expect(result.success).toBe(false);
    expect(result.status).toBe(200);
    expect(result.error).toContain('Application shell');
  });
});
