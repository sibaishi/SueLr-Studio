import {
  getVideoDurationValues,
  isSeedance2Model,
  isSeedanceModel,
  normalizeVideoModelId,
  resolveSeedanceVersion,
  resolveVideoModelCapabilities,
  supportsVideoDuration,
  supportsVideoRatio,
  supportsVideoResolution,
} from '@/shared/workflow/video-capabilities';
import { describe, expect, it } from 'vitest';

describe('video model capabilities', () => {
  it('normalizes model ids with spaces and casing', () => {
    expect(normalizeVideoModelId(' Doubao - Seedance - 2 - 0 ')).toBe('doubao-seedance-2-0');
    expect(isSeedanceModel('doubao-seedance-2-0-260128')).toBe(true);
    expect(isSeedance2Model('doubao-seedance-2-0-260128')).toBe(true);
    expect(isSeedance2Model('doubao-seedance-1-0-pro-250528')).toBe(false);
  });

  it('matches the official Seedance 2.0 capability table', () => {
    const capabilities = resolveVideoModelCapabilities('doubao-seedance-2-0-260128');
    expect(capabilities.durations).toBeNull();
    expect(capabilities.durationMax).toBe(15);
    expect(capabilities.allowAutoDuration).toBe(true);
    expect(capabilities.resolutions).toEqual(['auto', '480p', '720p', '1080p', '4k']);
    expect(capabilities.ratios).toContain('21:9');
    expect(capabilities.firstLastFrame).toBe(true);
    expect(capabilities.maxReferenceImages).toBe(9);
    expect(capabilities.maxReferenceVideos).toBe(3);
    expect(capabilities.generateAudio).toBe(true);
    expect(capabilities.watermark).toBe(true);
    expect(capabilities.referenceAudio).toEqual({
      maxCount: 3,
      minSeconds: 2,
      maxSeconds: 15,
      maxTotalSeconds: 15,
    });
  });

  it('matches the official Seedance 2.5 capability table', () => {
    const standard = resolveVideoModelCapabilities('doubao-seedance-2-5-260628');
    expect(standard.durationMax).toBe(30);
    expect(standard.resolutions).toEqual(['auto', '480p', '720p', '1080p', '4k']);
    expect(standard.maxReferenceImages).toBe(30);
    expect(standard.maxReferenceVideos).toBe(10);
    expect(standard.referenceAudio).toEqual({
      maxCount: 10,
      minSeconds: 2,
      maxSeconds: 30,
      maxTotalSeconds: 30,
    });

    const flash = resolveVideoModelCapabilities('doubao-seedance-2-5-flash-260628');
    expect(flash.durationMax).toBe(30);
    expect(flash.resolutions).toEqual(['auto', '480p', '720p']);
    expect(flash.maxReferenceImages).toBe(10);
    expect(flash.maxReferenceVideos).toBe(5);
    expect(flash.referenceAudio).toEqual({
      maxCount: 5,
      minSeconds: 2,
      maxSeconds: 30,
      maxTotalSeconds: 30,
    });
  });

  it('keeps the fast and mini variants at two resolution tiers', () => {
    for (const modelId of ['doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260128']) {
      const capabilities = resolveVideoModelCapabilities(modelId);
      expect(capabilities.resolutions).toEqual(['auto', '480p', '720p']);
      expect(capabilities.durationMax).toBe(15);
      expect(supportsVideoResolution(modelId, '1080p')).toBe(false);
      expect(supportsVideoDuration(modelId, 15)).toBe(true);
    }
  });

  it('describes the legacy Seedance 1.0 family', () => {
    const lite = resolveVideoModelCapabilities('doubao-seedance-1-0-lite-i2v-250428');
    expect(lite.durations).toEqual([5, 10]);
    expect(lite.allowAutoDuration).toBe(false);
    expect(lite.resolutions).toEqual(['auto', '480p', '720p']);
    expect(lite.firstLastFrame).toBe(false);
    expect(lite.generateAudio).toBe(false);

    const pro = resolveVideoModelCapabilities('doubao-seedance-1-0-pro-250528');
    expect(pro.resolutions).toEqual(['auto', '720p', '1080p']);

    const proFast = resolveVideoModelCapabilities('doubao-seedance-1-0-pro-fast-251015');
    expect(proFast.resolutions).toEqual(['auto', '720p']);
  });

  it('falls back to conservative generic capabilities for unknown models', () => {
    const capabilities = resolveVideoModelCapabilities('cogvideox');
    expect(capabilities.resolutions).toEqual([]);
    expect(capabilities.firstLastFrame).toBe(false);
    expect(capabilities.watermark).toBe(false);
    expect(capabilities.generateAudio).toBe(false);
    expect(getVideoDurationValues('cogvideox')).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it('answers capability questions used by the parameter panel', () => {
    expect(supportsVideoDuration('doubao-seedance-1-0-pro-250528', 7)).toBe(false);
    expect(supportsVideoDuration('doubao-seedance-1-0-pro-250528', 10)).toBe(true);
    expect(supportsVideoDuration('doubao-seedance-1-0-pro-250528', -1)).toBe(false);
    expect(supportsVideoDuration('doubao-seedance-2-0-260128', -1)).toBe(true);
    expect(supportsVideoDuration('doubao-seedance-2-0-260128', 15)).toBe(true);
    expect(supportsVideoDuration('doubao-seedance-2-0-260128', 16)).toBe(false);
    expect(supportsVideoDuration('doubao-seedance-2-5-260628', 30)).toBe(true);
    expect(supportsVideoDuration('doubao-seedance-2-5-260628', 31)).toBe(false);
    expect(supportsVideoRatio('doubao-seedance-2-0-260128', '21:9')).toBe(true);
    expect(supportsVideoRatio('cogvideox', '21:9')).toBe(false);
    expect(supportsVideoResolution('doubao-seedance-1-0-lite-i2v-250428', '1080p')).toBe(false);
    expect(supportsVideoResolution('doubao-seedance-2-0-260128', '4k')).toBe(true);
    expect(supportsVideoResolution('doubao-seedance-2-0-fast-260128', '4k')).toBe(false);
  });

  it('resolves Seedance versions from model ids', () => {
    expect(resolveSeedanceVersion('doubao-seedance-2-5-260628')).toBe('2.5');
    expect(resolveSeedanceVersion('doubao-seedance-2-0-260128')).toBe('2.0');
    expect(resolveSeedanceVersion('doubao-seedance-1-0-pro-250528')).toBe('1.0');
    expect(resolveSeedanceVersion('cogvideox')).toBe('');
  });

  it('recognizes third-party relay aliases with dotted versions', () => {
    expect(resolveSeedanceVersion('seedance2.5（满血版）')).toBe('2.5');
    expect(resolveSeedanceVersion('seedance2.5（满血版-按秒）')).toBe('2.5');
    expect(resolveSeedanceVersion('seedance 2.5')).toBe('2.5');
    expect(resolveSeedanceVersion('seedance-2.5')).toBe('2.5');
    expect(resolveSeedanceVersion('seedance2.0（满血版）')).toBe('2.0');
    expect(resolveSeedanceVersion('seedance250428')).toBe('2.0');
    expect(supportsVideoDuration('seedance2.5（满血版）', 30)).toBe(true);
    expect(supportsVideoDuration('seedance2.5（满血版）', 31)).toBe(false);
    expect(supportsVideoDuration('seedance2.0（满血版）', 15)).toBe(true);
    expect(supportsVideoDuration('seedance2.0（满血版）', 16)).toBe(false);
  });
});
