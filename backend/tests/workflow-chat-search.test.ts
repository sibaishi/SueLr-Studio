import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeProjectModels } from '../src/engine/helpers/projectModels.ts';
import { executeChatMode } from '../src/engine/nodes/ai/chat.ts';
import { getProviderAdapter } from '../src/platform/providers/index.ts';
import { webSearchClient } from '../src/platform/web/web-search.ts';

test('workflow chat uses native web search when supported and universal search fallback otherwise', async (t) => {
  const adapter = getProviderAdapter();
  const universalSearch = t.mock.method(webSearchClient, 'search', async (query: string) => ({
    query,
    results: [{ title: '通用检索来源', url: 'https://example.org/news', snippet: '最新信息摘要' }],
  }));
  const upstream = t.mock.method(
    adapter,
    'jsonRequest',
    async ({ endpoint, body }: Parameters<typeof adapter.jsonRequest>[0]) => {
      const payload = body as Record<string, unknown>;
      if (endpoint === '/v1/responses') {
        assert.deepEqual(payload.tools, [{ type: 'web_search' }]);
        assert.equal(payload.tool_choice, 'required');
        return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: '联网回复' }] }] });
      }
      assert.equal(endpoint, '/v1/chat/completions');
      assert.equal(payload.tools, undefined);
      return Response.json({ choices: [{ message: { content: '普通回复' } }] });
    },
  );

  const model = 'test-chat';
  const run = (modelSearch: boolean, nodeSearch?: boolean) =>
    executeChatMode(
      '测试',
      [],
      { model, enableWebSearch: nodeSearch },
      {
        model,
        apiKey: 'test-key',
        baseUrl: 'https://example.com',
        endpoint: '/v1/chat/completions',
        workflowExecution: undefined,
        providerConfig: {},
        projectModels: normalizeProjectModels([{ modelId: model, type: 'chat', nativeWebSearch: modelSearch }]),
      },
      {},
      () => {},
    );

  const fallbackRes = await run(false, true);
  assert.equal(fallbackRes.result, '普通回复');
  assert.equal(universalSearch.mock.callCount(), 1);
  assert.equal((fallbackRes.meta?.webSearchSources as unknown[])?.length, 1);

  assert.deepEqual(await run(false, false), { result: '普通回复' });
  assert.deepEqual(await run(true, false), { result: '普通回复' });
  assert.deepEqual(await run(true), { result: '普通回复' });
  assert.deepEqual(await run(true, true), { result: '联网回复' });
  assert.equal(upstream.mock.callCount(), 5);
});
