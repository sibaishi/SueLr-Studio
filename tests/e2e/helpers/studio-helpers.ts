import { expect, type Page } from '@playwright/test';

export async function clearLocalState(page: Page) {
  await page.goto('/');
  await page.request.post('/api/settings/reset');
  await page.evaluate(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem('suelr_onboarding_dismissed', 'true');
  });
  await page.reload();

  await expect(page.getByTestId('workflow-page')).toBeVisible({ timeout: 10_000 });
}

export async function addTextInputNode(page: Page) {
  await page.getByTestId('workflow-add-node').click();
  await page.getByTestId('workflow-node-catalog-item-io').click();
}

export async function addWorkflowNode(page: Page, nodeType: 'ai' | 'io') {
  await page.getByTestId('workflow-add-node').click();
  await page.getByTestId(`workflow-node-catalog-item-${nodeType}`).click();
}

export async function openSettings(page: Page) {
  await page.getByTestId('workflow-open-settings').click();
  await expect(page.getByTestId('settings-page')).toBeVisible();
}

export async function openAssetLibrary(page: Page) {
  const openFullButton = page.getByTestId('workflow-open-assets');
  if (!(await openFullButton.isVisible())) {
    await page.getByTestId('workflow-toggle-right-panel').click();
  }
  await openFullButton.click();
}

export async function openConnectionSettings(page: Page) {
  await openSettings(page);
  await page.getByTestId('settings-module-connection').click();
  await expect(page.getByTestId('settings-base-url-field')).toBeVisible();
}

export async function readPersistedStudioConfig(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/settings/studio');
    const payload = await response.json();
    const runtime = payload?.data?.runtime;
    const activeConfigId = runtime?.activeConfigId;
    const configs = Array.isArray(runtime?.configs) ? runtime.configs : [];
    const activeConfig = configs.find((config: { id?: string }) => config.id === activeConfigId) ?? configs[0] ?? null;

    return {
      activeConfigId,
      activeConfig,
    };
  });
}

export async function readStableNodeCount(page: Page) {
  await expect
    .poll(
      async () => {
        const first = await page.locator('.react-flow__node').count();
        await page.waitForTimeout(250);
        const second = await page.locator('.react-flow__node').count();
        return first === second ? second : Number.NaN;
      },
      {
        timeout: 5_000,
        intervals: [250, 500],
      },
    )
    .not.toBeNaN();
  return page.locator('.react-flow__node').count();
}

export async function readWorkflowByName(page: Page, name: string) {
  return page.evaluate(async (workflowName) => {
    const response = await fetch('/api/workflows');
    const payload = await response.json();
    const workflows = Array.isArray(payload?.data) ? payload.data : [];
    return workflows.find((workflow: { name?: string }) => workflow.name === workflowName) ?? null;
  }, name);
}

export async function readWorkflowDocument(page: Page, workflowId: string) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/workflows/${encodeURIComponent(id)}`);
    const payload = await response.json();
    return payload?.data ?? null;
  }, workflowId);
}

export async function readDuplicateWorkflow(
  page: Page,
  originalId: string,
  workflowName: string,
) {
  return page.evaluate(
    async ({ sourceId, sourceName }) => {
      const response = await fetch('/api/workflows');
      const payload = await response.json();
      const workflows = Array.isArray(payload?.data) ? payload.data : [];
      return (
        workflows.find(
          (workflow: { id?: string; name?: string }) =>
            workflow.id !== sourceId && typeof workflow.name === 'string' && workflow.name.startsWith(sourceName),
        ) ?? null
      );
    },
    { sourceId: originalId, sourceName: workflowName },
  );
}

export async function readWorkflowExistence(
  page: Page,
  originalId: string,
  duplicatedId: string,
) {
  return page.evaluate(
    async ({ sourceId, copyId }) => {
      const response = await fetch('/api/workflows');
      const payload = await response.json();
      const workflows = Array.isArray(payload?.data) ? payload.data : [];
      return {
        originalExists: workflows.some((workflow: { id?: string }) => workflow.id === sourceId),
        duplicateExists: workflows.some((workflow: { id?: string }) => workflow.id === copyId),
      };
    },
    { sourceId: originalId, copyId: duplicatedId },
  );
}
