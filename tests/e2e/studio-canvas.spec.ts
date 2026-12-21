import { expect, test } from '@playwright/test';
import { addWorkflowNode, clearLocalState, openAssetLibrary, openSettings } from './helpers/studio-helpers';

test('result image size labels stay readable and use the original image dimensions', async ({ page }) => {
  const source = '/api/outputs/images/layout-source.png';
  const thumbnail = '/api/outputs/images/layout-thumbnail.png';
  await page.route('**/api/files/generated', (route) =>
    route.fulfill({
      json: {
        success: true,
        data: [{
          id: 'layout-source', name: 'layout-source.png', relativePath: 'images/layout-source.png',
          url: source, thumbnailUrl: thumbnail, type: 'image', mimeType: 'image/png', size: 100, modifiedAt: Date.now(),
        }],
      },
    }),
  );
  for (const [url, width, height] of [[source, 1600, 900], [thumbnail, 160, 90]] as const) {
    await page.route(`**${url}`, (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="orange"/></svg>`,
      }),
    );
  }
  await page.addInitScript(() => localStorage.setItem('suelr_onboarding_dismissed', 'true'));
  await page.goto('/');
  await page.getByTestId('workflow-toggle-right-panel').click();
  const image = page.getByRole('button', { name: '预览结果图片' });
  await expect(image.locator('img')).toHaveAttribute('src', thumbnail);
  const badge = image.locator('.workflow-results__media-size');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await expect(badge).toHaveText('1600 × 900');
    await expect(badge).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(badge).toHaveCSS('background-color', 'rgb(37, 37, 43)');
  }
});

test('image parameter menus stay anchored without moving the toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.addInitScript(() => localStorage.setItem('suelr_onboarding_dismissed', 'true'));
  await page.goto('/');
  await page.getByTestId('workflow-import-file').setInputFiles({
    name: 'layout-menu.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      id: 'layout-menu', name: 'layout-menu', version: 1, edges: [], settings: {},
      nodes: [{ id: 'layout-ai', type: 'ai', position: { x: 180, y: 50 }, data: { mode: 'image', model: 'nano-banana-2.1', ratio: '3:2' } }],
    })),
  });
  await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: 'layout-menu，未保存', exact: true }).click();
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await page.locator('.react-flow__node-ai').click();
  const toolbar = page.getByRole('group', { name: '图像生成参数' });
  const controls = toolbar.locator('.workflow-panel-popover-root > .ui-menu-trigger');
  const ratio = toolbar.getByRole('button', { name: /比例/ });
  const popover = toolbar.locator('.workflow-panel-popover');
  const readPositions = () =>
    controls.evaluateAll((buttons) => buttons.map((button) => {
      const { x, y } = button.getBoundingClientRect();
      return [x, y];
    }));
  const closed = await readPositions();
  await ratio.click();
  await expect(popover).toHaveCSS('position', 'absolute');
  await expect(popover).toHaveAttribute('data-direction', 'up');
  expect(await readPositions()).toEqual(closed);
  const triggerBox = (await ratio.boundingBox())!;
  const menuBox = (await popover.boundingBox())!;
  expect(Math.abs(menuBox.x - triggerBox.x)).toBeLessThan(1);
  expect(triggerBox.y - menuBox.y - menuBox.height).toBeCloseTo(8, 0);
  await popover.getByRole('button', { name: '16:9', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(ratio).toBeFocused();

  await page.setViewportSize({ width: 520, height: 720 });
  const format = toolbar.getByRole('button', { name: /格式/ });
  await format.click();
  await expect(popover).toBeVisible();
  const narrowMenu = (await popover.boundingBox())!;
  expect(narrowMenu.x).toBeGreaterThanOrEqual(8);
  expect(narrowMenu.x + narrowMenu.width).toBeLessThanOrEqual(512);
  await format.press('Escape');

  await page.locator('.workflow-style-panel-shell').evaluate((element: HTMLElement) => { element.style.bottom = '400px'; });
  await ratio.click();
  await expect(popover).toHaveAttribute('data-direction', 'down');
  const topButton = (await ratio.boundingBox())!;
  const lowerMenu = (await popover.boundingBox())!;
  expect(lowerMenu.y - topButton.y - topButton.height).toBeCloseTo(8, 0);
});

test('settings, asset library and menus use solid surfaces in both themes', async ({ page }) => {
  await clearLocalState(page);
  const themes = [
    { name: 'dark', frame: 'rgb(40, 40, 40)', inset: 'rgb(48, 48, 52)' },
    { name: 'light', frame: 'rgb(255, 255, 255)', inset: 'rgb(245, 245, 247)' },
  ];
  for (const theme of themes) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme.name);
    await openSettings(page);
    const settings = page.locator('.ui-workspace-dialog__panel');
    await expect(settings.locator(':scope > .ui-glass-backdrop')).toHaveCSS('background-color', theme.frame);
    await expect(settings.locator(':scope > .ui-glass-backdrop')).toHaveCSS('backdrop-filter', 'none');
    const settingsMain = settings.locator('main.modal-inset-panel');
    const settingsBackdrop = settingsMain.locator(':scope > .ui-glass-backdrop');
    await expect(settingsBackdrop).toHaveCSS('background-color', theme.inset);
    await expect(settingsBackdrop).toHaveCSS('backdrop-filter', 'none');
    await settings.getByTestId('settings-module-connection').click();
    await settings.locator('.settings-panel__main-inner').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const [mainBox, backdropBox] = await Promise.all([settingsMain.boundingBox(), settingsBackdrop.boundingBox()]);
    expect(mainBox).toBeTruthy();
    expect(backdropBox).toBeTruthy();
    expect(Math.abs(backdropBox!.y + backdropBox!.height - (mainBox!.y + mainBox!.height))).toBeLessThanOrEqual(2);
    await expect(page.locator('.react-flow')).toHaveCSS('filter', 'none');
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();

    await openAssetLibrary(page);
    const assets = page.locator('.ui-workspace-dialog__panel.asset-library');
    await expect(assets.locator(':scope > .ui-glass-backdrop')).toHaveCSS('background-color', theme.frame);
    const assetsInset = assets.locator('main.modal-inset-panel > .ui-glass-backdrop');
    await expect(assetsInset).toHaveCSS('background-color', theme.inset);
    await expect(assetsInset).toHaveCSS('backdrop-filter', 'none');
    const typeFilter = assets.getByRole('combobox', { name: '素材类型' });
    const filtered = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/assets' && url.searchParams.get('type') === 'audio';
    });
    await typeFilter.selectOption('audio');
    expect((await filtered).ok()).toBe(true);
    await assets.getByRole('button', { name: '关闭资产库' }).click();

    await page.getByTestId('workflow-add-node').click();
    const menu = page.locator('.workflow-context-menu--panel');
    await expect(menu).toHaveCSS('background-color', theme.frame);
    await expect(menu).toHaveCSS('backdrop-filter', 'none');
    await expect(page.locator('.react-flow')).toHaveCSS('filter', 'none');
    await expect(menu.locator('.menu-group')).toHaveCSS('backdrop-filter', 'none');
    await page.getByTestId('workflow-node-catalog-item-io').click();
    await expect(menu).toBeHidden();
  }
});

test('canvas menus support keyboard selection and creating a connected node', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => localStorage.setItem('suelr_onboarding_dismissed', 'true'));
  await page.goto('/');
  await page.getByTestId('workflow-new').click();
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
  const add = page.getByTestId('workflow-add-node');
  const catalog = page.getByRole('dialog', { name: '新建节点' });
  await add.click();
  await expect(catalog.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(catalog).toBeHidden();
  await expect(add).toBeFocused();

  await page.mouse.dblclick(1100, 230);
  await catalog.getByTestId('workflow-node-catalog-item-io').focus();
  await page.keyboard.press('Space');
  await expect(catalog).toBeHidden();
  const node = page.locator('.react-flow__node').last();
  await expect(node).toBeVisible();

  await node.click({ button: 'right' });
  const nodeMenu = page.getByRole('group', { name: '节点右键菜单' });
  const copy = nodeMenu.getByRole('button', { name: '复制节点', exact: true });
  await expect(copy).toBeFocused();
  await expect(nodeMenu.getByRole('button', { name: '删除节点' })).toHaveAttribute('data-tone', 'danger');
  await copy.click();
  await page.mouse.click(980, 560);
  await page.mouse.click(980, 560, { button: 'right' });
  const paneMenu = page.getByRole('group', { name: '画布右键菜单' });
  await expect(paneMenu.getByRole('button', { name: '粘贴节点' })).toBeEnabled();
  await page.keyboard.press('Escape');

  const output = await node.locator('.react-flow__handle.source').first().boundingBox();
  if (!output) throw new Error('Missing IO output handle');
  await page.mouse.move(output.x + output.width / 2, output.y + output.height / 2);
  await page.mouse.down();
  await page.mouse.move(980, 560, { steps: 14 });
  await page.mouse.up();
  const connect = page.getByRole('dialog', { name: '连接到新节点' });
  await connect.getByTestId('workflow-node-catalog-item-ai').click();
  await expect(connect).toBeHidden();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);

  await page.mouse.click(1220, 650);
  await page.mouse.click(1220, 650, { button: 'right' });
  await paneMenu.getByRole('button', { name: '粘贴节点' }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(3);
});

test('节点操作面板可脱离为可拖动缩放的浮窗并停靠回画布底部', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-new').click();
  await addWorkflowNode(page, 'io');
  await page.locator('.react-flow__node-io').last().click();

  const panel = page.locator('.workflow-style-panel-shell');
  const canvas = page.locator('.workflow-flow-area');
  await expect(panel).toBeVisible();
  const docked = (await panel.boundingBox())!;
  const canvasBounds = (await canvas.boundingBox())!;

  await panel.getByRole('button', { name: '脱离为浮动窗口' }).click();
  await expect(panel).toHaveClass(/workflow-style-panel-shell--floating/);
  await expect(panel).toHaveCSS('position', 'fixed');
  await expect(panel.locator('[data-resize-edge]')).toHaveCount(8);
  const floating = (await panel.boundingBox())!;
  expect(floating.x + floating.width / 2).toBeCloseTo(canvasBounds.x + canvasBounds.width / 2, 0);
  expect(floating.y + floating.height / 2).toBeCloseTo(canvasBounds.y + canvasBounds.height / 2, 0);
  expect(floating.width).toBeGreaterThan(docked.width);
  expect(floating.height).toBeGreaterThan(docked.height);

  // 顶部拖动条移动窗口，尺寸不变。
  const handle = panel.locator('[data-style-panel-resize-handle]');
  const handleBox = (await handle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 - 40, handleBox.y + handleBox.height / 2 - 24, { steps: 3 });
  await page.mouse.up();
  const moved = (await panel.boundingBox())!;
  expect(moved.x).toBeCloseTo(floating.x - 40, 0);
  expect(moved.y).toBeCloseTo(floating.y - 24, 0);
  expect(moved.width).toBeCloseTo(floating.width, 0);
  expect(moved.height).toBeCloseTo(floating.height, 0);

  // 先向下拉高，保证从最小高度也能覆盖上边/下边的收缩方向。
  const southHandle = (await panel.locator('[data-resize-edge="s"]').boundingBox())!;
  await page.mouse.move(southHandle.x + southHandle.width / 2, southHandle.y + southHandle.height / 2);
  await page.mouse.down();
  await page.mouse.move(southHandle.x + southHandle.width / 2, southHandle.y + southHandle.height / 2 + 100, { steps: 3 });
  await page.mouse.up();

  for (const edge of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
    const before = (await panel.boundingBox())!;
    const resizeHandle = (await panel.locator(`[data-resize-edge="${edge}"]`).boundingBox())!;
    const dx = edge.includes('w') ? 8 : edge.includes('e') ? -8 : 0;
    const dy = edge.includes('n') ? 8 : edge.includes('s') ? -8 : 0;
    const x = resizeHandle.x + resizeHandle.width / 2;
    const y = resizeHandle.y + resizeHandle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 3 });
    await page.mouse.up();
    const after = (await panel.boundingBox())!;
    expect(after.x).toBeCloseTo(before.x + (edge.includes('w') ? dx : 0), 0);
    expect(after.y).toBeCloseTo(before.y + (edge.includes('n') ? dy : 0), 0);
    expect(after.width).toBeCloseTo(before.width + (edge.includes('w') ? -dx : dx), 0);
    expect(after.height).toBeCloseTo(before.height + (edge.includes('n') ? -dy : dy), 0);
  }

  // 取消选中会隐藏面板，但再次选中后仍保持浮动模式和位置。
  const customized = await panel.boundingBox();
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 110 } });
  await expect(page.locator('.workflow-style-panel-shell')).toHaveCount(0);
  await page.locator('.react-flow__node-io').last().click();
  await expect(page.locator('.workflow-style-panel-shell')).toHaveClass(/workflow-style-panel-shell--floating/);
  expect(await panel.boundingBox()).toEqual(customized);

  await page.locator('.workflow-style-panel-shell').getByRole('button', { name: '停靠到画布底部' }).click();
  await expect(page.locator('.workflow-style-panel-shell')).not.toHaveClass(/workflow-style-panel-shell--floating/);
  await expect(page.locator('.workflow-style-panel-shell')).toHaveCSS('position', 'absolute');

  // 停靠后调整高度并展开结果栏，再次浮出时以新的可见画布为中心。
  const dockedHandle = (await handle.boundingBox())!;
  const dragX = dockedHandle.x + dockedHandle.width / 2;
  const dragY = dockedHandle.y + dockedHandle.height / 2;
  await page.mouse.move(dragX, dragY);
  await page.mouse.down();
  await page.mouse.move(dragX, dragY - 40, { steps: 3 });
  await page.mouse.up();
  const resizedDock = (await panel.boundingBox())!;
  expect(resizedDock.height).toBeCloseTo(docked.height + 40, 0);

  await page.getByTestId('workflow-toggle-right-panel').click();
  await expect(canvas).toHaveClass(/workflow-flow-area--with-results/);
  const visibleCanvas = (await canvas.boundingBox())!;
  await panel.getByRole('button', { name: '脱离为浮动窗口' }).click();
  await expect(panel).toHaveCSS('position', 'fixed');
  const floatedAgain = (await panel.boundingBox())!;
  expect(floatedAgain.x + floatedAgain.width / 2).toBeCloseTo(visibleCanvas.x + visibleCanvas.width / 2, 0);
  expect(floatedAgain.y + floatedAgain.height / 2).toBeCloseTo(visibleCanvas.y + visibleCanvas.height / 2, 0);
  expect(floatedAgain.width).toBeGreaterThan(resizedDock.width);
  expect(floatedAgain.height).toBeGreaterThan(resizedDock.height);
  expect(floatedAgain.x + floatedAgain.width).toBeLessThan(visibleCanvas.x + visibleCanvas.width);
});

test('IO 和 AI 节点按原比例完整预览横图和竖图', async ({ page }) => {
  const image = (width: number, height: number) =>
    `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="orange"/></svg>`,
    )}`;
  const wide = image(480, 120);
  const tall = image(120, 480);

  await page.addInitScript(() => localStorage.setItem('suelr_onboarding_dismissed', 'true'));
  await page.goto('/');
  await page.getByTestId('workflow-import-file').setInputFiles({
    name: 'image-fit.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      id: 'image-fit', name: '图片适配测试', version: 1, settings: {}, edges: [],
      nodes: [
        { id: 'wide-io', type: 'io', position: { x: 0, y: 0 }, data: { content: [wide] } },
        { id: 'tall-io', type: 'io', position: { x: 0, y: 320 }, data: { content: [tall] } },
        { id: 'grid-io', type: 'io', position: { x: 320, y: 0 }, data: { content: [wide, tall] } },
        { id: 'output-ai', type: 'ai', position: { x: 320, y: 320 }, data: { mode: 'image' } },
      ],
    })),
  });
  await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: 'image-fit，未保存', exact: true }).click();
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();

  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  for (const [id, expectedSize] of [['wide-io', [480, 120]], ['tall-io', [120, 480]]] as const) {
    const preview = node(id).locator('.workflow-io-single-image img');
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((element: HTMLImageElement) =>
      [element.naturalWidth, element.naturalHeight],
    )).toEqual(expectedSize);
    await expect(preview).toHaveCSS('object-fit', 'contain');
    await expect(preview).toHaveCSS('object-position', '50% 50%');
  }

  const ioTiles = node('grid-io').locator('.workflow-io-thumbnail img');
  await expect(ioTiles).toHaveCount(2);
  for (const tile of await ioTiles.all()) await expect(tile).toHaveCSS('object-fit', 'contain');

  // Supply completed outputs directly, without calling a model.
  await page.evaluate(async ({ moduleUrl, images }) => {
    const { useWorkflowStore } = await import(moduleUrl);
    useWorkflowStore.getState().patchNodeOutput('output-ai', { result: images });
  }, { moduleUrl: '/src/domains/workflow/lib/store.ts', images: [wide, tall] });
  const ai = node('output-ai');
  const output = ai.locator('.workflow-image-preview img');
  await expect(output).toHaveAttribute('src', wide);
  await expect(output).toHaveCSS('object-fit', 'contain');
  await ai.getByRole('button', { name: '下一张图片' }).click();
  await expect(output).toHaveAttribute('src', tall);
  await expect(output).toHaveCSS('object-fit', 'contain');
  await ai.getByRole('button', { name: '切换为网格视图' }).click();
  const aiTiles = ai.locator('.ai-image-grid__item img');
  await expect(aiTiles).toHaveCount(2);
  for (const tile of await aiTiles.all()) await expect(tile).toHaveCSS('object-fit', 'contain');
});

