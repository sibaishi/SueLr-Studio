import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import zlib from 'node:zlib';
import { normalizeProjectModels } from '../src/engine/helpers/projectModels.ts';
import { executeChatMode, resolveChatSystemPrompt } from '../src/engine/nodes/ai/chat.ts';
import {
  execute as executeAiNode,
  interpolatePromptTemplates,
  splitBatchPromptItems,
} from '../src/engine/nodes/ai/index.ts';
import { parsePromptVariationsOutput } from '../src/modules/capabilities/capabilities.service.ts';
import { getProviderAdapter } from '../src/platform/providers/index.ts';
import { setDnsLookupForTesting } from '../src/platform/security/network-guards.ts';
import { parseDelimitedText, parseDocxBuffer, parseUploadedDocument } from '../src/platform/web/document-parser.ts';
import { extractReadableTextFromHtml, fetchReadableUrl } from '../src/platform/web/url-reader.ts';
import { formatWebSearchContext, parseDuckDuckGoSearchHtml, webSearchClient } from '../src/platform/web/web-search.ts';
import {
  assertEnvelopeShape,
  createTestServer as createRuntimeTestServer,
  requestJson,
} from './helpers/runtime-test.ts';

const createTestServer = (name: string) =>
  createRuntimeTestServer(name, { prefix: 'text-web-tools', queryKey: 'textWebTools' }) as Promise<{
    server: Server;
    baseUrl: string;
    restoreEnv: () => void;
  }>;

test('extractReadableTextFromHtml extracts metadata, strips noise tags, and formats Markdown', () => {
  const html = `<!doctype html>
  <html lang="zh-CN">
    <head>
      <title>SueLr &amp; Studio &mdash; 文档</title>
      <meta content="一个本地优先的 AI 创作工作台 &quot;演示&quot;" name="description" />
      <style>body { color: red; }</style>
    </head>
    <body>
      <nav><a href="/">首页</a><a href="/docs">文档</a></nav>
      <main>
        <h1>核心特性</h1>
        <p>支持 <strong>多模态</strong> 工作流 &amp; 实时预览。</p>
        <script>console.log('should be stripped');</script>
        <noscript>请启用脚本</noscript>
        <svg><path d="M0 0h10v10z" /></svg>
        <h2>亮点清单</h2>
        <ul>
          <li>通用联网检索</li>
          <li>SSRF 安全读取 &lt;HTML&gt; &#39;纯文本&#39;</li>
        </ul>
      </main>
      <footer>Copyright 2026</footer>
    </body>
  </html>`;

  const extracted = extractReadableTextFromHtml(html);
  assert.equal(extracted.title, 'SueLr & Studio — 文档');
  assert.equal(extracted.description, '一个本地优先的 AI 创作工作台 "演示"');
  assert.match(extracted.content, /# 核心特性/);
  assert.match(extracted.content, /## 亮点清单/);
  assert.match(extracted.content, /- 通用联网检索/);
  assert.match(extracted.content, /- SSRF 安全读取 <HTML> '纯文本'/);
  assert.equal(extracted.content.includes('should be stripped'), false);
  assert.equal(extracted.content.includes('请启用脚本'), false);
  assert.equal(extracted.content.includes('Copyright 2026'), false);
  assert.equal(extracted.content.includes('首页'), false);
  assert.equal(extracted.content.includes('\n\n\n'), false);
});

test('fetchReadableUrl blocks SSRF targets and unsafe redirects', async (t) => {
  setDnsLookupForTesting(async (hostname) => {
    if (hostname === 'public.example') return ['93.184.216.34'];
    if (hostname === 'rebind.example') return ['127.0.0.1'];
    return ['93.184.216.34'];
  });
  t.after(() => setDnsLookupForTesting(null));

  await assert.rejects(fetchReadableUrl('http://127.0.0.1:3001/api/health'), {
    code: 'REMOTE_HOST_FORBIDDEN',
  });
  await assert.rejects(fetchReadableUrl('http://169.254.169.254/latest/meta-data/'), {
    code: 'REMOTE_HOST_FORBIDDEN',
  });
  await assert.rejects(fetchReadableUrl('http://localhost:3001/'), {
    code: 'REMOTE_HOST_FORBIDDEN',
  });
  await assert.rejects(fetchReadableUrl('file:///etc/passwd'), {
    code: 'INVALID_REMOTE_URL',
  });
  await assert.rejects(fetchReadableUrl('https://rebind.example/secret'), {
    code: 'REMOTE_HOST_FORBIDDEN',
  });

  // Redirect to cloud metadata IP must be blocked on hop 2
  await assert.rejects(
    fetchReadableUrl('https://public.example/start', {
      fetchImpl: async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        }),
    }),
    { code: 'REMOTE_HOST_FORBIDDEN' },
  );

  // Exceeding 3 redirect hops must be rejected
  await assert.rejects(
    fetchReadableUrl('https://public.example/hop-0', {
      fetchImpl: async (url) => {
        const hop = Number(String(url).split('hop-')[1] || 0);
        return new Response(null, {
          status: 302,
          headers: { location: `https://public.example/hop-${hop + 1}` },
        });
      },
    }),
    { code: 'URL_REDIRECT_LIMIT' },
  );
});

