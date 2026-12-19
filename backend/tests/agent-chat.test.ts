import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import test from 'node:test';
import { normalizeProjectModels } from '../src/engine/helpers/projectModels.ts';
import { settingsService } from '../src/modules/settings/settings.service.ts';
import { getProviderAdapter } from '../src/platform/providers/index.ts';
import { createTestServer, requestJson } from './helpers/runtime-test.ts';

test('Agent forwards ordered conversation, visual references and selected Skills through the saved connection', async (t) => {
  const { server, baseUrl, root, restoreEnv } = (await createTestServer('agent-chat')) as {
    server: Server;
    baseUrl: string;
    root: string;
    restoreEnv: () => void;
  };
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    restoreEnv();
    fs.rmSync(root, { recursive: true, force: true });
  });

  t.mock.method(settingsService, 'buildRuntimeConfig', () => ({
    configId: 'studio',
    configs: [{ id: 'studio' }],
    apiKey: 'saved-key',
    baseUrl: 'https://example.com',
    providerConfig: {},
    projectModels: normalizeProjectModels([{ modelId: 'chat-test', type: 'chat' }]),
  }));
  const messages = [
    { role: 'user', content: [{ type: 'text', text: '拟定视觉方向' }] },
    { role: 'assistant', content: '用暖色。' },
    {
      role: 'user',
      content: [
        { type: 'text', text: '根据参考图继续。' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } },
      ],
    },
  ];
  const adapter = getProviderAdapter();
  const upstream = t.mock.method(adapter, 'jsonRequest', async (request: Parameters<typeof adapter.jsonRequest>[0]) => {
    assert.equal(request.apiKey, 'saved-key');
    const body = request.body as { model: string; messages: { role: string; content: string }[] };
    assert.equal(body.model, 'chat-test');
    assert.equal(body.messages[0].role, 'system');
    assert.match(body.messages[0].content, /我是弧光，SueLr Studio 里的创意搭档/);
    assert.match(body.messages[0].content, /优先考虑色彩对比/);
    assert.match(body.messages[0].content, /本次请求中提供的同一会话消息/);
    assert.match(body.messages[0].content, /推测、建议和执行声明都不是事实凭证/);
    assert.deepEqual(body.messages.slice(1), messages);
    return Response.json({ choices: [{ message: { content: '延续暖色，增加明暗对比。' } }] });
  });
  const request = (body: unknown) =>
    requestJson(baseUrl, '/api/agent/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  const payload = { configId: 'studio', model: 'chat-test', messages, skills: ['优先考虑色彩对比'] };
  assert.equal((await request({ ...payload, apiKey: 'override' })).status, 400);
  assert.equal((await request({ ...payload, messages: messages.slice(1) })).status, 400);
  assert.equal((await request({ ...payload, configId: 'missing' })).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
  const result = await request(payload);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data, { answer: '延续暖色，增加明暗对比。' });
  const operations = [{ kind: 'update', nodeId: 'prompt', text: '新提示词' }, { kind: 'run' }];
  let actionCalls = 0;
  upstream.mock.mockImplementation(async ({ body }) => {
    if (++actionCalls === 1) return Response.json({ choices: [{ message: { content: '请手动修改并运行。' } }] });
    assert.deepEqual((body as { tool_choice: unknown }).tool_choice, {
      type: 'function',
      function: { name: 'propose_canvas_changes' },
    });
    return Response.json({
      choices: [
        {
          message: {
            tool_calls: [
              {
                function: { name: 'propose_canvas_changes', arguments: JSON.stringify({ operations }) },
              },
            ],
          },
        },
      ],
    });
  });
  const action = await request({
    ...payload,
    canvasEnabled: true,
    messages: [{ role: 'user', content: [{ type: 'text', text: '现在可以帮我把提示词放进去，再跑一遍吗？' }] }],
  });
  assert.equal(action.status, 200);
  assert.deepEqual(action.body.data.plan, { operations });
  const skillCatalog = [
    {
      id: 'review',
      name: '评审',
      description: '评审广告图',
      instructions: '先读取评审标准。',
      pinned: false,
      resources: [{ path: 'references/checklist.md', text: '检查主体保真。' }],
    },
  ];
  let skillCalls = 0;
  upstream.mock.mockImplementation(async ({ body }) => {
    const payload = body as { messages: { role: string; content: string }[] };
    const call = (id: string, name: string, args: unknown) =>
      Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
            },
          },
        ],
      });
    if (++skillCalls === 1) {
      assert.match(payload.messages[0].content, /评审广告图/);
      assert.doesNotMatch(payload.messages[0].content, /先读取评审标准|检查主体保真/);
      return call('load', 'load_skill', { id: 'review' });
    }
    if (skillCalls === 2) {
      assert.match(payload.messages.at(-1)?.content ?? '', /先读取评审标准/);
      return call('read', 'read_skill_resource', { id: 'review', path: 'references/checklist.md' });
    }
    assert.match(payload.messages.at(-1)?.content ?? '', /检查主体保真/);
    return Response.json({ choices: [{ message: { content: '已评审主体保真。' } }] });
  });
  const skillReply = await request({ ...payload, skills: [], skillCatalog });
  assert.equal(skillReply.status, 200);
  assert.deepEqual(skillReply.body.data, { answer: '已评审主体保真。', usedSkills: ['review'] });
});

