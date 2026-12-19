import type { Edge, Node } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { generationParameterPatch, generationParameterText } from '@/domains/workflow/lib/generationReuse';
import { filterAiInputSlots } from '@/domains/workflow/lib/store/helpers';
import { catModel } from '@/shared/providers/model-family';
import {
  resolveVideoModelCapabilities,
  resolveVideoModelFamily,
  supportsVideoDuration,
} from '@/shared/workflow/video-capabilities';

describe('mainstream video model classification & capabilities', () => {
  it('classifies Kling, HappyWan, Wan2.x, Sora, Veo, Vidu, Runway, Hailuo, Luma as video models', () => {
    const videoIds = [
      'kling-v2-1-master',
      'kling-o1',
      'happywan-2.6-pro',
      'wan2.6-i2v-plus',
      'wanx2.1-t2v-turbo',
      'sora-2-pro',
      'veo-3.1-generate-001',
      'viduq2-pro',
      'gen4_turbo',
      'hailuo-2.3',
      'luma-ray-2',
      'doubao-seedance-2-5-260628',
    ];
    for (const id of videoIds) {
      expect(catModel(id), id).toBe('video');
    }
    expect(catModel('wanx-v1-t2i')).toBe('image');
  });

  it('resolves accurate families and capabilities for mainstream video models', () => {
    expect(resolveVideoModelFamily('kling-v2-6-pro')).toBe('kling');
    expect(resolveVideoModelCapabilities('kling-v2-6-pro').firstLastFrame).toBe(true);
    expect(resolveVideoModelCapabilities('kling-v2-6-pro').generateAudio).toBe(true);

    expect(resolveVideoModelFamily('happywan-2.6-pro')).toBe('wan');
    expect(resolveVideoModelCapabilities('happywan-2.6-pro').durations).toEqual([5, 10, 15]);
    expect(resolveVideoModelCapabilities('happywan-2.6-pro').maxReferenceVideos).toBe(2);
    expect(resolveVideoModelCapabilities('happywan-2.6-pro').referenceAudio?.maxCount).toBe(1);

    expect(resolveVideoModelFamily('sora-2')).toBe('sora');
    expect(supportsVideoDuration('sora-2', 8)).toBe(true);
    expect(supportsVideoDuration('sora-2', -1)).toBe(false);

    expect(resolveVideoModelFamily('veo-3.0-generate-001')).toBe('veo');
    expect(resolveVideoModelCapabilities('veo-3.0-generate-001').durations).toEqual([4, 6, 8]);

    expect(resolveVideoModelFamily('viduq2-pro')).toBe('vidu');
    expect(resolveVideoModelCapabilities('viduq2-pro').maxReferenceImages).toBe(7);

    expect(resolveVideoModelFamily('gen4_turbo')).toBe('runway');
    expect(resolveVideoModelFamily('hailuo-02')).toBe('hailuo');
  });
});

describe('multi-video & multi-audio slot filtering', () => {
  it('accepts multiple reference videos and audios up to model capabilities instead of truncating at 1', () => {
    const nodes: Node[] = [
      {
        id: 'io-1',
        type: 'io',
        position: { x: 0, y: 0 },
        data: {
          content: ['/api/files/v1.mp4', '/api/files/v2.mp4', '/api/files/a1.mp3', '/api/files/a2.mp3'],
          _fileIds: [1, 2, 3, 4],
          _fileKinds: ['video', 'video', 'audio', 'audio'],
          _fileNames: ['v1.mp4', 'v2.mp4', 'a1.mp3', 'a2.mp3'],
        },
      },
      {
        id: 'ai-video',
        type: 'ai',
        position: { x: 300, y: 0 },
        data: {
          mode: 'video',
          model: 'doubao-seedance-2-5-260628',
        },
      },
    ];
    const edges: Edge[] = [
      { id: 'e1', source: 'io-1', sourceHandle: 'result', target: 'ai-video', targetHandle: 'input' },
    ];

    const filtered = filterAiInputSlots('ai-video', 'video', edges, nodes);
    const videos = filtered.acceptedSlots.filter((slot) => slot.type === 'video');
    const audios = filtered.acceptedSlots.filter((slot) => slot.type === 'audio');
    expect(videos).toHaveLength(2);
    expect(audios).toHaveLength(2);
  });
});

describe('video generationReuse special values', () => {
  it('formats adaptive ratio and auto duration cleanly and maps adaptive back to auto on reuse', () => {
    expect(generationParameterText('ratio', 'adaptive')).toBe('自适应');
    expect(generationParameterText('duration', -1)).toBe('自动');

    const patch = generationParameterPatch({
      version: 1,
      runId: 'run-1',
      workflowId: 'wf-1',
      nodeId: 'ai-video',
      createdAt: Date.now(),
      prompt: 'test',
      parameters: {
        model: 'doubao-seedance-2-5-260628',
        mode: 'video',
        ratio: 'adaptive',
        duration: -1,
        videoResolution: '1080p',
      },
      references: [],
    });
    expect(patch.ratio).toBe('auto');
    expect(patch.duration).toBe(-1);
    expect(patch.videoResolution).toBe('1080p');
  });
});
