import { expect, type Page, test } from '@playwright/test';

const fills = {
  light: 'rgb(255, 255, 255)',
  dark: 'rgb(40, 40, 40)',
};

async function switchTheme(page: Page, theme: keyof typeof fills) {
  const root = page.locator('html');
  for (let step = 0; step < 3 && (await root.getAttribute('data-theme')) !== theme; step++) {
    await page.getByTestId('workflow-toggle-theme').click();
  }
  await expect(root).toHaveAttribute('data-theme', theme);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('suelr_onboarding_dismissed', 'true'));
  await page.reload();
  await page.getByTestId('workflow-import-file').setInputFiles({
    name: 'glass-sampling.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        id: 'glass-sampling',
        name: '玻璃采样检查',
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        nodes: [
          {
            id: 'glass-group',
            type: 'group',
            position: { x: 0, y: 0 },
            ui: { width: 756, height: 420 },
            data: { title: '合规与文案质检组' },
          },
          { id: 'glass-io', type: 'io', ui: { parentId: 'glass-group' }, position: { x: 28, y: 84 }, data: {} },
          { id: 'glass-ai', type: 'ai', ui: { parentId: 'glass-group' }, position: { x: 420, y: 84 }, data: {} },
        ],
        edges: [],
        settings: {},
      }),
    ),
  });
  await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: 'glass-sampling，未保存', exact: true }).click();
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
});

test('node and group backgrounds are solid and keep their contours in both themes', async ({ page }) => {
  const grid = page.locator('.react-flow > .workflow-grid-dots');
  await expect(grid).toBeVisible();
  await expect(page.locator('.react-flow')).toHaveCSS('filter', 'none');
  await expect(page.locator('[data-glisse-backdrop], feDisplacementMap')).toHaveCount(0);

  for (const theme of ['light', 'dark'] as const) {
    await switchTheme(page, theme);
    for (const variant of ['group', 'card'] as const) {
      const shell = page.locator(`.workflow-node-shell[data-variant="${variant}"]`).first();
      const material = shell.locator(':scope > .ui-glass-backdrop');
      await expect(material).toHaveCSS('background-color', fills[theme]);
      await expect(material).toHaveCSS('backdrop-filter', 'none');
      // The material and its highlight must have the host's actual contour.
      const contour = await shell.evaluate((element) => {
        const host = getComputedStyle(element);
        const glass = element.querySelector(':scope > .ui-glass-backdrop')!;
        const material = getComputedStyle(glass);
        const highlight = getComputedStyle(glass, '::before');
        return {
          host: host.getPropertyValue('corner-shape'),
          material: material.getPropertyValue('corner-shape'),
          highlight: highlight.getPropertyValue('corner-shape'),
          finish: getComputedStyle(glass, '::after').getPropertyValue('corner-shape'),
          hostRadius: host.borderTopLeftRadius,
          glassRadius: material.borderTopLeftRadius,
        };
      });
      expect(contour.host).toMatch(/squircle|superellipse\(2\)/);
      expect(contour.material).toBe(contour.host);
      expect(contour.highlight).toBe(contour.host);
      expect(contour.finish).toBe(contour.host);
      expect(contour.glassRadius).toBe(contour.hostRadius);
    }
  }
});