test('fetchReadableUrl handles HTML, JSON, Markdown, and maxChars truncation', async (t) => {
  setDnsLookupForTesting(async () => ['93.184.216.34']);
  t.after(() => setDnsLookupForTesting(null));

  const htmlRes = await fetchReadableUrl('https://public.example/article', {
    maxChars: 200,
    fetchImpl: async () =>
      new Response(`<html><head><title>文章</title></head><body><p>${'测试内容'.repeat(80)}</p></body></html>`, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
  });
  assert.equal(htmlRes.url, 'https://public.example/article');
  assert.equal(htmlRes.title, '文章');
  assert.equal(htmlRes.truncated, true);
  assert.equal(htmlRes.charCount, 200);
  assert.equal(htmlRes.content.length, 200);

  const jsonRes = await fetchReadableUrl('https://public.example/data.json', {
    fetchImpl: async () =>
      new Response(JSON.stringify({ ok: true, count: 3 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  assert.equal(jsonRes.truncated, false);
  assert.match(jsonRes.content, /"ok": true/);

  const mdRes = await fetchReadableUrl('https://public.example/readme.md', {
    fetchImpl: async () =>
      new Response('# Markdown 标题\n\n第一段正文内容', {
        status: 200,
        headers: { 'content-type': 'text/markdown; charset=utf-8' },
      }),
  });
  assert.equal(mdRes.title, 'Markdown 标题');
  assert.match(mdRes.content, /第一段正文内容/);
});

test('parseDuckDuckGoSearchHtml unwraps uddg URLs and formatWebSearchContext builds citations', () => {
  const sampleHtml = `
    <div class="results">
      <div class="result">
        <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fguide%3Fa%3D1&amp;rut=abc">
          <b>SueLr</b> 使用指南 &amp; 技巧
        </a>
        <a class="result__snippet">了解如何在画布中编排 <b>AI</b> 节点。</a>
      </div>
      <div class="result">
        <a class="result__a" href="https://duckduckgo.com/y.js?ad_domain=spam.test">赞助广告</a>
        <a class="result__snippet">不应被收录的广告</a>
      </div>
      <div class="result">
        <a class="result__a" href="https://docs.example.org/workflow">工作流文档</a>
        <div class="result__snippet">支持变量模板与分镜输出。</div>
      </div>
    </div>
  `;

  const parsed = parseDuckDuckGoSearchHtml(sampleHtml, 5);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    title: 'SueLr 使用指南 & 技巧',
    url: 'https://example.com/guide?a=1',
    snippet: '了解如何在画布中编排 AI 节点。',
  });
  assert.deepEqual(parsed[1], {
    title: '工作流文档',
    url: 'https://docs.example.org/workflow',
    snippet: '支持变量模板与分镜输出。',
  });

  const limited = parseDuckDuckGoSearchHtml(sampleHtml, 1);
  assert.equal(limited.length, 1);

  const formatted = formatWebSearchContext('SueLr 指南', parsed);
  assert.match(formatted, /【在线联网检索结果】（关键词：SueLr 指南）/);
  assert.match(formatted, /\[1\] SueLr 使用指南 & 技巧/);
  assert.match(formatted, /链接：https:\/\/example\.com\/guide\?a=1/);
  assert.match(formatted, /\[2\] 工作流文档/);
  assert.equal(formatWebSearchContext('empty', []), '');
});

test('interpolatePromptTemplates supports index, label, missing vars, and passthrough', () => {
  const vars = [
    { index: 1, label: '主角设定', value: '穿机甲的少女' },
    { index: 2, label: '画面风格', value: '赛博朋克霓虹' },
  ];

  const byIndex = interpolatePromptTemplates('请绘制：{{1}}，风格为 {{ 2 }}', vars);
  assert.deepEqual(byIndex, {
    prompt: '请绘制：穿机甲的少女，风格为 赛博朋克霓虹',
    usedTemplate: true,
  });

  const byLabel = interpolatePromptTemplates('主体={{主角设定}} / 风格={{画面风格}}', vars);
  assert.deepEqual(byLabel, {
    prompt: '主体=穿机甲的少女 / 风格=赛博朋克霓虹',
    usedTemplate: true,
  });

  const withMissing = interpolatePromptTemplates('主体={{1}}，镜头={{不存在}}', vars);
  assert.deepEqual(withMissing, {
    prompt: '主体=穿机甲的少女，镜头={{不存在}}',
    usedTemplate: true,
  });

  const onlyMissing = interpolatePromptTemplates('保留 {{未知变量}} 原文', vars);
  assert.deepEqual(onlyMissing, {
    prompt: '保留 {{未知变量}} 原文',
    usedTemplate: false,
  });

  const plain = interpolatePromptTemplates('普通提示词没有占位符', vars);
  assert.deepEqual(plain, {
    prompt: '普通提示词没有占位符',
    usedTemplate: false,
  });
});

test('executeAiNode interpolates {{variable}} templates cleanly without blind concatenation', async (t) => {
  const adapter = getProviderAdapter();
  const seenPrompts: string[] = [];
  t.mock.method(adapter, 'jsonRequest', async ({ body }: Parameters<typeof adapter.jsonRequest>[0]) => {
    const payload = body as { messages?: Array<{ content?: string }> };
    seenPrompts.push(String(payload.messages?.[0]?.content || ''));
    return Response.json({ choices: [{ message: { content: '模板执行成功' } }] });
  });

  const result = await executeAiNode(
    {
      id: 'ai-template-1',
      type: 'ai',
      data: {
        mode: 'chat',
        model: 'demo-chat',
        prompt: '请将「{{主题}}」用「{{2}}」的口吻改写。',
      },
    },
    {
      input: ['太空歌剧', '冷峻科幻'],
      _inputEdgeIds: ['e1', 'e2'],
      _inputLabels: ['主题', '风格'],
    },
    {
      apiKey: 'test-key',
      baseUrl: 'https://example.com',
      projectModels: normalizeProjectModels([{ modelId: 'demo-chat', type: 'chat' }]),
    },
    () => {},
  );

  assert.equal(result.result, '模板执行成功');
  assert.equal(seenPrompts.length, 1);
  assert.match(seenPrompts[0], /请将「太空歌剧」用「冷峻科幻」的口吻改写。/);
  assert.equal(seenPrompts[0].includes('太空歌剧\n冷峻科幻'), false);
});

test('executeChatMode applies textPreset storyboard and universal web search fallback', async (t) => {
  const adapter = getProviderAdapter();
  const capturedCalls: Array<{ endpoint: string; body: Record<string, unknown> }> = [];

  t.mock.method(adapter, 'jsonRequest', async ({ endpoint, body }: Parameters<typeof adapter.jsonRequest>[0]) => {
    const payload = body as Record<string, unknown>;
    capturedCalls.push({ endpoint: String(endpoint || ''), body: payload });
    if (endpoint === '/v1/responses') {
      return Response.json({
        output: [{ type: 'message', content: [{ type: 'output_text', text: '原生联网结果' }] }],
      });
    }
    const messages = Array.isArray(payload.messages) ? (payload.messages as Array<{ content?: string }>) : [];
    const text = String(messages[0]?.content || '');
    if (text.includes('分镜脚本')) {
      return Response.json({
        choices: [
          {
            message: {
              content:
                '## 分镜说明\n镜头 1：雨夜霓虹街角。\n\n```json\n{"shots":[{"title":"开场","scene":"雨夜","prompt":"雨夜霓虹","camera":"特写","duration":"5s","dialogue":""}]}\n```',
            },
          },
        ],
      });
    }
    return Response.json({
      choices: [{ message: { content: '根据检索 [1]，最新结论如下。' } }],
    });
  });

  const searchMock = t.mock.method(webSearchClient, 'search', async (query: string) => ({
    query,
    results: [
      {
        title: 'AI 新闻速递',
        url: 'https://news.example.com/ai',
        snippet: '2026 年多模态模型迎来重大更新。',
      },
    ],
  }));

  // 1. Storyboard preset applies system prompt and preserves ```json fence
  assert.match(resolveChatSystemPrompt({ textPreset: 'storyboard' }), /"shots"/);
  assert.equal(resolveChatSystemPrompt({ textPreset: 'storyboard', systemPrompt: '自定义角色' }), '自定义角色');

  const storyboardResult = await executeChatMode(
    '做一个赛博朋克短片分镜',
    [],
    { model: 'chat-std', textPreset: 'storyboard' },
    {
      model: 'chat-std',
      apiKey: 'test-key',
      baseUrl: 'https://example.com',
      endpoint: '/v1/chat/completions',
      workflowExecution: undefined,
      providerConfig: {},
      projectModels: normalizeProjectModels([{ modelId: 'chat-std', type: 'chat', nativeWebSearch: false }]),
    },
    {},
    () => {},
  );

  assert.match(String(storyboardResult.result), /```json/);
  assert.match(String(storyboardResult.result), /"shots"/);
  assert.equal('meta' in storyboardResult, false);

  // 2. Universal web search fallback when nativeWebSearch is false
  const progressEvents: string[] = [];
  const fallbackResult = await executeChatMode(
    '今天有什么 AI 新闻',
    [],
    { model: 'chat-std', enableWebSearch: true },
    {
      model: 'chat-std',
      apiKey: 'test-key',
      baseUrl: 'https://example.com',
      endpoint: '/v1/chat/completions',
      workflowExecution: undefined,
      providerConfig: {},
      projectModels: normalizeProjectModels([{ modelId: 'chat-std', type: 'chat', nativeWebSearch: false }]),
    },
    {},
    (msg) => progressEvents.push(msg),
  );

  assert.equal(searchMock.mock.callCount(), 1);
  assert.equal(progressEvents.includes('正在搜索网页…'), true);
  assert.equal(fallbackResult.result, '根据检索 [1]，最新结论如下。');
  assert.deepEqual(fallbackResult.meta, {
    webSearchSources: [
      {
        title: 'AI 新闻速递',
        url: 'https://news.example.com/ai',
        snippet: '2026 年多模态模型迎来重大更新。',
      },
    ],
  });
  const fallbackCall = capturedCalls[capturedCalls.length - 1];
  assert.equal(fallbackCall.endpoint, '/v1/chat/completions');
  const fallbackUserText = String((fallbackCall.body.messages as Array<{ content?: string }>)[0]?.content || '');
  assert.match(fallbackUserText, /【在线联网检索结果】/);
  assert.match(fallbackUserText, /AI 新闻速递/);

  // 3. Native web search is preserved when model has nativeWebSearch: true
  const nativeResult = await executeChatMode(
    '今天天气',
    [],
    { model: 'chat-native', enableWebSearch: true },
    {
      model: 'chat-native',
      apiKey: 'test-key',
      baseUrl: 'https://example.com',
      endpoint: '/v1/chat/completions',
      workflowExecution: undefined,
      providerConfig: {},
      projectModels: normalizeProjectModels([{ modelId: 'chat-native', type: 'chat', nativeWebSearch: true }]),
    },
    {},
    () => {},
  );
  assert.equal(searchMock.mock.callCount(), 1);
  assert.equal(nativeResult.result, '原生联网结果');
  assert.equal('meta' in nativeResult, false);
});

test('HTTP contract: /api/capabilities/{fetch-url,web-search,optimize-prompt} validate inputs and return unified envelopes', async (t) => {
  const upstreamRequests: Array<{ path: string; body: Record<string, unknown> }> = [];
  const upstream = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
    upstreamRequests.push({ path: req.url || '', body: parsed });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: '<think>reasoning</think>\nA cinematic neon-lit cyberpunk alley in heavy rain, anamorphic lens.',
            },
          },
        ],
      }),
    );
  });
  await once(upstream.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise<void>((resolve) => upstream.close(() => resolve())));
  const upstreamPort = (upstream.address() as AddressInfo).port;

  const { server, baseUrl, restoreEnv } = await createTestServer('capabilities-text-web');
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    restoreEnv();
  });

  // 1. Validation failures
  const badUrlEmpty = await requestJson(baseUrl, '/api/capabilities/fetch-url', {
    method: 'POST',
    body: JSON.stringify({ url: '' }),
  });
  assert.equal(badUrlEmpty.status, 400);
  assertEnvelopeShape(badUrlEmpty.body);
  assert.equal(badUrlEmpty.body.error.code, 'VALIDATION_ERROR');

  const badUrlMaxChars = await requestJson(baseUrl, '/api/capabilities/fetch-url', {
    method: 'POST',
    body: JSON.stringify({ url: 'https://example.com', maxChars: 50 }),
  });
  assert.equal(badUrlMaxChars.status, 400);
  assertEnvelopeShape(badUrlMaxChars.body);
  assert.equal(badUrlMaxChars.body.error.code, 'VALIDATION_ERROR');

  // SSRF blocked at HTTP route level
  const ssrfBlocked = await requestJson(baseUrl, '/api/capabilities/fetch-url', {
    method: 'POST',
    body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' }),
  });
  assert.equal(ssrfBlocked.status, 400);
  assertEnvelopeShape(ssrfBlocked.body);
  assert.equal(ssrfBlocked.body.error.code, 'REMOTE_HOST_FORBIDDEN');

  const badSearchEmpty = await requestJson(baseUrl, '/api/capabilities/web-search', {
    method: 'POST',
    body: JSON.stringify({ query: '   ' }),
  });
  assert.equal(badSearchEmpty.status, 400);
  assertEnvelopeShape(badSearchEmpty.body);
  assert.equal(badSearchEmpty.body.error.code, 'VALIDATION_ERROR');

  const badSearchLimit = await requestJson(baseUrl, '/api/capabilities/web-search', {
    method: 'POST',
    body: JSON.stringify({ query: 'test', maxResults: 99 }),
  });
  assert.equal(badSearchLimit.status, 400);
  assertEnvelopeShape(badSearchLimit.body);
  assert.equal(badSearchLimit.body.error.code, 'VALIDATION_ERROR');

  const badOptimizeMode = await requestJson(baseUrl, '/api/capabilities/optimize-prompt', {
    method: 'POST',
    body: JSON.stringify({ prompt: '一只猫', targetMode: 'audio', action: 'enhance' }),
  });
  assert.equal(badOptimizeMode.status, 400);
  assertEnvelopeShape(badOptimizeMode.body);
  assert.equal(badOptimizeMode.body.error.code, 'VALIDATION_ERROR');

  const badOptimizeAction = await requestJson(baseUrl, '/api/capabilities/optimize-prompt', {
    method: 'POST',
    body: JSON.stringify({ prompt: '一只猫', targetMode: 'image', action: 'unknown' }),
  });
  assert.equal(badOptimizeAction.status, 400);
  assertEnvelopeShape(badOptimizeAction.body);
  assert.equal(badOptimizeAction.body.error.code, 'VALIDATION_ERROR');

  // 2. Success for /api/capabilities/web-search (mocked search client)
  const searchMock = t.mock.method(webSearchClient, 'search', async (query: string) => ({
    query,
    results: [{ title: '结果一', url: 'https://example.com/1', snippet: '摘要一' }],
  }));
  const searchOk = await requestJson(baseUrl, '/api/capabilities/web-search', {
    method: 'POST',
    body: JSON.stringify({ query: 'SueLr Studio', maxResults: 3 }),
  });
  assert.equal(searchOk.status, 200);
  assertEnvelopeShape(searchOk.body);
  assert.equal(searchOk.body.success, true);
  assert.deepEqual(searchOk.body.data, {
    query: 'SueLr Studio',
    results: [{ title: '结果一', url: 'https://example.com/1', snippet: '摘要一' }],
  });
  assert.equal(searchMock.mock.callCount(), 1);

  // 3. Configure studio settings with a chat model and test /api/capabilities/optimize-prompt end-to-end
  const settingsRes = await requestJson(baseUrl, '/api/settings/studio', {
    method: 'PUT',
    body: JSON.stringify({
      runtime: {
        activeConfigId: 'local-chat',
        outboundProxy: { mode: 'direct' },
        configs: [
          {
            id: 'local-chat',
            name: 'Local Chat',
            base: `http://127.0.0.1:${upstreamPort}`,
            apiKey: 'test-key',
            projectModels: [
              { modelId: 'gpt-4o-mini', type: 'chat', endpointMode: 'category', endpointCategory: 'chat' },
            ],
          },
        ],
      },
    }),
  });
  assert.equal(settingsRes.status, 200);

  const optimizeOk = await requestJson(baseUrl, '/api/capabilities/optimize-prompt', {
    method: 'POST',
    body: JSON.stringify({
      prompt: '雨夜赛博朋克小巷',
      targetMode: 'video',
      action: 'translate-en',
      targetModel: 'Seedance 2.0',
    }),
  });
  assert.equal(optimizeOk.status, 200, JSON.stringify(optimizeOk.body));
  assertEnvelopeShape(optimizeOk.body);
  assert.deepEqual(optimizeOk.body, {
    success: true,
    data: {
      prompt: 'A cinematic neon-lit cyberpunk alley in heavy rain, anamorphic lens.',
      originalPrompt: '雨夜赛博朋克小巷',
      action: 'translate-en',
      model: 'gpt-4o-mini',
    },
  });
  assert.equal(upstreamRequests.length, 1);
  assert.equal(upstreamRequests[0].body.model, 'gpt-4o-mini');
  const systemMsg = (upstreamRequests[0].body.messages as Array<{ role: string; content: string }>)[0];
  assert.equal(systemMsg.role, 'system');
  assert.match(systemMsg.content, /Seedance/);
  assert.match(systemMsg.content, /英文/);
});

