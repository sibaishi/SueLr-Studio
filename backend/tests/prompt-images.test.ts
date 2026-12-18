import assert from 'node:assert/strict';
import test from 'node:test';
import { collectInputs } from '../src/engine/executor-helpers.ts';
import { buildGeminiImageParts } from '../src/engine/helpers/imageGenGemini.ts';
import { buildChatImageRequestBody } from '../src/engine/helpers/imageGenGeneric.ts';
import { execute } from '../src/engine/nodes/ai/index.ts';
import { renderImageReferences } from '../src/engine/nodes/ai/prompt-images.ts';

const red = 'data:image/png;base64,YQ==';
const blue = 'data:image/png;base64,Yg==';
const node = {
  id: 'ai',
  type: 'ai',
  data: {
    mode: 'image',
    prompt: '用@image1替换@image2',
    promptImageRefs: [
      { offset: 1, id: 'a/f1' },
      { offset: 10, id: 'a/f2' },
    ],
  },
};
const edge = { id: 'a', source: 'source', sourceHandle: 'result', target: 'ai', targetHandle: 'input' };

test('matches mixed single-edge inputs by file ID and fails closed when one disappears', async () => {
  const source = { id: 'source', type: 'io', data: { _rawImageIds: [2, 1] } };
  const inputs = collectInputs(node, [edge], { source: { result: ['提示', blue, red] } }, [source, node]);
  assert.deepEqual(inputs._inputImageIds, [['a/f2', 'a/f1']]);
  assert.equal(renderImageReferences(node.data, inputs._inputImageIds[0]).prompt, '用第2张参考图替换第1张参考图');
  source.data._rawImageIds = [2];
  const missing = collectInputs(node, [edge], { source: { result: blue } }, [source, node]);
  await assert.rejects(execute(node, missing, {}, undefined), /@image1 已失效/);
});

test('uses frame roles only in frame mode and protects literal text', () => {
  const data = { ...node.data, mode: 'video', model: 'seedance-2.5', firstLastFrame: true };
  assert.equal(renderImageReferences(data, ['a/f2', 'a/f1']).prompt, '用尾帧替换首帧');
  assert.equal(
    renderImageReferences({ ...data, firstLastFrame: false }, ['a/f2', 'a/f1']).prompt,
    '用第2张参考图替换第1张参考图',
  );
  assert.equal(renderImageReferences({ prompt: 'a@image1.com @image2test' }, []).numbered, false);
});

test('Gemini and chat interleave labels only for explicitly numbered image requests', () => {
  const payload = { prompt: '第2张参考图', image: [blue, red], numberImages: true };
  const parts = buildGeminiImageParts(payload.prompt, payload.image, payload);
  assert.deepEqual(
    parts.map((part) => ('text' in part ? part.text : 'inlineData' in part ? part.inlineData.data : '')),
    [payload.prompt, '第1张参考图', 'Yg==', '第2张参考图', 'YQ=='],
  );
  assert.equal(buildGeminiImageParts('普通提示', [red]).length, 2);
  const content = buildChatImageRequestBody(payload).messages[0].content;
  assert.deepEqual(content.slice(1), [
    { type: 'text', text: '第1张参考图' },
    { type: 'image_url', image_url: { url: blue } },
    { type: 'text', text: '第2张参考图' },
    { type: 'image_url', image_url: { url: red } },
  ]);
});
