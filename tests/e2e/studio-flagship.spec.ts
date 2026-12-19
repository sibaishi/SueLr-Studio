import { expect, test } from '@playwright/test';
import { clearLocalState, openSettings, readStableNodeCount } from './helpers/studio-helpers';

test.describe('studio flagship regression suite', () => {
  test('1024x680 Electron minimum window layout keeps workspace, results drawer, and settings within viewport', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 680 });
    await clearLocalState(page);

    const toggleResultsButton = page.getByTestId('workflow-toggle-right-panel');
    if ((await toggleResultsButton.getAttribute('aria-pressed')) !== 'true') {
      await toggleResultsButton.click();
    }
    await expect(page.getByRole('complementary', { name: '结果与经过' })).toBeVisible();

    const workspaceOverflow = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(workspaceOverflow).toBeLessThanOrEqual(1024);

    await openSettings(page);

    const settingsOverflow = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(settingsOverflow).toBeLessThanOrEqual(1024);

    const closeSettingsButton = page.getByRole('button', { name: '关闭设置', exact: true });
    await expect(closeSettingsButton).toBeVisible();
    const box = await closeSettingsButton.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(1024);
      expect(box.y + box.height).toBeLessThanOrEqual(680);
    }

    await closeSettingsButton.click();
    await expect(page.getByTestId('settings-page')).toHaveCount(0);
  });

  test('first-run onboarding keeps sticky footer visible and applies provider presets at 1440x900', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.request.post('/api/settings/reset');
    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await page.reload();

    const skipButton = page.getByTestId('onboarding-skip');
    await expect(skipButton).toBeVisible({ timeout: 10_000 });
    await expect(skipButton).toContainText('我稍后再配置');

    const skipBox = await skipButton.boundingBox();
    expect(skipBox).not.toBeNull();
    if (skipBox) {
      expect(skipBox.y).toBeGreaterThanOrEqual(0);
      expect(skipBox.y + skipBox.height).toBeLessThanOrEqual(900);
    }

    const baseUrlInput = page.locator('#onboarding-base');
    await page.getByRole('button', { name: 'Ollama 本地' }).click();
    await expect(baseUrlInput).toHaveValue('http://127.0.0.1:11434/v1');

    await page.getByRole('button', { name: '硅基流动' }).click();
    await expect(baseUrlInput).toHaveValue('https://api.siliconflow.cn/v1');

    await skipButton.click();
    await expect(page.getByTestId('workflow-page')).toBeVisible({ timeout: 10_000 });
  });

  test('Cmd/Ctrl+K command palette adds an IO node and ? opens shortcut sheet', async ({ page }) => {
    await clearLocalState(page);
    await page.getByTestId('workflow-new').click();

    const beforeCount = await readStableNodeCount(page);

    await page.keyboard.press('Control+k');
    const palette = page.getByTestId('command-palette-modal');
    await expect(palette).toBeVisible();

    const searchInput = palette.locator('input');
    await expect(searchInput).toBeFocused();
    await searchInput.fill('IO');
    await page.keyboard.press('Enter');

    await expect(palette).toHaveCount(0);
    await expect(page.locator('.react-flow__node')).toHaveCount(beforeCount + 1);
    await expect(page.locator('.react-flow__node-io')).toHaveCount(1);

    await page.locator('.react-flow__pane').click({ position: { x: 160, y: 160 } });
    await page.keyboard.press('?');
    const shortcutModal = page.getByTestId('shortcut-help-modal');
    await expect(shortcutModal).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(shortcutModal).toHaveCount(0);
  });

  test('blank canvas right-click menu creates a new AI node', async ({ page }) => {
    await clearLocalState(page);
    await page.getByTestId('workflow-new').click();

    const beforeCount = await readStableNodeCount(page);
    const beforeAiCount = await page.locator('.react-flow__node-ai').count();

    await page.locator('.react-flow__pane').click({
      button: 'right',
      position: { x: 420, y: 260 },
    });

    const newIoButton = page.getByRole('button', { name: '新建 IO 节点', exact: true });
    const newAiButton = page.getByRole('button', { name: '新建 AI 节点', exact: true });
    await expect(newIoButton).toBeVisible();
    await expect(newAiButton).toBeVisible();

    await newAiButton.click();

    await expect(page.locator('.react-flow__node')).toHaveCount(beforeCount + 1);
    await expect(page.locator('.react-flow__node-ai')).toHaveCount(beforeAiCount + 1);
  });

  test('backend-offline runtime capabilities renders BootstrapBlocker cleanly without crashing', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    const failOffline = (route: Parameters<Parameters<typeof page.route>[1]>[0]) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          error: { code: 'SERVICE_UNAVAILABLE', message: 'Backend offline fixture' },
        }),
      });

    await page.route('**/api/health', failOffline);
    await page.route('**/api/runtime/capabilities', failOffline);
    await page.route('**/api/capabilities/runtime', failOffline);

    await page.goto('/');

    const blocker = page.getByTestId('bootstrap-blocker');
    await expect(blocker).toBeVisible({ timeout: 10_000 });
    await expect(blocker).toContainText('无法连接到本地服务');
    expect(pageErrors).toHaveLength(0);
  });
});
