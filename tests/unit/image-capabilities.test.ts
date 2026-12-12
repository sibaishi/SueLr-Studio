import {
  resolveImageModelCapabilities,
  supportsImage8k,
  supportsImageResolution,
} from '@/shared/workflow/image-capabilities';
import { describe, expect, it } from 'vitest';

describe('image model capabilities', () => {
  it('adds 8K for Nano Banana 3 aliases', () => {
    for (const modelId of [
      'nano-banana-3',
      'nano-banana-3-pro',
      'google/nano_banana_3',
      'gemini-nano-banana-3',
      'gemini-nano-banana-3-preview',
    ]) {
      expect(supportsImage8k(modelId)).toBe(true);
      expect(resolveImageModelCapabilities(modelId).resolutions).toContain('8k');
      expect(supportsImageResolution(modelId, '8k')).toBe(true);
    }
  });

  it('does not offer 8K for regular Gemini 3 image models', () => {
    for (const modelId of ['gemini-3-pro-image-preview', 'gemini-3.1-flash-image-preview', 'gemini-3.0-image']) {
      expect(supportsImage8k(modelId)).toBe(false);
      expect(supportsImageResolution(modelId, '8k')).toBe(false);
    }
  });

  it('keeps other image models at 4K', () => {
    for (const modelId of ['doubao-seedream-4-5-251128', 'gpt-image-2', 'nano-banana-2']) {
      expect(supportsImage8k(modelId)).toBe(false);
      expect(resolveImageModelCapabilities(modelId).resolutions).toEqual(['auto', '512px', '1k', '2k', '4k']);
      expect(supportsImageResolution(modelId, '8k')).toBe(false);
    }
  });

  it('limits Seedream 5.5 to the default 1.5K tier, 2K and 4K even with a connection prefix', () => {
    for (const id of ['default::seedream-5.5', 'seedream-5.5']) {
      expect(resolveImageModelCapabilities(id).resolutions).toEqual(['auto', '2k', '4k']);
      expect(supportsImageResolution(id, '1k')).toBe(false);
    }
    expect(supportsImageResolution('seedream-5.5-preview', '1k')).toBe(true);
  });

  it('always allows automatic resolution', () => {
    expect(supportsImageResolution('gpt-image-2', 'auto')).toBe(true);
    expect(supportsImageResolution('nano-banana-3', 'auto')).toBe(true);
  });
});