test('selection toolbars avoid group controls and collapse into one row', async ({ page }) => {
  await switchTheme(page, 'dark');
  const group = page.locator('.flow-node--group');
  const io = page.locator('.react-flow__node-io');
  const ai = page.locator('.react-flow__node-ai');
  const bar = page.locator('.node-v2-appendix-bar');
  const groupHeader = group.locator('.flow-node__header');
  const groupIcon = groupHeader.locator('.flow-node__icon');
  await io.hover();
  await expect(bar).toHaveCount(0);
  await io.locator('.node-v2-card-header').click();
  await expect(io.getByRole('group', { name: '节点操作' })).toBeVisible();
  await expect(bar).toHaveCount(1);
  await expect(page.locator('.workflow-style-panel-shell')).toBeVisible();
  await expect(io.getByTitle('锁定', { exact: true })).toBeVisible();
  await io.getByTitle('锁定', { exact: true }).click({ trial: true });
  await expect
    .poll(async () => {
      const rect = await bar.boundingBox();
      const header = await groupHeader.boundingBox();
      return rect && header && (rect.y + rect.height < header.y || rect.y > header.y + header.height);
    })
    .toBe(true);
  await expect(bar).toHaveCSS('background-color', fills.dark);
  await switchTheme(page, 'light');
  await expect(bar).toHaveCSS('background-color', fills.light);
  await page.setViewportSize({ width: 1440, height: 1300 });
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await expect(io.locator('.workflow-toolbar--bottom')).toBeVisible();
  await io.getByTitle('锁定', { exact: true }).click({ trial: true });
  await groupIcon.hover();
  await expect(bar).toHaveCount(1);
  await ai.locator('.node-v2-card-header').click({ modifiers: ['Shift'] });
  await expect(page.getByRole('group', { name: '批量操作' })).toBeVisible();
  await expect(bar).toHaveCount(1);
  await expect(bar).toHaveCSS('background-color', fills.light);
  await groupIcon.click();
  await expect(group.getByRole('group', { name: '节点组操作' })).toBeVisible();
  await expect(bar).toHaveCount(1);
  await bar.getByTitle('点击重命名').click();
  const title = group.getByRole('textbox', { name: '节点组名称' });
  await expect(title).toBeFocused();
  await title.fill('文案检查');
  await title.press('Enter');
  await expect(bar.locator('.node-v2-appendix-label-text')).toHaveText('文案检查');
  await expect(bar.getByTitle('整理组内节点')).toBeVisible();
  await expect(bar.getByTitle('贴合内容尺寸')).toBeVisible();
  await expect(page.getByTitle('整理组内节点')).toHaveCount(1);
  await expect(groupHeader.locator('.flow-group__count-pill')).toHaveText('2 节点');
  await expect(groupHeader.locator('.flow-group__count-pill')).toHaveAttribute('title', /输入 1/);
  await bar.getByRole('button', { name: '节点组颜色' }).click();
  await expect(bar).toHaveCSS('background-color', fills.light);
  await page.keyboard.press('Escape');
  await expect(bar.getByTitle('紫 · 图像')).toHaveCount(0);
  await bar.getByRole('button', { name: '节点组颜色' }).click();
  await bar.getByTitle('紫 · 图像').click();
  await expect(group).toHaveAttribute('data-group-tinted', 'true');
  await bar.getByRole('button', { name: '节点组颜色' }).click();
  await bar.getByTitle('默认').click();
  await expect(group.locator(':scope > .ui-glass-backdrop')).toHaveCSS('background-color', fills.light);
  await group.getByTitle('折叠节点组').click();
  await expect(group).toHaveCSS('height', '56px');
  await expect(group.getByTitle('展开节点组')).toBeVisible();
  await expect(group.locator('.flow-group__collapsed-summary')).toHaveCount(0);
  await expect(bar.getByTitle('整理组内节点')).toHaveCount(0);
  await bar.getByTitle('锁定节点组').click();
  await expect(groupHeader.getByTitle('解锁节点组')).toBeVisible();
  await bar.getByTitle('禁用整组').click();
  await expect(groupHeader.getByText('已禁用')).toBeVisible();
  expect(await groupHeader.evaluate((header) => header.scrollHeight <= header.clientHeight)).toBe(true);
  await bar.getByTitle('启用整组').click();
  await groupHeader.getByTitle('解锁节点组').click();
  await group.getByTitle('展开节点组').click();
  await expect(io).toBeVisible();
  const handle = await groupIcon.boundingBox();
  if (!handle) throw new Error('Missing group drag handle');
  await page.mouse.move(handle.x + 10, handle.y + 10);
  await page.mouse.down();
  await page.mouse.move(handle.x + 60, handle.y + 30, { steps: 6 });
  await expect(bar).toHaveCount(0);
  await page.mouse.up();
  await expect(bar).toHaveCount(1);
  await page.locator('.react-flow__pane').click({ position: { x: 130, y: 160 } });
  await expect(bar).toHaveCount(0);
});