function buildMinimalZipBuffer(entries: Array<{ name: string; content: Buffer; method?: 0 | 8 }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const method = entry.method ?? 8;
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.content;
    const compressed = method === 8 ? zlib.deflateRawSync(uncompressed) : uncompressed;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(0, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(uncompressed.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, compressed);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(0, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(uncompressed.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

test('parseDocxBuffer extracts Chinese & English paragraphs, tables, tabs, breaks, and XML entities', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>第一段：SueLr &amp; Studio &lt;2026&gt;</w:t></w:r></w:p>
        <w:p><w:r><w:t xml:space="preserve">字段A</w:t><w:tab/><w:t>值B</w:t><w:br/><w:t>&#x4E2D;&#25991;&quot;引号&quot;&apos;单引&apos;</w:t></w:r></w:p>
        <w:tbl>
          <w:tr>
            <w:tc><w:p><w:r><w:t>镜头</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>画面描述</w:t></w:r></w:p></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:p><w:r><w:t>01</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>雨夜霓虹街景</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body>
    </w:document>`;

  const deflatedDocx = buildMinimalZipBuffer([
    { name: '[Content_Types].xml', content: Buffer.from('<Types/>', 'utf8'), method: 0 },
    { name: 'word/document.xml', content: Buffer.from(xml, 'utf8'), method: 8 },
  ]);
  const textDeflated = parseDocxBuffer(deflatedDocx);
  assert.match(textDeflated, /第一段：SueLr & Studio <2026>/);
  assert.match(textDeflated, /字段A\t值B\n中文"引号"'单引'/);
  assert.match(textDeflated, /镜头 \| 画面描述/);
  assert.match(textDeflated, /01 \| 雨夜霓虹街景/);

  const storedDocx = buildMinimalZipBuffer([
    {
      name: 'word/document.xml',
      content: Buffer.from('<w:p><w:r><w:t>Stored 存储模式</w:t></w:r></w:p>', 'utf8'),
      method: 0,
    },
  ]);
  assert.equal(parseDocxBuffer(storedDocx), 'Stored 存储模式');

  assert.throws(() => parseDocxBuffer(Buffer.from('not-a-zip')), { code: 'INVALID_DOCX' });
  const missingXmlZip = buildMinimalZipBuffer([{ name: 'other.txt', content: Buffer.from('hi'), method: 0 }]);
  assert.throws(() => parseDocxBuffer(missingXmlZip), { code: 'INVALID_DOCX' });
});

test('parseDelimitedText handles RFC-4180 CSV with quoted commas, escaped quotes, multiline cells, and TSV', () => {
  const csv = ['镜号,场景,提示词', '1,"雨夜, 赛博小巷","霓虹反光 ""特写""\n慢推镜头"', '2,清晨屋顶,金色逆光全景'].join(
    '\r\n',
  );

  const csvResult = parseDelimitedText(csv, ',');
  assert.equal(csvResult.format, 'csv');
  assert.equal(csvResult.rowCount, 2);
  assert.deepEqual(csvResult.rows, [
    '镜号: 1 | 场景: 雨夜, 赛博小巷 | 提示词: 霓虹反光 "特写" 慢推镜头',
    '镜号: 2 | 场景: 清晨屋顶 | 提示词: 金色逆光全景',
  ]);
  assert.match(csvResult.text, /^\| 镜号 \| 场景 \| 提示词 \|/);
  assert.match(csvResult.text, /\| --- \| --- \| --- \|/);
  assert.match(csvResult.text, /雨夜, 赛博小巷/);
  assert.equal(csvResult.charCount, csvResult.text.length);

  const tsv = '角色\t外貌\n林岚\t银色短发\n陈默\t黑色风衣';
  const tsvResult = parseDelimitedText(tsv, '\t');
  assert.equal(tsvResult.format, 'tsv');
  assert.equal(tsvResult.rowCount, 2);
  assert.deepEqual(tsvResult.rows, ['角色: 林岚 | 外貌: 银色短发', '角色: 陈默 | 外貌: 黑色风衣']);
  assert.match(tsvResult.text, /\| 角色 \| 外貌 \|/);

  const uploadedTxt = parseUploadedDocument({ fileName: 'notes.md', buffer: Buffer.from('# 标题\n正文内容', 'utf8') });
  assert.equal(uploadedTxt.format, 'text');
  assert.equal(uploadedTxt.text, '# 标题\n正文内容');
});

test('HTTP contract: /api/capabilities/{parse-document,prompt-variations,transcribe-audio}', async (t) => {
  let variationMode: 'json' | 'numbered' = 'json';
  let transcribeAttempts = 0;
  const receivedTranscriptionFormats: string[] = [];

  const upstream = createServer(async (req, res) => {
    const urlPath = req.url || '';
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const rawBody = Buffer.concat(chunks).toString('utf8');

    if (urlPath.endsWith('/audio/transcriptions')) {
      transcribeAttempts += 1;
      const formatMatch = rawBody.match(/name="response_format"\r?\n\r?\n([^\r\n]+)/);
      const format = formatMatch ? formatMatch[1].trim() : '';
      receivedTranscriptionFormats.push(format);

      // Verify automatic fallback from verbose_json (422) -> json (200)
      if (format === 'verbose_json' && transcribeAttempts === 1) {
        res.writeHead(422, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'verbose_json not supported' } }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          text: '大家好，欢迎使用 SueLr Studio。',
          language: 'zh',
          segments: [{ start: 0, end: 2.4, text: '大家好，欢迎使用 SueLr Studio。' }],
        }),
      );
      return;
    }

    if (urlPath.endsWith('/chat/completions')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (variationMode === 'json') {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '```json\n[{"title":"低角仰拍","prompt":"低角度仰拍赛博少女，霓虹雨夜"},{"title":"特写光影","prompt":"面部特写，青红双色霓虹映照雨滴"}]\n```',
                },
              },
            ],
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '1. 暖光电影感：黄昏落日下的海边公路，35mm 胶片质感\n2. 冷调雨夜：蓝色霓虹倒映湿润柏油路，慢门拖影',
                },
              },
            ],
          }),
        );
      }
      return;
    }

    res.writeHead(404);
    res.end();
  });
  await once(upstream.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise<void>((resolve) => upstream.close(() => resolve())));
  const upstreamPort = (upstream.address() as AddressInfo).port;

  const { server, baseUrl, restoreEnv } = await createTestServer('capabilities-doc-asr-variations');
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    restoreEnv();
  });

  // Configure local studio settings
  const settingsRes = await requestJson(baseUrl, '/api/settings/studio', {
    method: 'PUT',
    body: JSON.stringify({
      runtime: {
        activeConfigId: 'local-asr-chat',
        outboundProxy: { mode: 'direct' },
        configs: [
          {
            id: 'local-asr-chat',
            name: 'Local Chat & ASR',
            base: `http://127.0.0.1:${upstreamPort}`,
            apiKey: 'test-key',
            projectModels: [
              { modelId: 'gpt-4o-mini', type: 'chat', endpointMode: 'category', endpointCategory: 'chat' },
            ],
          },
        ],
      },
    }),
  });
  assert.equal(settingsRes.status, 200);

  // 1. POST /api/capabilities/parse-document (.csv, .docx, and 400 validation)
  const badDoc = await requestJson(baseUrl, '/api/capabilities/parse-document', {
    method: 'POST',
    body: JSON.stringify({ fileName: '', dataBase64: '' }),
  });
  assert.equal(badDoc.status, 400);
  assertEnvelopeShape(badDoc.body);
  assert.equal(badDoc.body.error.code, 'VALIDATION_ERROR');

  const csvDocRes = await requestJson(baseUrl, '/api/capabilities/parse-document', {
    method: 'POST',
    body: JSON.stringify({
      fileName: 'shots.csv',
      dataBase64: Buffer.from('镜号,内容\n1,太空船降落\n2,舱门开启', 'utf8').toString('base64'),
    }),
  });
  assert.equal(csvDocRes.status, 200, JSON.stringify(csvDocRes.body));
  assertEnvelopeShape(csvDocRes.body);
  assert.equal(csvDocRes.body.data.format, 'csv');
  assert.equal(csvDocRes.body.data.rowCount, 2);
  assert.deepEqual(csvDocRes.body.data.rows, ['镜号: 1 | 内容: 太空船降落', '镜号: 2 | 内容: 舱门开启']);

  const docxBuf = buildMinimalZipBuffer([
    {
      name: 'word/document.xml',
      content: Buffer.from(
        '<w:document><w:body><w:p><w:r><w:t>剧本正文 Hello</w:t></w:r></w:p></w:body></w:document>',
        'utf8',
      ),
      method: 8,
    },
  ]);
  const docxRes = await requestJson(baseUrl, '/api/capabilities/parse-document', {
    method: 'POST',
    body: JSON.stringify({
      fileName: 'script.docx',
      dataBase64: docxBuf.toString('base64'),
    }),
  });
  assert.equal(docxRes.status, 200, JSON.stringify(docxRes.body));
  assertEnvelopeShape(docxRes.body);
  assert.equal(docxRes.body.data.format, 'docx');
  assert.equal(docxRes.body.data.text, '剧本正文 Hello');

  // 2. POST /api/capabilities/prompt-variations (JSON + fallback numbered list + 400 validation)
  const badVarCount = await requestJson(baseUrl, '/api/capabilities/prompt-variations', {
    method: 'POST',
    body: JSON.stringify({ prompt: '赛博少女', count: 99 }),
  });
  assert.equal(badVarCount.status, 400);
  assertEnvelopeShape(badVarCount.body);
  assert.equal(badVarCount.body.error.code, 'VALIDATION_ERROR');

  variationMode = 'json';
  const varJsonRes = await requestJson(baseUrl, '/api/capabilities/prompt-variations', {
    method: 'POST',
    body: JSON.stringify({ prompt: '赛博少女', targetMode: 'image', count: 2, dimension: 'angle' }),
  });
  assert.equal(varJsonRes.status, 200, JSON.stringify(varJsonRes.body));
  assertEnvelopeShape(varJsonRes.body);
  assert.equal(varJsonRes.body.data.model, 'gpt-4o-mini');
  assert.deepEqual(varJsonRes.body.data.variations, [
    { title: '低角仰拍', prompt: '低角度仰拍赛博少女，霓虹雨夜' },
    { title: '特写光影', prompt: '面部特写，青红双色霓虹映照雨滴' },
  ]);

  variationMode = 'numbered';
  const varFallbackRes = await requestJson(baseUrl, '/api/capabilities/prompt-variations', {
    method: 'POST',
    body: JSON.stringify({ prompt: '海边公路', count: 2, dimension: 'mood' }),
  });
  assert.equal(varFallbackRes.status, 200, JSON.stringify(varFallbackRes.body));
  assertEnvelopeShape(varFallbackRes.body);
  assert.deepEqual(varFallbackRes.body.data.variations, [
    { title: '暖光电影感', prompt: '黄昏落日下的海边公路，35mm 胶片质感' },
    { title: '冷调雨夜', prompt: '蓝色霓虹倒映湿润柏油路，慢门拖影' },
  ]);
  assert.equal(parsePromptVariationsOutput('1. 纯条目一\n2. 纯条目二', 2).length, 2);

  // 3. POST /api/capabilities/transcribe-audio (multipart + retry + path traversal & SSRF blocked)
  const traversalBlocked = await requestJson(baseUrl, '/api/capabilities/transcribe-audio', {
    method: 'POST',
    body: JSON.stringify({ mediaUrl: '/api/files/../../etc/passwd' }),
  });
  assert.equal(traversalBlocked.status, 400);
  assertEnvelopeShape(traversalBlocked.body);
  assert.equal(traversalBlocked.body.error.code, 'INVALID_MEDIA_PATH');

  const remoteBlocked = await requestJson(baseUrl, '/api/capabilities/transcribe-audio', {
    method: 'POST',
    body: JSON.stringify({ mediaUrl: 'http://169.254.169.254/latest/meta-data/' }),
  });
  assert.equal(remoteBlocked.status, 400);
  assertEnvelopeShape(remoteBlocked.body);
  assert.equal(remoteBlocked.body.error.code, 'INVALID_MEDIA_URL');

  const audioDataUrl = `data:audio/wav;base64,${Buffer.from('RIFFfakewavdata').toString('base64')}`;
  const asrRes = await requestJson(baseUrl, '/api/capabilities/transcribe-audio', {
    method: 'POST',
    body: JSON.stringify({ mediaUrl: audioDataUrl, language: 'zh' }),
  });
  assert.equal(asrRes.status, 200, JSON.stringify(asrRes.body));
  assertEnvelopeShape(asrRes.body);
  assert.deepEqual(asrRes.body.data, {
    text: '大家好，欢迎使用 SueLr Studio。',
    language: 'zh',
    segments: [{ start: 0, end: 2.4, text: '大家好，欢迎使用 SueLr Studio。' }],
    model: 'whisper-1',
  });
  assert.deepEqual(receivedTranscriptionFormats, ['verbose_json', 'json']);
});

