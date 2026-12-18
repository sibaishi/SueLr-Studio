import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';
import { addWorkflowNode, clearLocalState, readStableNodeCount } from './helpers/studio-helpers';

test('资产库直接多选、范围收缩、快速查看和紧凑列表', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-open-assets').click();
  const library = page.getByRole('dialog', { name: '资产库', exact: true });
  const prefix = `选取-${Date.now()}`;
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await library.getByTestId('asset-import').setInputFiles(Array.from({ length: 12 }, (_, i) => ({
    name: `${prefix}-${i}.png`, mimeType: 'image/png', buffer: image,
  })));
  await expect(library.getByRole('status')).toHaveText('已导入 12 个素材');
  await library.getByRole('searchbox').fill(prefix);
  await library.getByLabel('资产排序').selectOption('name');
  const cards = library.locator('.asset-library__select');
  await expect(cards).toHaveCount(12);
  const selection = library.locator('.asset-library__select[aria-pressed=true]');
  await cards.first().click();
  await cards.nth(2).click({ modifiers: ['Meta'] });
  await expect(selection).toHaveCount(2);
  await cards.nth(2).press('Space');
  const preview = page.getByRole('dialog', { name: '快速查看' });
  await expect(preview.getByRole('img')).toHaveAttribute('alt', `${prefix}-2.png`);
  await page.keyboard.press('ArrowLeft');
  await expect(preview.getByRole('img')).toHaveAttribute('alt', `${prefix}-0.png`);
  await page.keyboard.press('Space');
  await expect(preview).toBeHidden();
  await expect(cards.nth(2)).toBeFocused();
  await expect(selection).toHaveCount(2);
  await cards.first().click({ button: 'right' });
  const menu = library.getByRole('group', { name: '资产操作' });
  await expect(menu.getByRole('button', { name: '新建 IO（2）' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(library).toBeVisible();
  await cards.first().click();
  await cards.nth(5).click({ modifiers: ['Shift'] });
  await expect(selection).toHaveCount(6);
  await cards.nth(2).click({ modifiers: ['Shift'] });
  await expect(selection).toHaveCount(3);
  await cards.first().press('Control+a');
  await expect(selection).toHaveCount(12);
  await cards.first().click();
  await cards.first().press('ArrowDown');
  await expect(cards.first()).not.toBeFocused();
  await expect(selection).toHaveCount(1);
  await library.getByRole('button', { name: '列表', exact: true }).click();
  await expect(cards.nth(7)).toBeInViewport({ratio: 1});
  await cards.first().press('ArrowDown');
  await expect(cards.nth(1)).toBeFocused();
  await library.getByRole('button', { name: '切换资产详情' }).click();
  await expect(library.getByRole('button', { name: '新建 IO（1）' })).toBeVisible();
  await library.getByRole('button', { name: '切换侧边栏' }).click();
  await expect(library.getByRole('navigation')).toBeHidden();
});

test('资产库在窄窗中可切换侧栏、重试坏图并快速查看文本', async ({ page }) => {
  await page.setViewportSize({width: 780, height: 600});
  await page.goto('/?view=canvas-components');
  await page.getByRole('button', { name: '打开资产库' }).click();
  const library = page.getByRole('dialog', { name: '资产库', exact: true });
  await expect(library.getByRole('navigation')).toBeHidden();
  await library.getByRole('button', { name: '切换侧边栏' }).click();
  await library.getByRole('button', { name: '上传素材' }).click();
  const text = library.getByRole('button', { name: '查看 示例提示词' });
  await expect(text).toBeVisible();
  await expect(library.getByRole('button', { name: '查看 示例参考图' })).toHaveCount(0);
  await text.press('Space');
  await expect(page.getByRole('dialog', { name: '快速查看' })).toContainText('柔和背景');
  await page.keyboard.press('Escape');
  await expect(text).toBeFocused();
  await library.getByTestId('asset-import').setInputFiles({
    name: '坏图.png', mimeType: 'image/png', buffer: Buffer.from('invalid'),
  });
  const retry = library.getByRole('button', { name: '重新加载 坏图.png' });
  await retry.click();
  await expect(retry).toBeVisible();
  await expect(library.getByRole('button', { name: '查看 坏图.png' })).toBeInViewport();
  await expect(library.getByRole('button', { name: '新建 IO（1）' })).toBeInViewport();
});

test('资产库拖入后定位新素材，筛选和取消收藏不保留失效选择', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-open-assets').click();
  const library = page.getByRole('dialog', { name: '资产库', exact: true });
  const name = `拖入-${Date.now()}.png`;
  const search = library.getByRole('searchbox');
  await search.fill('查无此素材');
  await expect(library.getByText(/没有符合条件/)).toBeVisible();
  const files = await page.evaluateHandle((filename) => {
    const transfer = new DataTransfer();
    const binary = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
    transfer.items.add(new File([Uint8Array.from(binary, (char) => char.charCodeAt(0))], filename, { type: 'image/png' }));
    return transfer;
  }, name);
  await library.dispatchEvent('dragover', { dataTransfer: files });
  await expect(library.getByText('松开以导入素材')).toBeVisible();
  await library.dispatchEvent('drop', { dataTransfer: files });
  await files.dispose();
  const card = library.getByRole('button', { name: `查看 ${name}` });
  await expect(search).toHaveValue('');
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await expect(library.getByRole('button', { name: '新建 IO' })).toBeInViewport();
  await card.dblclick();
  await expect(page.getByRole('dialog', { name, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await library.getByRole('button', { name: `收藏 ${name}`, exact: true }).click();
  await expect(library.getByRole('button', { name: `取消收藏 ${name}` })).toBeVisible();
  await search.fill(name);
  await expect(library.getByLabel('资产名称', { exact: true })).toHaveCount(0);
  await library.getByRole('button', { name: '仅收藏' }).click();
  await card.click();
  await library.getByRole('button', { name: `取消收藏 ${name}` }).click();
  await expect(card).toHaveCount(0);
  await expect(library.getByRole('button', { name: '删除资产' })).toHaveCount(0);
  await library.getByRole('button', { name: '重置筛选' }).click();
  await expect(card).toHaveAttribute('aria-pressed', 'false');
  await card.click();
  const tags = library.getByLabel('资产标签', { exact: true });
  await tags.fill('未完成的标签');
  await search.fill(name);
  await card.click();
  await expect(tags).toHaveValue('未完成的标签');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '继续编辑' }).click();
  await expect(tags).toHaveValue('未完成的标签');
  await library.getByRole('button', { name: '撤销编辑' }).click();
  await expect(tags).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(library).toBeHidden();
});

test('资产库文件选择器支持 IO 按顺序添加和弧光附件限额', async ({ page }, testInfo) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-new').click();
  await addWorkflowNode(page, 'io');
  await page.locator('.react-flow__node').getByRole('button', { name: '添加文件' }).click();
  const source = page.getByRole('button', { name: '从资产库添加文件' });
  await source.click();
  const picker = page.getByRole('dialog', { name: '从资产库添加文件' });
  const prefix = `样例-${Date.now().toString(36)}`;
  const names = [1, 2, 3, 4, 5].map((i) => `${prefix}-${i}.png`);
  const icons = await Promise.all(['build/icon.png', 'build/icon-light.png'].map((file) => readFile(file)));
  await picker.getByTestId('asset-import').setInputFiles(names.map((name, index) => ({
    name, mimeType: 'image/png', buffer: icons[index % icons.length],
  })));
  await expect(picker.getByRole('status')).toHaveText('已导入 5 个素材');
  const search = picker.getByRole('searchbox');
  await search.fill(prefix);
  await expect(picker.locator('.asset-library__card')).toHaveCount(5);
  const card = (i: number) => picker.getByRole('button', { name: `选择 ${names[i]}` });
  await picker.getByRole('button', { name: `查看 ${names[0]}` }).click();
  await expect(picker.getByRole('button', { name: '查看大图' })).toBeVisible();
  await picker.getByRole('button', { name: '多选', exact: true }).click();
  await expect(card(0)).toHaveAttribute('aria-pressed', 'true');
  await card(2).click();
  await card(2).press('Space');
  await expect(page.getByRole('dialog', { name: '快速查看' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card(2)).toBeFocused();
  await card(2).press('Enter');
  await expect(picker).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('asset-picker.png') });
  await picker.getByRole('button', { name: '追加到当前 IO（2）' }).click();
  await expect(picker).toBeHidden();
  await expect.poll(() => page.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem('suelr-studio-local-draft') || '{}');
    return draft.nodes?.at(-1)?.data?._fileNames;
  })).toEqual([names[0], names[2]]);
  await page.getByTestId('workflow-toggle-agent').click();
  const arc = page.getByTestId('workflow-agent-panel');
  await arc.getByRole('button', { name: '添加附件' }).click();
  await source.click();
  await search.fill(prefix);
  await picker.getByLabel('资产排序').selectOption('name');
  await picker.getByRole('button', { name: '多选', exact: true }).click();
  await card(0).click();
  await card(3).click({ modifiers: ['Shift'] });
  await card(4).click();
  await expect(picker.getByRole('alert')).toContainText('最多可选择 4 个文件');
  await picker.getByRole('button', { name: '添加到弧光（4）' }).click();
  await expect(picker).toBeHidden();
  await expect(arc.getByLabel('待发送附件').getByRole('listitem')).toHaveCount(4);
  await expect(arc.getByRole('button', { name: '添加附件' })).toBeDisabled();
});

