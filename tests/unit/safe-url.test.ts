import { describe, expect, it } from 'vitest';
import { toSafeHref } from '@/shared/runtime';

describe('toSafeHref', () => {
  it('allows relative paths, http(s), blob, and non-executable media data URLs', () => {
    expect(toSafeHref('/api/outputs/images/a.png')).toBe('/api/outputs/images/a.png');
    expect(toSafeHref('./preview.png')).toBe('./preview.png');
    expect(toSafeHref('https://example.com/file.mp4')).toBe('https://example.com/file.mp4');
    expect(toSafeHref('http://127.0.0.1:3001/api/files/demo.png')).toBe('http://127.0.0.1:3001/api/files/demo.png');
    expect(toSafeHref('blob:http://127.0.0.1:5173/1234')).toBe('blob:http://127.0.0.1:5173/1234');
    expect(toSafeHref('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(toSafeHref('data:application/pdf;base64,AAAA')).toBe('data:application/pdf;base64,AAAA');
  });

  it('rejects javascript, vbscript, protocol-relative, html data, and svg data URLs', () => {
    expect(toSafeHref('')).toBeUndefined();
    expect(toSafeHref(null)).toBeUndefined();
    expect(toSafeHref('javascript:alert(1)')).toBeUndefined();
    expect(toSafeHref('  JaVaScRiPt:alert(1)')).toBeUndefined();
    expect(toSafeHref('vbscript:msgbox(1)')).toBeUndefined();
    expect(toSafeHref('//evil.example/payload.js')).toBeUndefined();
    expect(toSafeHref('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(toSafeHref('data:image/svg+xml;base64,PHN2Zz4=')).toBeUndefined();
  });
});