test('critic preset in executeChatMode outputs structured Chinese review prompt', async (t) => {
  const criticSystemPrompt = resolveChatSystemPrompt({ textPreset: 'critic' });
  assert.match(criticSystemPrompt, /构图与画面表现/);
  assert.match(criticSystemPrompt, /叙事与逻辑/);
  assert.match(criticSystemPrompt, /风格与角色一致性/);
  assert.match(criticSystemPrompt, /可执行性/);
  assert.match(criticSystemPrompt, /总分/);

  const adapter = getProviderAdapter();
  const capturedPrompts: string[] = [];
  t.mock.method(adapter, 'jsonRequest', async ({ body }: Parameters<typeof adapter.jsonRequest>[0]) => {
    const payload = body as { messages?: Array<{ content?: string }> };
    capturedPrompts.push(String(payload.messages?.[0]?.content || ''));
    return Response.json({
      choices: [{ message: { content: '总分：8.5 / 10\n修订版提示词：雨夜赛博街角特写。' } }],
    });
  });

  const res = await executeChatMode(
    '女孩在雨中奔跑',
    [],
    { model: 'chat-critic', textPreset: 'critic' },
    {
      model: 'chat-critic',
      apiKey: 'test-key',
      baseUrl: 'https://example.com',
      endpoint: '/v1/chat/completions',
      workflowExecution: undefined,
      providerConfig: {},
      projectModels: normalizeProjectModels([{ modelId: 'chat-critic', type: 'chat' }]),
    },
    {},
    () => {},
  );

  assert.equal(capturedPrompts.length, 1);
  assert.match(capturedPrompts[0], /审片评审/);
  assert.match(capturedPrompts[0], /女孩在雨中奔跑/);
  assert.match(String(res.result), /8\.5 \/ 10/);
});

