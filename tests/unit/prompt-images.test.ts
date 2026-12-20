import { describe, expect, it } from 'vitest';
import { refreshImageBindings, remapImageBindings } from '@/domains/workflow/lib/promptImageBindings';
import { buildWorkflowPayload, filterAiInputSlots, normalizeNodes } from '@/domains/workflow/lib/store/helpers';
import { imageMentions, promptMentions, referenceIds } from '@/shared/workflow/prompt-images';

const nodes = [
  {
    id: 'src',
    type: 'io',
    position: { x: 0, y: 0 },
    data: { _fileIds: [20, 30], _fileKinds: ['image', 'image'], _fileOrder: [30, 20] },
  },
  {
    id: 'ai',
    type: 'ai',
    position: { x: 400, y: 0 },
    data: {
      mode: 'image',
      prompt: '🎞@image1和@image1',
      promptImageRefs: [
        { offset: 2, id: 'a/f20' },
        { offset: 10, id: 'a/f20' },
      ],
      inputOrder: { image: ['a'] },
    },
  },
];
const edges = [{ id: 'a', source: 'src', sourceHandle: 'result', target: 'ai', targetHandle: 'input' }];

describe('prompt image references', () => {
  it('preserves file identity and repeated references in saved workflows and copies', () => {
    const restored = normalizeNodes(
      JSON.parse(JSON.stringify(buildWorkflowPayload('test', 'test', nodes, edges))).nodes,
    );
    const slots = filterAiInputSlots('ai', 'image', edges, restored).acceptedSlots;
    expect(slots.map((s) => s.id)).toEqual(['a/f30', 'a/f20']);
    const data = restored[1].data;
    expect(
      imageMentions(
        String(data.prompt),
        data.promptImageRefs,
        slots.map((s) => s.id),
      ).map((m) => m.number),
    ).toEqual([2, 2]);
    const copy = remapImageBindings(restored, new Map([['a', 'b']]));
    expect(copy[1].data.promptImageRefs).toEqual([
      { offset: 2, id: 'b/f20' },
      { offset: 10, id: 'b/f20' },
    ]);
    expect(copy[1].data.inputOrder).toEqual({ image: ['b'] });
    expect(data.inputOrder).toEqual({ image: ['a'] });
  });

  it('distinguishes 1 from 10 and never silently reassigns an invalid binding', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `key-${i}`);
    expect(imageMentions('@image10，@image1', [], ids).map((m) => m.number)).toEqual([10, 1]);
    expect(imageMentions('@image1', [{ offset: 0, id: 'missing' }], ids)[0].number).toBe(0);
  });
});

describe('multimodal prompt references', () => {
  it('reorders text and media independently, preserving system prompt identities when copied', () => {
    const source = {
      ...nodes[0],
      data: { text: '稿件', _fileIds: [2, 3, 4], _fileKinds: ['video', 'video', 'audio'], _fileOrder: [3, 2, 4] },
    };
    const other = { ...source, id: 'other', data: { text: '风格' } };
    const target = {
      ...nodes[1],
      data: {
        mode: 'video',
        model: 'seedance-2.5',
        inputOrder: { text: ['b', 'a'] },
        prompt: '@text1@video1@audio1',
        promptRefs: [
          { offset: 0, id: 'a/text' },
          { offset: 6, id: 'a/f2' },
          { offset: 13, id: 'a/f4' },
        ],
        systemPrompt: '依据@text2',
        systemPromptRefs: [{ offset: 2, id: 'b/text' }],
      },
    };
    const connections = [...edges, { ...edges[0], id: 'b', source: 'other' }];
    const refreshed = refreshImageBindings([source, other, target], connections);
    expect(refreshed[2].data.prompt).toBe('@text2@video2@audio1');
    expect(refreshed[2].data.systemPrompt).toBe('依据@text1');
    const copied = remapImageBindings(
      refreshed,
      new Map([
        ['a', 'x'],
        ['b', 'y'],
      ]),
    );
    expect(copied[2].data.promptRefs).toMatchObject([{ id: 'x/text' }, { id: 'x/f2' }, { id: 'x/f4' }]);
    expect(copied[2].data.systemPromptRefs).toMatchObject([{ id: 'y/text' }]);
    const ids = referenceIds(filterAiInputSlots('ai', 'chat', edges, refreshed).acceptedSlots);
    expect(promptMentions('依据@text1', refreshed[2].data.systemPromptRefs, ids)[0].number).toBe(0);
  });
});