test('窄节点显示实时计时并保留真实进度，结果栏显示部分失败', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 720 });
  await page.addInitScript(() => {
    localStorage.setItem('suelr_onboarding_dismissed', 'true');
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (typeof input !== 'string' || init?.method !== 'POST' || !/\/api\/execute\/[^/]+$/.test(input)) {
        return originalFetch(input, init);
      }
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          const send = ({ detail }: CustomEvent<{ event: string; data: object; done: boolean }>) => {
            controller.enqueue(encoder.encode(`event: ${detail.event}\ndata: ${JSON.stringify(detail.data)}\n\n`));
            if (detail.done) controller.close();
          };
          window.addEventListener('test-workflow-event', send as EventListener);
          document.documentElement.dataset.testExecutionStream = 'open';
        },
      });
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  await page.route('**/api/execute/runs/run-progress/status', (route) =>
    route.fulfill({ json: { success: true, data: { runId: 'run-progress', status: 'running' } } }),
  );
  await page.goto('/');
  await page.getByTestId('workflow-import-file').setInputFiles({
    name: 'run-progress.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      id: 'run-progress', name: '运行进度测试', version: 1, settings: {},
      nodes: ['source', 'render', 'output'].map((id, index) => ({
        id, type: 'io', width: 280, height: 280, position: { x: index * 340, y: 20 },
        data: { text: '示例输入', ...(id === 'render' ? { label: '处理素材' } : {}) },
      })),
      edges: [['source', 'render'], ['render', 'output']].map(([source, target]) => ({
        id: `${source}-${target}`, source, target, sourceHandle: 'result', targetHandle: 'input',
      })),
    })),
  });
  await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: 'run-progress，未保存', exact: true }).click();
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await page.getByTestId('workflow-toggle-right-panel').click();
  await page.getByTestId('workflow-execute').click();
  await expect(page.locator('html')).toHaveAttribute('data-test-execution-stream', 'open');

  const emit = (event: string, data: object, done = false) => page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('test-workflow-event', { detail }));
  }, { event, data, done });
  await emit('workflow_run_started', { runId: 'run-progress', source: 'draft', snapshotVersion: 1 });
  await emit('workflow_node_completed', { nodeId: 'source', duration: 10, outputs: { result: '示例输入' } });
  await emit('workflow_node_started', {
    nodeId: 'render', nodeType: 'io', index: 1, total: 3, startedAt: Date.now() - 15_000,
  });

  const node = page.locator('.react-flow__node[data-id="render"]');
  const panel = page.locator('.workflow-results__summary');
  await expect(panel).toContainText('正在运行 · 处理素材');
  await expect(panel).toContainText('1/3 步');
  await emit('workflow_node_progress', { nodeId: 'render', message: '比例偏差超过 1%' });
  const meter = node.getByRole('progressbar');
  const phase = node.locator('.node-run-progress__phase');
  const elapsed = node.locator('time');
  const value = node.locator('.node-run-progress__value');
  await expect(node).toHaveCSS('width', '280px');
  await expect(phase).toHaveText('准备中');
  await expect(elapsed).toHaveText(/^已用 \d+ 秒$/);
  const elapsedSeconds = async () => Number((await elapsed.getAttribute('datetime'))?.match(/^PT(\d+)S$/)?.[1]);
  const startSeconds = await elapsedSeconds();
  expect(startSeconds).toBeGreaterThanOrEqual(15);
  await expect.poll(elapsedSeconds).toBeGreaterThan(startSeconds);
  await expect(value).toBeEmpty();
  await expect(meter).not.toHaveAttribute('aria-valuenow', /./);
  const emptyBar = (await meter.boundingBox())!;

  const phaseBox = (await phase.boundingBox())!;
  const timeBox = (await elapsed.boundingBox())!;
  expect(phaseBox.y).toBeCloseTo(timeBox.y, 1);
  expect(phaseBox.x + phaseBox.width).toBeLessThan(timeBox.x);
  expect(await phase.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(timeBox.x + timeBox.width).toBeCloseTo(emptyBar.x + emptyBar.width, 1);

  await emit('workflow_node_progress', { nodeId: 'render', nodeProgress: { phase: 'generating', percent: 25 } });
  await expect(meter).toHaveAttribute('aria-valuenow', '25');
  await expect(value).toHaveText('25%');
  const valueBox = (await value.boundingBox())!;
  expect(valueBox.y).toBeGreaterThan(emptyBar.y + emptyBar.height);
  await expect(value).toHaveCSS('text-align', 'center');

  await emit('workflow_node_progress', { nodeId: 'render', nodeProgress: { phase: 'waiting' } });
  const waitSeconds = await elapsedSeconds();
  await expect.poll(elapsedSeconds).toBeGreaterThan(waitSeconds);
  await expect(value).toHaveText('25%');
  expect((await meter.boundingBox())?.y).toBeCloseTo(emptyBar.y, 1);

  await emit('workflow_node_progress', { nodeId: 'render', nodeProgress: { phase: 'batch', completed: 2, total: 5 } });
  await expect(value).toHaveText('2/5 项');
  await emit('workflow_node_progress', { nodeId: 'render', nodeProgress: { phase: 'waiting' } });
  await expect(value).toHaveText('2/5 项');
  await expect(meter).toHaveAttribute('aria-valuenow', '40');
  expect((await meter.boundingBox())?.y).toBeCloseTo(emptyBar.y, 1);

  await emit('workflow_node_progress', { nodeId: 'render', nodeProgress: { phase: 'saving' } });
  await expect(phase).toHaveText('保存结果');
  await expect(value).toBeEmpty();
  expect((await meter.boundingBox())?.y).toBeCloseTo(emptyBar.y, 1);

  await emit('workflow_node_failed', { nodeId: 'render', error: '测试节点失败' });
  await emit('workflow_run_failed', {
    error: '测试节点失败', successCount: 1, failCount: 1, totalSteps: 3, totalDuration: 1000,
  }, true);
  await expect(elapsed).toHaveCount(0);
  await expect(panel).toContainText('部分失败');
  await expect(panel).toContainText('成功 1 步 · 失败 1 步 · 未完成 1 步');

  let autoSends = 0;
  await page.route('**/api/agent/chat', (route) => {
    autoSends += 1;
    return route.fulfill({ json: { success: true, data: {} } });
  });
  await page.getByRole('button', { name: '让弧光诊断', exact: true }).click();
  const agent = page.getByTestId('workflow-agent-panel');
  await expect(agent.getByRole('textbox')).toHaveValue(/测试节点失败/);
  expect(autoSends).toBe(0);
});
