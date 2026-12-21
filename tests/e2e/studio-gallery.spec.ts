import { expect, test } from '@playwright/test';
import { openAssetLibrary } from './helpers/studio-helpers';

test('canvas component gallery includes new-node and context menus in light theme', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/?view=canvas-components');
  const gallery = page.getByRole('main', { name: '画布组件库' });
  await gallery.getByRole('button', { name: '切换浅色模式' }).click();
  await expect(gallery).toHaveAttribute('data-theme', 'light');

  const nodes = gallery.locator('.react-flow__node');
  await expect(nodes).toHaveCount(4);
  await gallery.getByTestId('workflow-add-node').click();
  await gallery.getByRole('dialog', { name: '新建节点' }).getByTestId('workflow-node-catalog-item-ai').click();
  await expect(nodes).toHaveCount(5);
  await nodes.last().click({ button: 'right' });
  await gallery.getByRole('group', { name: '节点右键菜单' }).getByRole('button', { name: '删除节点' }).click();
  await expect(nodes).toHaveCount(4);
  await page.mouse.click(1200, 150);
  await page.mouse.click(1200, 150, { button: 'right' });
  await expect(gallery.getByRole('group', { name: '画布右键菜单' }).getByRole('button', { name: '粘贴节点' })).toBeDisabled();
});

test('gallery group controls share the selection toolbar and compact layout', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/?view=canvas-components');
  const group = page.locator('.flow-node--group');
  await group.locator('.flow-node__icon').click();
  await expect(page.locator('.node-v2-appendix-bar')).toHaveCount(1);
  await group.getByRole('button', { name: '节点组颜色' }).click();
  await group.getByTitle('蓝 · 文本').click();
  await expect(group).toHaveAttribute('data-group-tinted', 'true');
  await group.getByTitle('折叠节点组').click();
  await expect(group.locator('.flow-group__count-pill')).toHaveText('3 节点');
  await expect(group).toHaveCSS('height', '56px');
});

test('large canvas editor panels leave the canvas and their backdrops unfiltered', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?view=canvas-components');
  const panel = page.locator('.workflow-style-panel-shell');
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((element) => element.clientWidth * element.clientHeight)).toBeGreaterThan(80_000);

  await expect(panel).toHaveCSS('backdrop-filter', 'none');
  await expect(page.locator('.react-flow')).toHaveCSS('filter', 'none');
  await expect(page.locator('[data-glisse-backdrop], feDisplacementMap')).toHaveCount(0);
});

test('canvas gallery exercises workflow library, import and export using local fixtures', async ({ page }) => {
  const apiRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url());
  });
  await page.goto('/?view=canvas-components');
  await page.getByRole('button', { name: '切换浅色模式' }).click();
  await page.getByTestId('workflow-open-library').click();
  const library = page.getByRole('dialog', { name: '工作流库' });
  await expect(library).toHaveAttribute('data-theme', 'light');
  const search = library.getByRole('searchbox', { name: '搜索工作流' });
  await search.fill('无法匹配的名称');
  await expect(library.getByText('没有匹配的工作流')).toBeVisible();
  await search.fill('基础图生图');
  await library.getByTestId('workflow-library-row-draft').getByRole('button', { name: '复制', exact: true }).click();
  await expect(library.getByRole('button', { name: '基础图生图 副本', exact: true })).toBeVisible();
  await library.getByTestId('workflow-library-row-draft').getByRole('button', { name: '重命名', exact: true }).click();
  const name = library.getByRole('textbox', { name: '工作流名称' });
  await name.fill('基础图生图示例');
  await name.press('Enter');
  await expect(library.getByRole('button', { name: '基础图生图示例', exact: true })).toBeVisible();
  await library.getByRole('button', { name: '关闭工作流库', exact: true }).click();

  await page.getByTestId('workflow-import').click();
  const report = page.getByRole('dialog', { name: '工作流导入结果' });
  await expect(report.getByText('示例报告：参考素材需要重新选择。')).toBeVisible();
  await report.getByRole('button', { name: '关闭' }).click();
  await expect(page.getByRole('button', { name: '导入演示，未保存' })).toBeVisible();

  await page.getByTestId('workflow-export').click();
  const exportDialog = page.getByRole('dialog', { name: '导出工作流' });
  await exportDialog.getByRole('button', { name: '仅导出工作流（JSON）' }).click();
  await expect(exportDialog).toBeHidden();
  expect(apiRequests).toEqual([]);
});

test('canvas gallery exercises the real asset library without project requests', async ({ page }, testInfo) => {
  const apiRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url());
  });
  await page.goto('/?view=canvas-components');
  await page.getByRole('button', { name: '切换浅色模式' }).click();
  await openAssetLibrary(page);
  const assets = page.getByRole('dialog', { name: '资产库', exact: true });
  await expect(assets).toHaveAttribute('data-theme', 'light');
  await assets.getByRole('combobox', { name: '素材类型' }).selectOption('text');
  await expect(assets.getByRole('button', { name: '查看 示例提示词' })).toBeVisible();
  await expect(assets.getByRole('button', { name: '查看 示例参考图' })).toHaveCount(0);
  await assets.getByRole('button', { name: '收藏 示例提示词', exact: true }).click();
  await expect(assets.getByRole('button', { name: '取消收藏 示例提示词' })).toBeVisible();
  await assets.getByRole('combobox', { name: '素材类型' }).selectOption('image');
  await assets.getByRole('button', { name: '查看 示例参考图' }).click();
  await expect(assets.getByRole('button', { name: '新建节点' })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('asset-library-light.png') });
  await assets.getByRole('button', { name: '查看大图' }).click();
  await page.getByRole('button', { name: '关闭大图' }).click();
  await expect(assets.getByRole('button', { name: '查看大图' })).toBeFocused();
  await assets.getByRole('button', { name: '新建节点' }).click();
  await expect(assets).toBeHidden();
  await expect(page.locator('.react-flow__node').getByRole('img', { name: '示例参考图' })).toBeVisible();
  expect(apiRequests).toEqual([]);
});

