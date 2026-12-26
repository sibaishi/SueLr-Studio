import assert from 'node:assert/strict';
import test from 'node:test';
import { collectInputs } from '../src/engine/executor-helpers.ts';
import { buildGeminiImageParts } from '../src/engine/helpers/imageGenGemini.ts';
import { buildChatImageRequestBody } from '../src/engine/helpers/imageGenGeneric.ts';
import { normalizeProjectModels } from '../src/engine/helpers/projectModels.ts';
import { execute } from '../src/engine/nodes/ai/index.ts';
import { renderImageReferences } from '../src/engine/nodes/ai/prompt-images.ts';
import { getProviderAdapter } from '../src/platform/providers/index.ts';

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

test('system prompt binds reordered text, preserves literal upstream content and appends only unused input', async (t) => {
  const adapter = getProviderAdapter();
  const messages: unknown[] = [];
  t.mock.method(adapter, 'jsonRequest', async ({ body }: Parameters<typeof adapter.jsonRequest>[0]) => {
    messages.push((body as { messages: { content: unknown }[] }).messages[0].content);
    return Response.json({ choices: [{ message: { content: '通过' } }] });
  });
  const config = {
    apiKey: 'mock',
    baseUrl: 'https://example.com',
    projectModels: normalizeProjectModels([{ modelId: 'demo-chat', type: 'chat' }]),
  };
  const chat = {
    id: 'ai',
    type: 'ai',
    data: {
      mode: 'chat',
      model: 'demo-chat',
      systemPrompt: '检查@text1，风格为{{风格}}。',
      systemPromptRefs: [{ offset: 2, id: 'a/text' }],
      inputOrder: { text: ['b', 'a', 'c'] },
      prompt: '@video1',
      promptRefs: [{ offset: 0, id: 'missing' }],
    },
  };
  const sources = ['素材', '风格', '备注'].map((label, i) => ({ id: 'abc'[i], type: 'io', data: { label } }));
  const edges = sources.map(({ id }) => ({ ...edge, id, source: id }));
  const outputs = { a: { result: '原文@text2 {{风格}}' }, b: { result: '简洁' }, c: { result: '补充' } };
  const inputs = collectInputs(chat, edges, outputs, sources);
  await execute(chat, inputs, config, undefined);
  assert.equal(messages[0], '检查原文@text2 {{风格}}，风格为简洁。\n补充');
  assert.equal(chat.data.systemPrompt, '检查@text1，风格为{{风格}}。');
  const legacy = {
    ...chat,
    data: {
      ...chat.data,
      prompt: '{{1}}\n{{2}}',
      promptRefs: undefined,
      systemPrompt: '根据{{IO}}写作，参考@image1',
      systemPromptRefs: [],
    },
  };
  await execute(
    legacy,
    collectInputs(legacy, [edges[0]], { a: { result: ['标题', red] } }, [{ id: 'a', type: 'io' }]),
    config,
    undefined,
  );
  assert.deepEqual(messages[1], [
    { type: 'text', text: '根据标题写作，参考第1张参考图\n' },
    { type: 'image_url', image_url: { url: red } },
  ]);
  await assert.rejects(
    execute(chat, collectInputs(chat, edges.slice(1), outputs, sources), config, undefined),
    /@text1 已失效/,
  );
  assert.equal(messages.length, 2);
});

test('video generation uses per-type media order and rejects removed audio before dispatch', async (t) => {
  const adapter = getProviderAdapter();
  let payload: unknown;
  t.mock.method(adapter, 'jsonRequest', async ({ body }: Parameters<typeof adapter.jsonRequest>[0]) => {
    payload = body;
    throw new Error('mock submission');
  });
  const model = 'doubao-seedance-2-0-260128';
  const config = {
    apiKey: 'mock',
    baseUrl: 'https://example.com',
    projectModels: normalizeProjectModels([{ modelId: model, type: 'video' }]),
  };
  const prompt = '@text1@image1@video1@audio1';
  const video = {
    id: 'ai',
    type: 'ai',
    data: {
      mode: 'video',
      model,
      prompt,
      promptRefs: [
        { offset: 0, id: 'a/text' },
        { offset: 6, id: 'a/f1' },
        { offset: 13, id: 'a/f2' },
        { offset: 20, id: 'a/f4' },
      ],
    },
  };
  const videos = ['data:video/mp4;base64,Yg==', 'data:video/mp4;base64,YQ=='];
  const audio = 'data:audio/mp3;base64,YXVkaW8=';
  const source = { id: 'source', type: 'io', data: { _rawImageIds: [1], _rawVideoIds: [3, 2], _rawAudioIds: [4] } };
  const collect = (files: string[]) =>
    collectInputs(video, [edge], { source: { result: ['产品', ...files] } }, [source]);
  await assert.rejects(execute(video, collect([red, ...videos]), config, undefined), /@audio1 已失效/);
  assert.equal(payload, undefined);
  await assert.rejects(execute(video, collect([red, ...videos, audio]), config, undefined), /mock submission/);
  const body = JSON.stringify(payload);
  assert.match(body, /产品第1张参考图第2段参考视频第1段参考音频/);
  assert.ok(body.includes(videos[0]) && body.indexOf(videos[0]) < body.indexOf(videos[1]));
  assert.ok(body.includes(audio));
});

test('native thumbnail order keeps input values, reference IDs and source types together', () => {
  const source = { id: 'source', type: 'io', data: { _rawImageIds: [1, 2], label: '原图' } };
  const generated = { id: 'generated', type: 'ai', data: { label: '生成图' } };
  const edges = [edge, { ...edge, id: 'b', source: generated.id }];
  const other = 'data:image/png;base64,Yw==';
  const outputs = { source: { result: ['文本', red, blue] }, generated: { result: other } };
  for (const type of ['ai', 'io']) {
    const target = { id: node.id, type, data: { inputOrder: { image: ['a/f2', 'b/out_0', 'a/f1'] } } };
    const inputs = collectInputs(target, edges, outputs, [source, generated, target]);
    assert.deepEqual(inputs.input, ['文本', blue, other, red]);
    assert.deepEqual(inputs._inputTypes, ['io', 'io', 'ai', 'io']);
    assert.deepEqual(inputs._inputEdgeIds, ['a', 'a', 'b', 'a']);
    assert.deepEqual(inputs._inputImageIds, [[], ['a/f2'], ['b'], ['a/f1']]);
    assert.deepEqual(inputs._inputLabels, ['原图', '原图', '生成图', '原图']);
  }
  assert.deepEqual(outputs.source.result, ['文本', red, blue]);
});
