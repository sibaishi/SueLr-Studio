import {
  resolveImageModelCapabilities,
  supportsImage8k,
  supportsImageResolution,
} from '@/shared/workflow/image-capabilities';
import { describe, expect, it } from 'vitest';

describe('image model capabilities', () => {
  it('adds 8K only for Nano Banana 3 and Gemini 3 image models', () => {
    for (const modelId of [
      'nano-banana-3',
      'nano-banana-3-pro',
      'google/nano_banana_3',
      'gemini-3-pro-image-preview',
      'gemini-3.0-image',
    ]) {
      expect(supportsImage8k(modelId)).toBe(true);
      expect(resolveImageModelCapabilities(modelId).resolutions).toContain('8k');
      expect(supportsImageResolution(modelId, '8k')).toBe(true);
    }
  });

  it('keeps other image models at 4K', () => {
    for (const modelId of ['doubao-seedream-4-5-251128', 'gpt-image-2', 'nano-banana-2']) {
      expect(supportsImage8k(modelId)).toBe(false);
      expect(resolveImageModelCapabilities(modelId).resolutions).toEqual(['auto', '512px', '1k', '2k', '4k']);
      expect(supportsImageResolution(modelId, '8k')).toBe(false);
    }
  });

  it('always allows automatic resolution', () => {
    expect(supportsImageResolution('gpt-image-2', 'auto')).toBe(true);
    expect(supportsImageResolution('nano-banana-3', 'auto')).toBe(true);
  });
});