test('canvas gallery exercises actual settings without project requests', async ({ page }) => {
  const apiRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url());
  });
  await page.goto('/?view=canvas-components');
  const trigger = page.getByRole('button', { name: '打开设置' });
  await trigger.click();
  const settings = page.getByRole('dialog', { name: '工作室设置' });
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => settings.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true);
  await settings.getByTestId('settings-module-connection').click();
  await settings.getByTestId('settings-test-connection').click();
  await expect(settings.getByRole('status').filter({ hasText: '2 个模型' })).toBeVisible();
  await settings.getByTestId('settings-module-models').click();
  await settings.getByTestId('settings-importable-model-demo-chat').click();
  await settings.getByTestId('settings-import-selected-models').click();
  await expect(settings.getByTestId('settings-project-model-card-demo-chat')).toBeVisible();
  await settings.getByTestId('settings-module-workspace').click();
  await settings.getByRole('button', { name: '浅色', exact: true }).click();
  await expect(settings).toHaveAttribute('data-theme', 'light');
  await settings.getByTestId('settings-pick-storage-path').click();
  await settings.getByTestId('settings-save-storage-path').click();
  await expect(settings.getByTestId('settings-storage-effective-root')).toContainText('/演示/自定义数据');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(apiRequests).toEqual([]);
});

test('canvas gallery opens the real image editor with a themed layer menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/?view=canvas-components');
  const gallery = page.getByRole('main', { name: '画布组件库' });
  await gallery.getByRole('button', { name: '切换浅色模式' }).click();
  await gallery.getByRole('img', { name: '输出预览', exact: true }).dblclick();
  const preview = page.getByRole('dialog', { name: '输出预览' });
  await preview.getByRole('button', { name: '画板', exact: true }).click();
  const editor = page.locator('.node-canvas-editor-modal');
  await expect(editor).toHaveAttribute('data-theme', 'light');
  const trigger = editor.getByRole('button', { name: '图层菜单' });
  await trigger.click();
  const layerActions = editor.getByRole('group', { name: '图层操作' });
  await expect(layerActions).toBeVisible();
  await expect(layerActions.locator('..').locator(':scope > .ui-glass-backdrop')).toHaveCSS('backdrop-filter', 'none');
  await layerActions.getByRole('button', { name: '复制图层' }).focus();
  await page.keyboard.press('Escape');
  await expect(layerActions).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await layerActions.getByRole('button', { name: '复制图层' }).click();
  await expect(editor.getByRole('button', { name: /选择图层：.*副本/ })).toHaveAttribute('aria-pressed', 'true');
});

test('studio component gallery uses shared form controls and workspace dialogs in both themes', async ({ page }) => {
  await page.goto('/?view=studio-components');
  const gallery = page.getByRole('main', { name: '工作室组件库' });
  const enabled = gallery.getByRole('switch', { name: '启用当前配置' });
  await expect(enabled).toBeChecked();
  await enabled.press('Space');
  await expect(enabled).not.toBeChecked();
  const key = gallery.getByLabel('访问密钥');
  await expect(key).toHaveAttribute('type', 'password');
  await gallery.getByRole('button', { name: '显示密码' }).click();
  await expect(key).toHaveAttribute('type', 'text');
  await expect(gallery.getByLabel('必填项')).toHaveAttribute('aria-invalid', 'true');
  await expect(gallery.getByRole('button', { name: '保存不可用' })).toBeDisabled();
  const brushSize = gallery.getByRole('slider', { name: '画笔大小' });
  await expect(brushSize).toHaveValue('12');
  await brushSize.press('ArrowRight');
  await expect(brushSize).toHaveValue('13');
  const brushColor = gallery.getByLabel('画笔颜色');
  await brushColor.fill('#1166dd');
  await expect(brushColor).toHaveValue('#1166dd');
  const linked = gallery.getByRole('checkbox', { name: '保持比例' });
  await expect(linked).toBeChecked();
  await linked.press('Space');
  await expect(linked).not.toBeChecked();
  await gallery.getByRole('textbox', { name: '画板备注' }).fill('调整画笔和图层');
  const notesPreview = gallery.getByRole('textbox', { name: '备注预览' });
  await expect(notesPreview).toHaveValue('调整画笔和图层');
  await expect(notesPreview).toHaveAttribute('readonly', '');
  await gallery.getByRole('searchbox', { name: '搜索演示模型' }).fill('图像');
  await expect(gallery.getByRole('button', { name: '项目图像模型' })).toBeVisible();
  await expect(gallery.getByRole('button', { name: '项目视频模型' })).toHaveCount(0);

  const trigger = gallery.getByRole('button', { name: '打开工作区弹窗' });
  const dialog = gallery.getByRole('dialog', { name: '工作区弹窗演示' });
  for (const [label, tone, background] of [
    ['深色', 'dark', 'rgb(40, 40, 40)'],
    ['浅色', 'light', 'rgb(255, 255, 255)'],
  ]) {
    const toggle = gallery.getByRole('button', { name: label });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(gallery).toHaveAttribute('data-theme', tone);
    await trigger.click();
    const material = dialog.locator('.modal-surface > .ui-glass-backdrop');
    await expect(material).toHaveCSS('background-color', background);
    expect(await material.evaluate((element) => element.clientWidth * element.clientHeight)).toBeGreaterThan(80_000);
    await expect(material).toHaveCSS('backdrop-filter', 'none');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  }
});
