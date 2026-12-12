import { describe, expect, it } from 'vitest';
import { imageMentions } from '@/shared/workflow/prompt-images';
import { buildWorkflowPayload, filterAiInputSlots, normalizeNodes } from '@/domains/workflow/lib/store/helpers';
import { remapImageBindings } from '@/domains/workflow/lib/promptImageBindings';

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