test('splitBatchPromptItems and executeAiNode support Story Bible injection and batchMode for chat & image', async (t) => {
  // 1. splitBatchPromptItems modes & 12-item cap
  assert.deepEqual(splitBatchPromptItems('[{"prompt":"镜头A"},{"text":"镜头B"}]', 'auto'), ['镜头A', '镜头B']);
  assert.deepEqual(splitBatchPromptItems('第一段\n\n第二段\n---\n第三段', 'auto'), ['第一段', '第二段', '第三段']);
  assert.deepEqual(splitBatchPromptItems('1. 晨光\n2. 正午\n3. 黄昏', 'auto'), ['晨光', '正午', '黄昏']);
  assert.deepEqual(splitBatchPromptItems('- 红色\n- 蓝色', 'auto'), ['红色', '蓝色']);
  assert.deepEqual(splitBatchPromptItems('A\nB\nC', 'line'), ['A', 'B', 'C']);
  assert.equal(splitBatchPromptItems(Array.from({ length: 20 }, (_, i) => `item-${i}`).join('\n'), 'line').length, 12);

  // 2. Chat batchMode + Story Bible injection
  const adapter = getProviderAdapter();
  const seenChatPrompts: string[] = [];
  const seenImagePrompts: string[] = [];

  t.mock.method(adapter, 'jsonRequest', async ({ body }: Parameters<typeof adapter.jsonRequest>[0]) => {
    const payload = body as Record<string, unknown>;
    const messages = Array.isArray(payload.messages) ? (payload.messages as Array<{ content?: string }>) : [];
    const content = String(messages[0]?.content || '');
    seenChatPrompts.push(content);
    const label = content.includes('第一幕') ? '结果一' : content.includes('第二幕') ? '结果二' : '结果三';
    return Response.json({ choices: [{ message: { content: label } }] });
  });

  const imageUpstream = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { prompt?: string };
    seenImagePrompts.push(String(parsed.prompt || ''));
    const idx = seenImagePrompts.length;
    res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(
      JSON.stringify({
        data: [{ b64_json: Buffer.from(`fake-png-${idx}`, 'utf8').toString('base64') }],
      }),
    );
  });
  await once(imageUpstream.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise<void>((resolve) => imageUpstream.close(() => resolve())));
  const imageUpstreamPort = (imageUpstream.address() as AddressInfo).port;

  const chatProgress: string[] = [];
  const chatBatchRes = (await executeAiNode(
    {
      id: 'ai-batch-chat',
      type: 'ai',
      data: {
        mode: 'chat',
        model: 'demo-chat',
        batchMode: true,
        storyBibleContext: '主角林岚：银色短发，黑色风衣；禁忌：禁止现代汽车。',
      },
    },
    {
      input: '1. 第一幕：天台俯瞰\n2. 第二幕：雨夜追逐\n3. 第三幕：黎明港口',
    },
    {
      apiKey: 'test-key',
      baseUrl: 'https://example.com',
      projectModels: normalizeProjectModels([{ modelId: 'demo-chat', type: 'chat' }]),
    },
    (msg) => chatProgress.push(msg),
  )) as Record<string, unknown>;

  assert.equal(seenChatPrompts.length, 3);
  for (const prompt of seenChatPrompts) {
    assert.match(prompt, /\[角色与世界观设定约束\]/);
    assert.match(prompt, /主角林岚：银色短发/);
  }
  assert.equal(chatBatchRes.batchCount, 3);
  assert.deepEqual(chatBatchRes.batchResults, ['结果一', '结果二', '结果三']);
  assert.match(String(chatBatchRes.result), /### 1\. 第一幕：天台俯瞰\n结果一/);
  assert.match(String(chatBatchRes.result), /### 3\. 第三幕：黎明港口\n结果三/);
  assert.equal(
    chatProgress.some((msg) => msg.includes('批量生成 · 已完成 3/3 项')),
    true,
  );

  // 3. Image batchMode + Story Bible injection
  const imageProgress: string[] = [];
  const imageBatchRes = (await executeAiNode(
    {
      id: 'ai-batch-image',
      type: 'ai',
      data: {
        mode: 'image',
        model: 'demo-image',
        batchMode: true,
        storyBibleContext: '赛博水墨风，青金配色',
        prompt: '天台剪影\n雨巷背影',
      },
    },
    {},
    {
      apiKey: 'test-key',
      baseUrl: `http://127.0.0.1:${imageUpstreamPort}`,
      projectModels: normalizeProjectModels([
        { modelId: 'demo-image', type: 'image', endpointMode: 'category', endpointCategory: 'image' },
      ]),
    },
    (msg) => imageProgress.push(msg),
  )) as Record<string, unknown>;

  assert.equal(seenImagePrompts.length, 2);
  for (const prompt of seenImagePrompts) {
    assert.match(prompt, /\[角色与世界观设定约束\]\n赛博水墨风，青金配色/);
  }
  assert.equal(imageBatchRes.batchCount, 2);
  assert.ok(Array.isArray(imageBatchRes.result));
  assert.equal(imageBatchRes.result.length, 2);
  assert.deepEqual(imageBatchRes.images, imageBatchRes.result);
  assert.equal(
    imageProgress.some((msg) => msg.includes('批量生成 · 已完成 2/2 项')),
    true,
  );
});
