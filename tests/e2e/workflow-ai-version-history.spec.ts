import { expect, test } from '@playwright/test';

const makeSvgImage = (label: string, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#fff" font-size="24">${label}</text></svg>`;

test('AI node version history caps versions, supports deleting/clearing, survives reload, and recovers broken media', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  const workflowId = 'wf_ai_versions_e2e';
  const missingUrl = '/api/outputs/images/missing-v1.png';
  const svgByUrl = new Map<string, string>([
    ['/api/outputs/images/gen-1.png', makeSvgImage('V1', '#2563eb')],
    ['/api/outputs/images/gen-2.png', makeSvgImage('V2', '#16a34a')],
    ['/api/outputs/images/gen-3.png', makeSvgImage('V3', '#9333ea')],
    ['/api/outputs/images/gen-4.png', makeSvgImage('V4', '#ea580c')],
    ['/api/outputs/images/gen-5.png', makeSvgImage('V5', '#dc2626')],
    ['/api/outputs/images/gen-6.png', makeSvgImage('V6', '#0d9488')],
  ]);

  for (const [url, svg] of svgByUrl) {
    await page.route(`**${url}`, (route) =>
      route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg }),
    );
  }
  await page.route(`**${missingUrl}`, (route) => route.fulfill({ status: 404, body: 'Not Found' }));

  await page.route('**/api/settings/studio', (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          configs: [
            {
              id: 'cfg_e2e',
              name: 'E2E Config',
              base: 'https://example.test/v1',
              apiKey: '',
              apiKeySet: true,
              enabled: true,
              models: ['demo-img'],
              projectModels: [
                {
                  id: 'demo-img',
                  modelId: 'demo-img',
                  name: 'demo-img',
                  type: 'image',
                  enabled: true,
                  configured: true,
                  source: 'manual',
                  endpointMode: 'category',
                  endpointCategory: 'image',
                },
              ],
            },
          ],
          activeConfigId: 'cfg_e2e',
          activeModel: 'cfg_e2e::demo-img',
        },
      },
    }),
  );

  let runCount = 0;
  await page.route(`**/api/execute/${workflowId}`, (route) => {
    runCount += 1;
    const url = `/api/outputs/images/gen-${runCount}.png`;
    const sse = [
      `event: workflow_run_started\ndata: ${JSON.stringify({ runId: `run_${runCount}`, workflowId, source: 'draft', snapshotVersion: 1 })}\n\n`,
      `event: workflow_node_started\ndata: ${JSON.stringify({ nodeId: 'ai_1', nodeType: 'ai', index: 0, total: 1 })}\n\n`,
      `event: workflow_node_completed\ndata: ${JSON.stringify({ nodeId: 'ai_1', outputs: { result: [url] }, duration: 120 })}\n\n`,
      `event: workflow_run_completed\ndata: ${JSON.stringify({ totalDuration: 140, successCount: 1, failCount: 0 })}\n\n`,
    ].join('');
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      body: sse,
    });
  });

  const draft = {
    workflowId,
    workflowName: 'AI 版本测试',
    nodes: [
      {
        id: 'ai_1',
        type: 'ai',
        position: { x: 180, y: 120 },
        data: { mode: 'image', model: 'cfg_e2e::demo-img', prompt: 'test lantern' },
      },
    ],
    edges: [],
  };

  await page.addInitScript((initialDraft) => {
    localStorage.setItem('suelr_onboarding_dismissed', 'true');
    if (!localStorage.getItem('suelr-studio-local-draft')) {
      localStorage.setItem('suelr-studio-local-draft', JSON.stringify(initialDraft));
    }
  }, draft);

  await page.goto('/');
  const aiNode = page.locator('.react-flow__node-ai');
  await expect(aiNode).toBeVisible();
  await aiNode.click();

  const runToNodeButton = page.getByRole('button', { name: '运行到此节点' });
  // Execute 6 times — cap must hold at 5 (v2..v6)
  for (let i = 0; i < 6; i += 1) {
    await runToNodeButton.click();
    await expect(aiNode.locator('img')).toHaveAttribute('src', `/api/outputs/images/gen-${i + 1}.png`);
  }

  const chips = aiNode.getByTestId('ai-version-chip');
  await expect(chips).toHaveCount(5);
  await expect(chips).toHaveText(['v2', 'v3', 'v4', 'v5', 'v6']);
  await expect(chips.nth(4)).toHaveAttribute('data-active', 'true');

  // Switch to v3 and verify reload preserves history & active selection
  await chips.nth(1).click();
  await expect(aiNode.locator('img')).toHaveAttribute('src', '/api/outputs/images/gen-3.png');
  await expect(chips.nth(1)).toHaveAttribute('data-active', 'true');

  await page.reload();
  await expect(aiNode.locator('img')).toHaveAttribute('src', '/api/outputs/images/gen-3.png');
  await expect(aiNode.getByTestId('ai-version-chip')).toHaveText(['v2', 'v3', 'v4', 'v5', 'v6']);
  await expect(aiNode.getByTestId('ai-version-chip').nth(1)).toHaveAttribute('data-active', 'true');

  // Delete currently active version (v3) -> falls back to v4
  await aiNode.getByTestId('ai-version-delete-current').click();
  await expect(aiNode.getByTestId('ai-version-chip')).toHaveText(['v2', 'v4', 'v5', 'v6']);
  await expect(aiNode.locator('img')).toHaveAttribute('src', '/api/outputs/images/gen-4.png');

  // Clear history -> keeps only current active v4 and hides version chips
  await aiNode.getByTestId('ai-version-clear-history').click();
  await expect(aiNode.getByTestId('ai-version-chips')).toBeHidden();
  await expect(aiNode.locator('img')).toHaveAttribute('src', '/api/outputs/images/gen-4.png');

  // Inject a missing/broken history file and verify graceful recovery UI
  await page.evaluate(
    ({ wfId, brokenUrl }) => {
      localStorage.setItem(
        'suelr-studio-node-history-v1',
        JSON.stringify({
          version: 1,
          workflows: {
            [wfId]: {
              updatedAt: Date.now(),
              nodes: {
                ai_1: {
                  activeVersionId: 'broken_v1',
                  versions: [
                    { id: 'broken_v1', timestamp: 1000, versionNumber: 1, outputs: { result: [brokenUrl] } },
                    {
                      id: 'ok_v2',
                      timestamp: 2000,
                      versionNumber: 2,
                      outputs: { result: ['/api/outputs/images/gen-2.png'] },
                    },
                  ],
                },
              },
            },
          },
        }),
      );
    },
    { wfId: workflowId, brokenUrl: missingUrl },
  );

  await page.reload();
  await expect(aiNode.getByTestId('ai-broken-media')).toBeVisible();
  await aiNode.getByTestId('ai-broken-version-remove').click();
  await expect(aiNode.getByTestId('ai-broken-media')).toBeHidden();
  await expect(aiNode.locator('img')).toHaveAttribute('src', '/api/outputs/images/gen-2.png');
});