test('资产库跨页选材保留顺序，提交时可移除失效项并重试', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-new').click();
  await addWorkflowNode(page, 'io');
  const prefix = `跨页素材-${Date.now()}`;
  const names = Array.from({ length: 52 }, (_, index) => `${prefix}-${index}.png`);
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  for (const name of names) {
    const upload = await page.request.post('/api/files/upload', {
      multipart: { file: { name, mimeType: 'image/png', buffer: image } },
    });
    expect(upload.ok()).toBeTruthy();
  }
  await page.locator('.react-flow__node').getByRole('button', { name: '添加文件' }).click();
  await page.getByRole('button', { name: '从资产库添加文件' }).click();
  const picker = page.getByRole('dialog', { name: '从资产库添加文件' });
  const tray = picker.getByRole('list', { name: '已选素材' });
  const search = picker.getByRole('searchbox');
  await search.fill(prefix);
  await picker.getByLabel('资产排序').selectOption('name');
  await picker.getByRole('button', { name: `查看 ${names[0]}` }).click();
  await picker.getByRole('button', { name: '下一页' }).click();
  await picker.getByRole('button', { name: `选择 ${names[50]}` }).click();
  await picker.getByRole('button', { name: `选择 ${names[51]}` }).click();
  await picker.getByRole('button', { name: `上移 ${names[51]}` }).click();
  await expect(tray.getByRole('listitem')).toHaveText([
    new RegExp(names[0]), new RegExp(names[51]), new RegExp(names[50]),
  ]);
  await picker.getByRole('button', { name: '后退', exact: true }).click();
  const first = picker.getByRole('button', { name: `选择 ${names[0]}` });
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  const card = first.locator('..');
  const id = await card.getAttribute('data-library-asset');
  expect(id).toBeTruthy();
  expect((await page.request.delete(`/api/assets/${id}`)).ok()).toBeTruthy();
  await picker.getByRole('button', { name: '追加到当前 IO（3）' }).click();
  await expect(picker.getByRole('alert')).toContainText('1 个所选素材已不可用');
  await expect(tray.getByRole('listitem').first()).toContainText('不可用');
  await picker.getByRole('button', { name: `移除 ${names[0]}` }).click();
  await picker.getByRole('button', { name: '追加到当前 IO（2）' }).click();
  await expect(picker).toBeHidden();
  await expect.poll(() => page.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem('suelr-studio-local-draft') || '{}');
    return draft.nodes?.at(-1)?.data?._fileNames;
  })).toEqual([names[51], names[50]]);
});

