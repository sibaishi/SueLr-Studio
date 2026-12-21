import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';
import {
  addTextInputNode,
  addWorkflowNode,
  clearLocalState,
  openConnectionSettings,
  openSettings,
  readDuplicateWorkflow,
  readPersistedStudioConfig,
  readStableNodeCount,
  readWorkflowByName,
  readWorkflowDocument,
  readWorkflowExistence,
} from './helpers/studio-helpers';

test.describe('studio smoke', () => {
  test('public developer docs reflect the current main plus release branch model', async ({ page }) => {
    await page.goto('/docs/developer-guide.md');
    await expect(page.locator('body')).toContainText('## Variant Delivery Model');
    await expect(page.locator('body')).toContainText('main');
    await expect(page.locator('body')).toContainText('release/local-web');
    await expect(page.locator('body')).toContainText('release/desktop');
  });

  test('a workflow package restores local media into an independent upload', async ({ page }) => {
    await clearLocalState(page);
    await page.getByTestId('workflow-new').click();
    await addWorkflowNode(page, 'io');
    await page.getByRole('button', { name: '绘制草图' }).click();
    await page.locator('.node-canvas-editor-modal canvas').click();
    await page.getByRole('button', { name: '保存到节点', exact: true }).click();
    const image = page.locator('.react-flow__node-io .workflow-content-frame img');
    await expect(image).toHaveAttribute('src', /^\/api\/files\//);
    const originalUrl = (await image.getAttribute('src'))!;
    const original = await (await page.request.get(originalUrl)).body();

    await page.getByTestId('workflow-export').click();
    const exportDialog = page.getByRole('dialog', { name: '导出工作流' });
    await expect(exportDialog).toContainText(originalUrl.split('/').at(-1)!);
    const jsonDownload = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: '仅导出工作流（JSON）' }).click();
    expect((await jsonDownload).suggestedFilename()).toMatch(/\.json$/);

    await page.getByTestId('workflow-export').click();
    const downloadPromise = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: '连同素材导出（ZIP）' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.zip$/);
    const filePath = (await download.path())!;
    const archive = await readFile(filePath);
    expect(Object.keys(unzipSync(archive))).toEqual(
      expect.arrayContaining(['workflow.json', 'assets.json', expect.stringMatching(/^assets\//)]),
    );

    await page.getByTestId('workflow-import-file').setInputFiles({
      name: download.suggestedFilename(),
      mimeType: 'application/zip',
      buffer: archive,
    });
    await expect.poll(() => image.getAttribute('src')).not.toBe(originalUrl);
    await expect(image).toHaveAttribute('src', /^\/api\/files\//);
    const restored = await page.request.get((await image.getAttribute('src'))!);
    expect(await restored.body()).toEqual(original);
  });

  test('first-run discovery opens project model settings with the discovered model ready to import', async ({ page }) => {
    await page.request.post('/api/settings/reset');
    await page.route('**/api/settings/test-api', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            models: ['gpt-image-1-onboarding-fixture'],
            categorized: { chat: [], image: ['gpt-image-1-onboarding-fixture'], video: [] },
          },
        },
      }),
    );
    await page.goto('/');
    await page.getByPlaceholder('https://api.example.com/v1').fill('https://provider.example/v1');
    await page.getByPlaceholder('sk-...').fill('sk-onboarding-fixture');
    await page.getByRole('button', { name: '测试连接' }).click();
    await page.getByRole('button', { name: '导入模型' }).click();

    await expect(page.getByTestId('settings-page')).toBeVisible();
    await expect(page.getByTestId('settings-importable-model-gpt-image-1-onboarding-fixture')).toBeVisible();
    await expect(page.getByTestId('settings-project-model-card-gpt-image-1-onboarding-fixture')).toHaveCount(0);
  });

  test('settings fields persist after reload', async ({ page }) => {
    const seed = Date.now().toString(36);
    const configName = `E2E Config ${seed}`;
    const baseUrl = `https://example-${seed}.test/v1`;
    const apiKey = `sk-e2e-${seed}`;

    await clearLocalState(page);
    await openConnectionSettings(page);
    await expect(page.locator('.splash-overlay')).toHaveCount(0);

    const configNameInput = page.getByTestId('settings-config-name-field').locator('input');
    const baseUrlInput = page.getByTestId('settings-base-url-field').locator('input');
    const apiKeyInput = page.getByTestId('settings-api-key-field').locator('input');

    await configNameInput.fill(configName);
    await baseUrlInput.fill(baseUrl);
    await apiKeyInput.fill(apiKey);

    await expect.poll(async () => {
      const persisted = await readPersistedStudioConfig(page);
      return JSON.stringify({
        name: persisted.activeConfig?.name ?? '',
        base: persisted.activeConfig?.base ?? '',
        apiKey: persisted.activeConfig?.apiKey ?? '',
        apiKeySet: Boolean(persisted.activeConfig?.apiKeySet),
      });
    }, {
      timeout: 10_000,
      intervals: [250, 500, 1_000],
    }).toBe(JSON.stringify({
      name: configName,
      base: baseUrl,
      apiKey: '',
      apiKeySet: true,
    }));

    await page.reload();
    await openConnectionSettings(page);

    await expect(configNameInput).toHaveValue(configName);
    await expect(baseUrlInput).toHaveValue(baseUrl);
    await expect(apiKeyInput).toHaveValue('');
  });

  test('workflow can add a node from the floating toolbar', async ({ page }) => {
    await clearLocalState(page);

    await expect(page.getByTestId('workflow-page')).toBeVisible();

    const beforeCount = await readStableNodeCount(page);

    await addTextInputNode(page);

    await expect(page.locator('.react-flow__node')).toHaveCount(beforeCount + 1);
  });

  test('AI and IO nodes preserve their shared shell behavior and distinct types', async ({ page }) => {
    const workflowName = `E2E Shared Node Shell ${Date.now().toString(36)}`;

    await clearLocalState(page);
    await page.getByTestId('workflow-new').click();
    await page.locator('.workflow-toolbar__title--editable').click();
    await page.locator('.workflow-toolbar__title-input').fill(workflowName);
    await page.keyboard.press('Enter');

    await addWorkflowNode(page, 'io');
    await page.getByTestId('workflow-add-node').click();
    const aiCatalogItem = page.getByTestId('workflow-node-catalog-item-ai');
    await expect(aiCatalogItem.getByText('AI', { exact: true })).toBeVisible();
    await aiCatalogItem.click();

    const ioNode = page.locator('.react-flow__node').filter({ hasText: 'IO' }).last();
    const aiNode = page.locator('.react-flow__node-ai').last();
    await aiNode.locator('.node-v2-card-header').click();
    await expect(aiNode.locator('.node-v2-appendix-label-text')).toHaveText('AI');
    await expect(ioNode).toBeVisible();
    await expect(aiNode).toBeVisible();

    await aiNode.locator('.node-v2-appendix-label').click();
    await page.locator('.node-v2-appendix-label-input').fill('AI 审查节点');
    await page.keyboard.press('Enter');
    const renamedAiNode = page.locator('.react-flow__node').filter({ hasText: 'AI 审查节点' }).last();
    await expect(renamedAiNode.locator('.node-v2-appendix-label-text')).toHaveText('AI 审查节点');

    await renamedAiNode.getByTitle('锁定').click();
    await expect(renamedAiNode.getByTitle('解锁')).toBeVisible();

    await page.getByTestId('workflow-save').click();
    await expect
      .poll(async () => Boolean(await readWorkflowByName(page, workflowName)), {
        timeout: 10_000,
        intervals: [250, 500, 1_000],
      })
      .toBe(true);

    const savedWorkflow = await readWorkflowByName(page, workflowName);
    const savedDocument = await readWorkflowDocument(page, (savedWorkflow as { id: string }).id);
    const savedNodes = Array.isArray(savedDocument?.nodes) ? savedDocument.nodes : [];
    expect(savedNodes.some((node: { type?: string }) => node.type === 'io')).toBe(true);
    expect(
      savedNodes.some(
        (node: { type?: string; data?: { label?: string; locked?: boolean } }) =>
          node.type === 'ai' && node.data?.label === 'AI 审查节点' && node.data?.locked === true,
      ),
    ).toBe(true);
  });

  test('workflow can save and reload a created workflow', async ({ page }) => {
    const workflowName = `E2E Workflow Save ${Date.now().toString(36)}`;

    await clearLocalState(page);

    await expect(page.getByTestId('workflow-page')).toBeVisible();

    await page.getByTestId('workflow-new').click();
    await page.locator('.workflow-toolbar__title--editable').click();
    await page.locator('.workflow-toolbar__title-input').fill(workflowName);
    await page.keyboard.press('Enter');
    const beforeCount = await readStableNodeCount(page);
    await addTextInputNode(page);
    const expectedNodeCount = beforeCount + 1;
    await page.getByTestId('workflow-save').click();

    await expect
      .poll(async () => Boolean(await readWorkflowByName(page, workflowName)), {
        timeout: 10_000,
        intervals: [250, 500, 1_000],
      })
      .toBe(true);

    const savedWorkflow = await readWorkflowByName(page, workflowName);
    const workflowId = (savedWorkflow as { id?: string }).id;
    expect(typeof workflowId).toBe('string');

    const savedDocument = await readWorkflowDocument(page, workflowId as string);
    expect(savedDocument?.name).toBe(workflowName);
    expect(Array.isArray(savedDocument?.nodes) ? savedDocument.nodes.length : 0).toBe(expectedNodeCount);

    await page.reload();
    await expect(page.getByTestId('workflow-page')).toBeVisible();
    await expect(page.locator('.workflow-toolbar__title')).toHaveText(workflowName);
    await expect(page.locator('.react-flow__node')).toHaveCount(expectedNodeCount);
  });

  test('workflow can duplicate and delete a saved workflow', async ({ page }) => {
    const workflowName = `E2E Workflow Duplicate ${Date.now().toString(36)}`;

    await clearLocalState(page);

    await expect(page.getByTestId('workflow-page')).toBeVisible();

    await page.getByTestId('workflow-new').click();
    await page.locator('.workflow-toolbar__title--editable').click();
    await page.locator('.workflow-toolbar__title-input').fill(workflowName);
    await page.keyboard.press('Enter');
    await addTextInputNode(page);
    await page.getByTestId('workflow-save').click();

    await expect
      .poll(async () => Boolean(await readWorkflowByName(page, workflowName)), {
        timeout: 10_000,
        intervals: [250, 500, 1_000],
      })
      .toBe(true);
    const original = await readWorkflowByName(page, workflowName);
    const originalId = (original as { id?: string }).id;
    expect(typeof originalId).toBe('string');

    await page.getByTestId('workflow-duplicate').click();

    await expect
      .poll(
        async () => Boolean(await readDuplicateWorkflow(page, originalId as string, workflowName)),
        {
          timeout: 10_000,
          intervals: [250, 500, 1_000],
        },
      )
      .toBe(true);

    const duplicated = await readDuplicateWorkflow(page, originalId as string, workflowName);
    const duplicatedId = (duplicated as { id?: string }).id;
    expect(typeof duplicatedId).toBe('string');
    await expect(page.locator('.workflow-toolbar__title')).toHaveText((duplicated as { name: string }).name);

    await page.getByTestId('workflow-delete').click();
    const deleteDialog = page.getByRole('dialog', {
      name: `删除“${(duplicated as { name: string }).name}”？`,
    });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole('button', { name: '删除', exact: true }).click();

    await expect
      .poll(
        async () => readWorkflowExistence(page, originalId as string, duplicatedId as string),
        {
          timeout: 10_000,
          intervals: [250, 500, 1_000],
        },
      )
      .toEqual({ originalExists: true, duplicateExists: false });
  });

  test('workflow import opens a new unsaved draft tab without persisting to the library', async ({ page }) => {
    await clearLocalState(page);

    await expect(page.getByTestId('workflow-page')).toBeVisible();

    await addTextInputNode(page);
    await page.getByRole('button', { name: '保存', exact: true }).click();

    const beforeImport = await page.evaluate(async () => {
      const response = await fetch('/api/workflows');
      const payload = await response.json();
      return {
        count: payload.data?.length,
        id: payload.data?.[0]?.id,
      };
    });
    const currentWorkflowId = beforeImport.id;
    expect(typeof currentWorkflowId).toBe('string');

    const importedWorkflow = {
      id: currentWorkflowId,
      name: '冲突导入工作流',
      version: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      nodes: [{ id: 'legacy-ai', type: 'aiV3', position: { x: 0, y: 0 }, data: { mode: 'image' } }],
      edges: [],
      settings: {},
    };

    await page.getByTestId('workflow-import-file').setInputFiles({
      name: 'conflict-workflow.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(importedWorkflow), 'utf8'),
    });

    await expect(page.locator('.workflow-import-modal__dialog')).toBeVisible();
    await expect(page.getByText('已打开为新的未保存标签页。保存时会创建新的工作流记录。')).toBeVisible();
    await expect(page.getByText(/workflow\.id/)).toBeVisible();
    await expect(page.getByText('用其他方式重新导入')).toHaveCount(0);
    await expect(page.getByTestId('workflow-document-tabs')).toContainText('conflict-workflow *');
    await expect(page.getByTestId('rf__node-legacy-ai')).toHaveClass(/react-flow__node-ai\b/);

    const afterImport = await page.evaluate(async (originalId) => {
      const response = await fetch('/api/workflows');
      const payload = await response.json();
      return {
        count: payload.data?.length,
        originalCount: payload.data?.filter((workflow: { id: string }) => workflow.id === originalId).length,
      };
    }, currentWorkflowId);
    expect(afterImport).toEqual({ count: beforeImport.count, originalCount: 1 });

    await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭' }).click();
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect
      .poll(async () => {
        const response = await page.evaluate(async () => {
          const result = await fetch('/api/workflows');
          return result.json();
        });
        return response.data?.length;
      })
      .toBe((beforeImport.count || 0) + 1);
  });

  test('workflow toolbar can navigate back to settings', async ({ page }) => {
    await clearLocalState(page);

    await expect(page.getByTestId('workflow-page')).toBeVisible();

    await page.getByTestId('workflow-open-settings').click();
    await expect(page.getByTestId('settings-page')).toBeVisible();
  });

  test('workflow editing can undo a newly added node', async ({ page, browserName }) => {
    await clearLocalState(page);

    await expect(page.getByTestId('workflow-page')).toBeVisible();

    const beforeCount = await readStableNodeCount(page);

    await addTextInputNode(page);
    await expect(page.locator('.react-flow__node')).toHaveCount(beforeCount + 1);

    await page.waitForTimeout(300);
    await page.locator('[data-testid="workflow-page"]').click({ position: { x: 40, y: 40 } });
    await page.keyboard.press(browserName === 'webkit' ? 'Meta+Z' : 'Control+Z');
    await expect(page.locator('.react-flow__node')).toHaveCount(beforeCount);
  });

  test('settings connection test syncs models into import list', async ({ page }) => {
    const imageModelId = `gpt-image-1-import-fixture-${Date.now()}`;
    await clearLocalState(page);
    await openConnectionSettings(page);

    await page.route('**/api/settings/test-api', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            message: 'ok',
            models: ['gpt-4.1-mini', imageModelId],
            categorized: {
              chat: ['gpt-4.1-mini'],
              image: [imageModelId],
              video: [],
            },
          },
        }),
      });
    });

    await page.getByTestId('settings-base-url-field').locator('input').fill('https://provider.example/v1');
    await page.getByTestId('settings-api-key-field').locator('input').fill('sk-week10-test');
    await page.getByTestId('settings-provider-auth-type').selectOption('api-key');
    await page.getByTestId('settings-provider-models-endpoint').fill('/v1/models');

    await page.getByTestId('settings-test-connection').click();
    await page.getByTestId('settings-module-models').click();

    await expect(page.getByTestId('settings-importable-models-panel')).toBeVisible();
    await page.getByRole('group', { name: '类型' }).getByRole('button', { name: /图像/ }).click();
    await page.getByRole('button', { name: '全选本类型可见模型' }).click();
    await expect(page.getByTestId(`settings-importable-model-${imageModelId}`)).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('group', { name: '类型' }).getByRole('button', { name: /对话/ }).click();
    await page.getByTestId('settings-importable-model-gpt-4.1-mini').click();
    await expect(page.getByText('已选 2 个')).toBeVisible();
    await page.getByTestId('settings-import-selected-models').click();

    await page.getByRole('group', { name: '类型' }).getByRole('button', { name: /图像/ }).click();
    const imageModel = page.getByTestId(`settings-project-model-card-${imageModelId}`);
    await expect(imageModel).toBeVisible();
    await expect(page.getByRole('region', { name: '模型配置' })).toBeHidden();
    await imageModel.click();
    await expect(page.getByRole('region', { name: '模型配置' }).getByText('接口模式')).toBeVisible();

    await page.getByRole('button', { name: '批量管理' }).click();
    const batch = page.getByRole('group', { name: '批量操作' });
    await batch.getByRole('button', { name: '全选本类型', exact: true }).click();
    await expect(batch.getByText('已选 1 个')).toBeVisible();
    await batch.getByRole('button', { name: '全选匹配模型', exact: true }).click();
    await expect(batch.getByText('已选 2 个')).toBeVisible();
    await batch.getByRole('button', { name: '批量停用' }).click();
    await expect(imageModel).toContainText('已停用');
    await page.getByRole('group', { name: '类型' }).getByRole('button', { name: /对话/ }).click();
    const chatModel = page.getByTestId('settings-project-model-card-gpt-4.1-mini');
    await expect(chatModel).toContainText('已停用');
    await batch.getByRole('button', { name: '批量启用' }).click();
    await expect(chatModel).toContainText('可用');
    await page.getByRole('group', { name: '类型' }).getByRole('button', { name: /图像/ }).click();
    await expect(imageModel).toContainText('可用');
    await batch.getByRole('button', { name: '批量配置' }).click();
    const batchConfig = page.getByRole('form', { name: '批量配置' });
    await expect(batchConfig.getByRole('button', { name: '应用配置' })).toBeDisabled();
    await batchConfig.getByLabel('批量接口模式').selectOption('custom');
    await batchConfig.getByRole('checkbox', { name: '更新自定义接口路径' }).check();
    await batchConfig.getByLabel('批量自定义接口路径').fill('/v1/custom');
    await batchConfig.getByRole('button', { name: '应用配置' }).click();
    await expect(batchConfig).toBeHidden();
    await expect(batch.getByText('已选 2 个')).toBeVisible();

    await page.getByRole('button', { name: '退出批量管理' }).click();
    // The image model was open before entering batch management.
    const config = page.getByRole('region', { name: '模型配置' });
    await expect(config.getByPlaceholder('/v1/your/custom/path')).toHaveValue('/v1/custom');
    await page.getByRole('group', { name: '类型' }).getByRole('button', { name: /对话/ }).click();
    await chatModel.click();
    await expect(config.getByPlaceholder('/v1/your/custom/path')).toHaveValue('/v1/custom');

    await page.getByRole('button', { name: '批量管理', exact: true }).click();
    await batch.getByRole('button', { name: '全选匹配模型', exact: true }).click();
    await batch.getByRole('button', { name: '批量移除' }).click();
    await page.getByRole('button', { name: '确认移除' }).click();
    await expect(page.locator('[data-testid^="settings-project-model-card-"]')).toHaveCount(0);
  });

  test('settings distinguishes an empty model list from connection failure', async ({ page }) => {
    await clearLocalState(page);
    await openConnectionSettings(page);
    let fails = false;
    await page.route('**/api/settings/test-api', (route) =>
      fails ? route.fulfill({
        status: 502,
        json: { success: false, error: { code: 'SETTINGS_MODEL_LIST_AUTH_FAILED', message: '连接测试失败' } },
      }) : route.fulfill({ json: { success: true, data: { models: [] } } }),
    );
    await page.getByTestId('settings-base-url-field').locator('input').fill('https://provider.example/v1');
    await page.getByTestId('settings-api-key-field').locator('input').fill('sk-empty-test');
    const testConnection = page.getByTestId('settings-test-connection');
    const manual = page.getByRole('button', { name: '手动添加模型', exact: true });

    await testConnection.click();
    await expect(page.getByRole('status').filter({ hasText: '连接成功，未返回模型列表' })).toBeVisible();
    await expect(manual).toBeVisible();

    fails = true;
    await testConnection.click();
    await expect(page.getByRole('alert').filter({ hasText: '服务拒绝了请求' })).toBeVisible();
    await expect(page.getByText('请检查 API 密钥和访问权限。')).toBeVisible();
    await expect(manual).toHaveCount(0);

    fails = false;
    await testConnection.click();
    await manual.click();
    await expect(page.getByPlaceholder('如 midjourney')).toBeVisible();
  });

  test('settings connection failure shows visible feedback and does not import phantom models', async ({ page }) => {
    await clearLocalState(page);
    await openConnectionSettings(page);

    await page.route('**/api/settings/test-api', async (route) => {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          error: {
            code: 'UPSTREAM_TIMEOUT',
            message: '上游连接超时',
          },
        }),
      });
    });

    await page.getByTestId('settings-base-url-field').locator('input').fill('https://provider.example/v1');
    await page.getByTestId('settings-api-key-field').locator('input').fill('sk-week15-failure');
    await page.getByTestId('settings-provider-auth-type').selectOption('api-key');
    await page.getByTestId('settings-provider-models-endpoint').fill('/v1/models');

    const failedConnection = page.waitForResponse(
      (response) => response.url().includes('/api/settings/test-api') && response.status() === 502,
    );
    await page.getByTestId('settings-test-connection').click();
    await failedConnection;

    await page.getByTestId('settings-module-diagnostics').click();
    await expect(page.getByTestId('settings-page')).toContainText('上游连接超时');
    await expect(page.getByTestId('settings-importable-models-panel')).toHaveCount(0);
    await expect(page.locator('[data-testid^="settings-project-model-card-"]')).toHaveCount(0);
  });

  test('settings exposes the reorganized primary modules', async ({ page }) => {
    await clearLocalState(page);
    await openSettings(page);
    for (const moduleId of ['overview', 'connection', 'models', 'workspace', 'diagnostics']) {
      await expect(page.getByTestId(`settings-module-${moduleId}`)).toBeVisible();
    }
    await expect(page.getByTestId('settings-module-agent')).toHaveCount(0);
    await expect(page.getByTestId('settings-module-account_details')).toHaveCount(0);
  });
});