function parseSseFrames(raw: string): Array<{ event: string; data: Record<string, unknown> }> {
  const frames: Array<{ event: string; data: Record<string, unknown> }> = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length) {
      frames.push({ event, data: JSON.parse(dataLines.join('\n')) as Record<string, unknown> });
    }
  }
  return frames;
}

test('Agent streams step, delta, and done events over SSE when Accept includes text/event-stream', async (t) => {
  const { server, baseUrl, root, restoreEnv } = (await createTestServer('agent-chat-sse')) as {
    server: Server;
    baseUrl: string;
    root: string;
    restoreEnv: () => void;
  };
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    restoreEnv();
    fs.rmSync(root, { recursive: true, force: true });
  });

  t.mock.method(settingsService, 'buildRuntimeConfig', () => ({
    configId: 'studio',
    configs: [{ id: 'studio' }],
    apiKey: 'saved-key',
    baseUrl: 'https://example.com',
    providerConfig: {},
    projectModels: normalizeProjectModels([{ modelId: 'chat-test', type: 'chat' }]),
  }));

  const adapter = getProviderAdapter();
  const expectedAnswer = '第一段：采用暖金色侧逆光突出主体轮廓。第二段：背景虚化保持画面通透，避免杂乱元素干扰视线。';
  const skillCatalog = [
    {
      id: 'review',
      name: '画面评审',
      description: '评审广告图',
      instructions: '先检查主体与光线。',
      pinned: false,
      resources: [],
    },
  ];
  let calls = 0;
  const upstream = t.mock.method(adapter, 'jsonRequest', async () => {
    calls += 1;
    if (calls === 1) {
      return Response.json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'skill-1',
                  type: 'function',
                  function: { name: 'load_skill', arguments: JSON.stringify({ id: 'review' }) },
                },
              ],
            },
          },
        ],
      });
    }
    return Response.json({ choices: [{ message: { content: expectedAnswer } }] });
  });

  const response = await fetch(`${baseUrl}/api/agent/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      configId: 'studio',
      model: 'chat-test',
      canvasEnabled: true,
      skills: [],
      skillCatalog,
      messages: [{ role: 'user', content: [{ type: 'text', text: '请帮我评审当前画面构图' }] }],
    }),
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
  const frames = parseSseFrames(await response.text());

  const stepEvents = frames.filter((frame) => frame.event === 'step');
  const deltaEvents = frames.filter((frame) => frame.event === 'delta');
  const doneEvents = frames.filter((frame) => frame.event === 'done');

  assert.ok(stepEvents.length >= 2, 'expected initial step and skill loading step');
  assert.equal(stepEvents[0].data.label, '正在读取画布上下文并思考…');
  assert.equal(stepEvents[1].data.label, '正在加载技能「画面评审」…');
  assert.ok(deltaEvents.length >= 2, 'expected chunked delta events');
  assert.equal(deltaEvents.map((frame) => String(frame.data.text || '')).join(''), expectedAnswer);
  assert.equal(doneEvents.length, 1);
  assert.deepEqual(doneEvents[0].data, { answer: expectedAnswer, usedSkills: ['review'] });

  upstream.mock.mockImplementation(async () => Response.json({ choices: [{ message: { content: '   ' } }] }));
  const errorResponse = await fetch(`${baseUrl}/api/agent/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      configId: 'studio',
      model: 'chat-test',
      skills: [],
      messages: [{ role: 'user', content: [{ type: 'text', text: '空回复测试' }] }],
    }),
  });
  assert.equal(errorResponse.status, 200);
  const errorFrames = parseSseFrames(await errorResponse.text());
  const errorEvent = errorFrames.find((frame) => frame.event === 'error');
  assert.ok(errorEvent, 'expected SSE error event on failure after headers sent');
  assert.equal(errorEvent.data.code, 'AGENT_EMPTY_REPLY');
});