test('资产库批量回填只新建一个 IO，替换已有内容需要确认', async ({ page }) => {
  await clearLocalState(page);
  const initialNodes = await readStableNodeCount(page);
  const prefix = `批量回填-${Date.now()}`;
  await page.getByTestId('workflow-open-assets').click();
  const library = page.getByRole('dialog', { name: '资产库', exact: true });
  const names = [1, 2].map((index) => `${prefix}-${index}.png`);
  await library.getByTestId('asset-import').setInputFiles(names.map((name) => ({
    name, mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  })));
  await expect(library.getByRole('status')).toHaveText('已导入 2 个素材');
  await library.getByRole('searchbox').fill(prefix);
  await library.getByRole('button', { name: '多选', exact: true }).click();
  for (const name of names) await library.getByRole('button', { name: `选择 ${name}` }).click();
  await library.getByRole('button', { name: '回填到同一个新 IO' }).click();
  await expect(library).toBeHidden();
  await expect(page.locator('.react-flow__node')).toHaveCount(initialNodes + 1);
  const readNames = () => page.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem('suelr-studio-local-draft') || '{}');
    return draft.nodes?.at(-1)?.data?._fileNames;
  });
  await expect.poll(readNames).toEqual(names);
  await page.getByTestId('workflow-open-assets').click();
  await library.getByRole('button', { name: `查看 ${names[1]}` }).click();
  const replace = library.getByRole('button', { name: '替换选中 IO 的内容' });
  await replace.click();
  await library.getByRole('button', { name: '取消', exact: true }).click();
  expect(await readNames()).toEqual(names);
  await replace.click();
  await library.getByRole('button', { name: '确认替换' }).click();
  await expect.poll(readNames).toEqual([names[1]]);
  await expect(page.locator('.react-flow__node')).toHaveCount(initialNodes + 1);
});

