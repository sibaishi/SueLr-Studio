import { describe, expect, it } from 'vitest';
import {
  getNodeVisualMeta,
  normalizeSelectedOutputIndices,
  resolveAiPrimaryMode,
  resolveAiRuntimeMode,
  resolveIoKind,
  selectOutputSubset,
} from '@/domains/workflow/lib/nodeModality';

describe('nodeModality contracts', () => {
  it('treats freshly created AI nodes as untyped blank state until explicitly selected', () => {
    expect(resolveAiRuntimeMode({})).toBeNull();
    expect(resolveAiPrimaryMode({})).toBeNull();
    expect(getNodeVisualMeta('ai', {})).toMatchObject({
      kind: null,
      defaultLabel: 'AI',
      typeBadge: '待选型',
    });
  });

  it('groups midjourney runtime mode under image primary modality while preserving backend mode', () => {
    expect(resolveAiRuntimeMode({ mode: 'midjourney', model: 'mj-v7' })).toBe('midjourney');
    expect(resolveAiPrimaryMode({ mode: 'midjourney', model: 'mj-v7' })).toBe('image');
    expect(getNodeVisualMeta('ai', { mode: 'midjourney', model: 'mj-v7' })).toMatchObject({
      kind: 'image',
      defaultLabel: '图像 AI',
      typeBadge: 'MJ',
    });
  });

  it('infers legacy configured AI nodes without explicit mode', () => {
    expect(resolveAiRuntimeMode({ model: 'gpt-4o' })).toBe('chat');
    expect(resolveAiRuntimeMode({ imageTaskMode: 'relight' })).toBe('image');
    expect(resolveAiRuntimeMode({ voice: 'nova' })).toBe('audio');
  });

  it('resolves IO node kinds cleanly from actual content or upstream and returns null when cleared', () => {
    expect(resolveIoKind({})).toBeNull();
    expect(resolveIoKind({ ioKind: 'image' })).toBeNull();
    expect(resolveIoKind({ text: 'hello world' })).toBe('text');
    expect(
      resolveIoKind({
        content: ['/api/files/1/a.png', '/api/files/2/b.png'],
        _fileKinds: ['image', 'image'],
      }),
    ).toBe('image');
    expect(
      resolveIoKind({
        text: 'caption',
        content: ['/api/files/1/a.png'],
        _fileKinds: ['image'],
      }),
    ).toBe('mixed');
    expect(resolveIoKind({}, ['video', 'video'])).toBe('video');
  });

  it('defaults to full downstream output flow and only narrows when a valid manual subset is chosen', () => {
    const outputs = ['img1', 'img2', 'img3', 'img4'];
    expect(normalizeSelectedOutputIndices(undefined, outputs.length)).toBeNull();
    expect(normalizeSelectedOutputIndices([], outputs.length)).toBeNull();
    expect(normalizeSelectedOutputIndices([0, 1, 2, 3], outputs.length)).toBeNull();
    expect(selectOutputSubset(outputs, undefined)).toEqual(outputs);

    expect(normalizeSelectedOutputIndices([2, 0, 2, 99, -1], outputs.length)).toEqual([0, 2]);
    expect(selectOutputSubset(outputs, [2, 0])).toEqual(['img1', 'img3']);
  });
});