test('画板从资产库选择单张图片，退出选择后回到画板', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-new').click();
  await addWorkflowNode(page, 'io');
  await page.getByRole('button', { name: '绘制草图' }).click();
  const editor = page.locator('.node-canvas-editor-modal');
  const trigger = editor.getByRole('button', { name: '导入图片', exact: true });
  await trigger.click();
  await page.getByRole('button', { name: '从资产库添加文件' }).click();
  const picker = page.getByRole('dialog', { name: '从资产库添加文件' });
  await expect(picker.getByLabel('资产类型')).toBeDisabled();
  await expect(picker.getByLabel('资产类型')).toHaveValue('image');
  await expect(picker.getByRole('button', { name: '多选', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole('button', { name: '从资产库添加文件' }).click();
  const name = `画板-${Date.now()}.png`;
  await picker.getByTestId('asset-import').setInputFiles({
    name, mimeType: 'image/png', buffer: await readFile('build/icon.png'),
  });
  await picker.getByRole('button', { name: `查看 ${name}` }).dblclick();
  await expect(picker).toBeHidden();
  await expect(editor.getByRole('button', { name: `选择图层：${name}` })).toHaveAttribute('aria-pressed', 'true');
});

test('资产库支持导入、整理、收藏、搜索和持久化回填', async ({ page }, testInfo) => {
  await clearLocalState(page);
  const initialNodes = await readStableNodeCount(page);
  const filename = `资产测试-${Date.now()}.png`;
  await page.getByTestId('workflow-open-assets').click();
  const dialog = page.getByRole('dialog', { name: '资产库', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.modal-inset-panel')).toHaveCount(4);
  await dialog.getByTestId('asset-import').setInputFiles({ name: filename, mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
  await expect(dialog.getByRole('status')).toContainText('已导入 1 个素材');
  await dialog.getByLabel('搜索资产', { exact: true }).fill(filename);
  await dialog.getByRole('button', { name: `查看 ${filename}`, exact: true }).click();
  await dialog.getByLabel('资产名称', { exact: true }).fill(`已整理-${filename}`);
  await dialog.getByLabel('编辑分类', { exact: true }).fill('测试参考');
  await dialog.getByLabel('资产标签', { exact: true }).fill('分镜，参考');
  await dialog.getByRole('button', { name: '保存整理信息' }).click();
  await expect(dialog.getByRole('status')).toHaveText('整理信息已保存');
  await dialog.getByRole('button', { name: `收藏 已整理-${filename}`, exact: true }).click();
  await expect(dialog.getByRole('button', { name: `取消收藏 已整理-${filename}`, exact: true })).toBeVisible();
  await page.reload();
  await page.getByTestId('workflow-open-assets').click();
  await dialog.getByLabel('搜索资产', { exact: true }).fill(`已整理-${filename}`);
  await dialog.getByRole('button', { name: '仅收藏', exact: true }).click();
  await dialog.getByRole('navigation', { name: '资产位置' }).getByRole('button', { name: '测试参考', exact: true }).click();
  await dialog.getByRole('button', { name: `查看 已整理-${filename}`, exact: true }).click();
  await expect(dialog.getByLabel('资产标签', { exact: true })).toHaveValue('分镜，参考');
  await expect.poll(() => dialog.locator('.asset-library__thumbnail img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect.poll(() => dialog.locator('.asset-library__preview img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const previewButton = dialog.getByRole('button', { name: '查看大图' });
  const largePreview = page.getByRole('dialog', { name: `已整理-${filename}`, exact: true });
  await previewButton.click();
  await expect(largePreview).toBeFocused();
  const largeImage = largePreview.getByRole('img', { name: `已整理-${filename}` });
  await expect(largeImage).toBeVisible();
  await expect.poll(() => largeImage.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await largePreview.getByRole('button', { name: '关闭大图' }).click();
  await expect(previewButton).toBeFocused();
  await previewButton.press('Enter');
  await expect(largePreview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(largePreview).not.toBeVisible();
  await expect(previewButton).toBeFocused();
  await expect(dialog.getByLabel('资产标签', { exact: true })).toHaveValue('分镜，参考');
  await page.screenshot({ path: testInfo.outputPath('asset-library.png') });
  await dialog.getByRole('button', { name: '新建 IO', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(initialNodes + 1);
  await expect.poll(() => page.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem('suelr-studio-local-draft') || '{}');
    return draft.nodes?.at(-1)?.data;
  })).toMatchObject({ content: [expect.stringMatching(/^\/api\/files\//)], _fileKinds: ['image'], _fileNames: [`已整理-${filename}`] });
  await page.reload();
  await expect(page.locator('.react-flow__node')).toHaveCount(initialNodes + 1);
  // Reopening the library should not create a duplicate upload during backfill.
  await page.getByTestId('workflow-open-assets').click();
  await dialog.getByLabel('搜索资产', { exact: true }).fill(filename);
  await expect(dialog.locator('.asset-library__card')).toHaveCount(1);
  await dialog.getByRole('button', { name: `查看 已整理-${filename}`, exact: true }).focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('.react-flow__node')).toHaveCount(initialNodes + 1);
  await dialog.getByRole('button', { name: `查看 已整理-${filename}`, exact: true }).click();
  await dialog.getByRole('button', { name: '删除资产', exact: true }).click();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog.locator('.asset-library__card')).toHaveCount(1);
  await dialog.getByRole('button', { name: '删除资产', exact: true }).click();
  await dialog.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('已从资产库删除');
  await expect(dialog.getByText('选择一个资产')).toBeVisible();
  await expect(dialog.locator('.asset-library__card')).toHaveCount(0);
  await dialog.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(dialog.locator('.asset-library__results')).toHaveAttribute('aria-busy', 'false');
  await expect(dialog.locator('.asset-library__card')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
});

test('资产库支持多选、批量编辑和批量删除', async ({ page }) => {
  await clearLocalState(page);
  const prefix = `批量资产-${Date.now()}`;
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await page.getByTestId('workflow-open-assets').click();
  const dialog = page.getByRole('dialog', { name: '资产库', exact: true });
  const cards = dialog.locator('.asset-library__card');
  await dialog.getByTestId('asset-import').setInputFiles([1, 2, 3].map((index) => ({
    name: `${prefix}-${index}.png`, mimeType: 'image/png', buffer: image,
  })));
  await expect(dialog.getByRole('status')).toHaveText('已导入 3 个素材');
  await dialog.getByRole('searchbox', { name: '搜索资产' }).fill(prefix);
  await expect(cards).toHaveCount(3);
  await dialog.getByRole('button', { name: '多选', exact: true }).click();
  await dialog.getByRole('button', { name: '全选本页' }).click();
  await expect(dialog.getByText('本页已选 3 项')).toBeVisible();
  await dialog.getByRole('button', { name: `选择 ${prefix}-3.png` }).click();
  const archiveDownload = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '下载所选资产' }).click();
  const downloaded = await archiveDownload;
  const archive = unzipSync(await readFile((await downloaded.path())!));
  expect(Object.keys(archive)).toHaveLength(2);
  expect(Object.keys(archive).some((name) => name.endsWith(`${prefix}-3.png`))).toBe(false);
  for (const bytes of Object.values(archive)) expect(Buffer.from(bytes)).toEqual(image);
  await dialog.getByRole('checkbox', { name: '修改分类' }).check();
  await dialog.getByRole('textbox', { name: '批量分类' }).fill(prefix);
  await dialog.getByRole('checkbox', { name: '修改标签' }).check();
  await dialog.getByRole('textbox', { name: '批量标签' }).fill('分镜，参考');
  await dialog.getByRole('button', { name: '保存批量编辑' }).click();
  await expect(dialog.getByRole('status')).toHaveText('已更新 2 个资产');
  await dialog.getByRole('navigation', { name: '资产位置' }).getByRole('button', { name: prefix, exact: true }).click();
  await expect(cards).toHaveCount(2);
  await dialog.getByRole('button', { name: '全选本页' }).click();
  await dialog.getByRole('checkbox', { name: '修改分类' }).uncheck();
  await dialog.getByRole('checkbox', { name: '修改标签' }).check();
  await dialog.getByLabel('标签批量操作').selectOption('append');
  await dialog.getByRole('textbox', { name: '批量标签' }).fill('参考，新增');
  await dialog.getByRole('button', { name: '保存批量编辑' }).click();
  await expect(dialog.getByRole('status')).toHaveText('已更新 2 个资产');
  await expect.poll(async () => {
    const response = await page.request.get(`/api/assets?category=${encodeURIComponent(prefix)}`);
    return (await response.json()).data.items.map((asset: { tags: string[] }) => asset.tags);
  }).toEqual([['分镜', '参考', '新增'], ['分镜', '参考', '新增']]);
  await dialog.getByRole('button', { name: '全选本页' }).click();
  await dialog.getByRole('button', { name: '批量删除', exact: true }).click();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(cards).toHaveCount(2);
  await dialog.getByRole('button', { name: '批量删除', exact: true }).click();
  await dialog.getByRole('button', { name: '确认批量删除' }).click();
  await expect(dialog.getByRole('status')).toHaveText('已从资产库删除 2 个资产');
  await dialog.getByRole('navigation', { name: '资产位置' }).getByRole('button', { name: '全部分类', exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: `选择 ${prefix}-3.png` })).toBeVisible();
});

test('资产库从结果区边缘或未选中行框选，拖到分类后保留名称和标签', async ({ page }) => {
  await page.goto('/?view=canvas-components');
  await page.getByRole('button', { name: '打开资产库' }).click();
  const assets = page.getByRole('dialog', { name: '资产库', exact: true });
  const grid = assets.locator('.asset-library__grid');
  const cards = grid.locator('[data-library-asset]');
  await expect(cards).toHaveCount(2);
  const first = (await cards.first().boundingBox())!;
  const last = (await cards.last().boundingBox())!;
  const results = (await assets.getByRole('main').boundingBox())!;
  await page.mouse.move(results.x + 6, first.y + first.height / 4);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width - 5, first.y + first.height / 2, { steps: 8 });
  await expect(grid.locator('.asset-library__marquee')).toBeVisible();
  await page.mouse.up();
  await expect(grid.locator('[aria-pressed="true"].asset-library__select')).toHaveCount(2);
  const category = assets.getByRole('button', { name: '参考素材', exact: true });
  await assets.getByRole('button', { name: '选择 示例提示词' }).dragTo(category);
  await expect(assets.getByRole('status')).toHaveText('已将 2 个资产归入「参考素材」');
  await category.click();
  await expect(cards).toHaveCount(2);
  await assets.getByRole('button', { name: '查看 示例提示词' }).click();
  await expect(assets.getByRole('textbox', { name: '资产标签' })).toHaveValue('提示词');
  await assets.getByRole('button', { name: '列表', exact: true }).click();
  const start = (await grid.locator('[data-library-asset]:has(.asset-library__select[aria-pressed="false"])').boundingBox())!;
  const end = (await grid.locator('[data-library-asset]:has(.asset-library__select[aria-pressed="true"])').boundingBox())!;
  await page.mouse.move(start.x + 76, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + 150, end.y + end.height / 2, { steps: 8 });
  await expect(grid.locator('.asset-library__marquee')).toBeVisible();
  await page.mouse.up();
  await expect(grid.locator('[aria-pressed="true"].asset-library__select')).toHaveCount(2);
});

test('资产库就地重命名并保存可重复使用的搜索', async ({ page }) => {
  await page.goto('/?view=canvas-components');
  const open = page.getByRole('button', { name: '打开资产库' });
  await open.click();
  const assets = page.getByRole('dialog', { name: '资产库', exact: true });
  const original = assets.getByRole('button', { name: '查看 示例提示词', exact: true });
  await original.click();
  await page.keyboard.press('Enter');
  const rename = assets.getByRole('textbox', { name: '重命名资产' });
  await expect(rename).toBeFocused();
  await rename.fill('项目分镜.txt');
  await rename.press('Enter');
  const renamed = assets.getByRole('button', { name: '查看 项目分镜.txt', exact: true });
  await expect(renamed).toBeFocused();
  await expect(assets.getByText('原始名称：示例提示词.txt')).toBeVisible();
  await assets.getByRole('button', { name: '列表', exact: true }).click();
  await renamed.click({ button: 'right' });
  await assets.getByRole('button', { name: '重命名', exact: true }).click();
  await rename.fill('取消编辑');
  await rename.press('Escape');
  await expect(renamed).toBeFocused();
  await renamed.press('F2');
  await expect(rename).toBeFocused();
  await rename.press('Escape');

  const upload = assets.getByRole('button', { name: '上传素材', exact: true });
  await upload.click();
  const search = assets.getByRole('searchbox');
  await search.fill('项目分镜');
  await assets.getByLabel('资产排序').selectOption('name');
  await assets.getByRole('button', { name: '保存当前搜索', exact: true }).click();
  const name = assets.getByRole('textbox', { name: '常用搜索名称' });
  await expect(name).toBeFocused();
  await name.fill('分镜文案');
  await name.press('Enter');
  await expect(assets.getByRole('button', { name: '分镜文案', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await open.click();
  const saved = assets.getByRole('button', { name: '分镜文案', exact: true });
  await saved.click();
  await expect(search).toHaveValue('项目分镜');
  await expect(upload).toHaveAttribute('aria-pressed', 'true');
  await expect(assets.getByLabel('资产排序')).toHaveValue('name');
  await assets.getByRole('button', { name: '移除常用搜索 分镜文案', exact: true }).click();
  await expect(saved).toHaveCount(0);
});

test('资产库网格在卡片上滚轮仍可滚动', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-open-assets').click();
  const dialog = page.getByRole('dialog', { name: '资产库', exact: true });
  await expect(dialog).toBeVisible();

  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  await dialog.getByTestId('asset-import').setInputFiles(
    Array.from({ length: 30 }, (_, index) => ({
      name: `滚动测试-${index}.png`,
      mimeType: 'image/png',
      buffer: image,
    })),
  );
  await expect(dialog.getByRole('status')).toContainText('已导入 30 个素材', { timeout: 15_000 });
  await expect.poll(() => dialog.locator('.asset-library__card').count()).toBeGreaterThanOrEqual(30);
  const grid = dialog.locator('.asset-library__grid');
  await expect.poll(() => grid.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);

  const card = dialog.locator('.asset-library__card').first();
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => grid.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  const position = await grid.evaluate((element) => element.scrollTop);
  await dialog.getByRole('button', { name: '上传素材', exact: true }).click();
  await expect.poll(() => grid.evaluate((element) => element.scrollTop)).toBe(0);
  await dialog.getByRole('button', { name: '后退', exact: true }).click();
  await expect.poll(() => grid.evaluate((element) => element.scrollTop)).toBe(position);
  await dialog.getByRole('button', { name: '前进', exact: true }).click();
  await expect(dialog.getByRole('button', { name: '上传素材', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const search = dialog.getByRole('searchbox');
  await expect(search).toHaveAttribute('placeholder', '搜索当前位置…');
  await search.fill('滚动测试');
  await expect(dialog.getByRole('button', { name: '搜索全部资产' })).toBeVisible();
  await search.clear();
  await expect(dialog.getByRole('button', { name: '上传素材', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
