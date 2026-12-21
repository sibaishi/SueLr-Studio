import { expect, test } from '@playwright/test';
import { addWorkflowNode, clearLocalState, readWorkflowByName } from './helpers/studio-helpers';

test('an empty IO node resizes a sketch and saves it as an uploaded image', async ({ page }) => {
  const workflowName = `E2E Sketch ${Date.now().toString(36)}`;
  await clearLocalState(page);
  await page.getByTestId('workflow-new').click();
  await page.locator('.workflow-toolbar__title--editable').click();
  await page.locator('.workflow-toolbar__title-input').fill(workflowName);
  await page.keyboard.press('Enter');
  await addWorkflowNode(page, 'io');

  await page.getByRole('button', { name: '绘制草图' }).click();
  const editor = page.locator('.node-canvas-editor-modal');
  const save = editor.getByRole('button', { name: '保存到节点', exact: true });
  await expect(save).toBeDisabled();
  const canvas = editor.locator('canvas');
  await canvas.click();
  await expect(save).toBeEnabled();

  const width = editor.getByRole('spinbutton', { name: '宽度 (px)' });
  const height = editor.getByRole('spinbutton', { name: '高度 (px)' });
  const apply = editor.getByRole('button', { name: '应用尺寸' });
  await editor.getByRole('combobox', { name: '画布比例' }).selectOption('16:9');
  await expect(width).toHaveValue('768');
  await expect(height).toHaveValue('432');
  await apply.click();
  await expect(canvas).toHaveAttribute('height', '432');
  await editor.getByRole('button', { name: '撤销' }).click();
  await expect(canvas).toHaveAttribute('height', '768');
  await editor.getByRole('button', { name: '重做' }).click();
  await expect(canvas).toHaveAttribute('height', '432');
  await width.fill('2049');
  await expect(apply).toBeDisabled();
  await width.fill('900');
  await height.fill('500');
  await apply.click();
  await expect(canvas).toHaveAttribute('width', '900');
  await expect(canvas).toHaveAttribute('height', '500');
  await editor.getByRole('button', { name: '适合视图' }).click();

  const box = (await canvas.boundingBox())!;
  await editor.getByRole('slider', { name: '防抖' }).focus();
  await page.keyboard.press('Home');
  const pen = await page.context().newCDPSession(page);
  const y = box.y + box.height / 4;
  await pen.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: box.x + box.width * 0.2, y, button: 'left', buttons: 1, clickCount: 1,
    pointerType: 'pen', force: 0.2,
  });
  for (const [offset, force] of [[0.3, 0.2], [0.4, 0.2], [0.6, 0.85], [0.7, 0.85], [0.8, 0.85]]) {
    await pen.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: box.x + box.width * offset, y, buttons: 1, pointerType: 'pen', force,
    });
  }
  await pen.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: box.x + box.width * 0.8, y, button: 'left', buttons: 0,
    pointerType: 'pen', force: 0,
  });
  await pen.detach();

  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.64);
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8);
  await page.mouse.up();

  await save.click();
  await expect(editor).toHaveCount(0);
  const image = page.locator('.react-flow__node-io .workflow-content-frame img');
  await expect(image).toHaveAttribute('src', /^\/api\/files\//);
  const imageUrl = await image.getAttribute('src');
  await page.getByTestId('workflow-save').click();
  await expect.poll(async () => Boolean(await readWorkflowByName(page, workflowName))).toBe(true);

  await page.reload();
  await expect(image).toHaveAttribute('src', imageUrl as string);
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => ({
    width: element.naturalWidth,
    height: element.naturalHeight,
  }))).toEqual({ width: 900, height: 500 });
  const pixels = await image.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(element, 0, 0);
    return {
      background: Array.from(context.getImageData(0, 0, 1, 1).data),
      lightPressure: Array.from(context.getImageData(270, 133, 1, 1).data),
      heavyPressure: Array.from(context.getImageData(630, 133, 1, 1).data),
      roundedCurve: Array.from(context.getImageData(450, 340, 1, 1).data),
      sharpCorner: Array.from(context.getImageData(450, 320, 1, 1).data),
      stroke: Array.from(context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data),
    };
  });
  expect(pixels.background).toEqual([255, 255, 255, 255]);
  expect(pixels.stroke).toEqual([34, 34, 34, 255]);
  expect(pixels.lightPressure).toEqual([255, 255, 255, 255]);
  expect(pixels.heavyPressure).toEqual([34, 34, 34, 255]);
  expect(pixels.roundedCurve).toEqual([34, 34, 34, 255]);
  expect(pixels.sharpCorner).toEqual([255, 255, 255, 255]);
});

test('drawing aids preview shapes, apply through a feathered selection, and undo', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-new').click();
  await addWorkflowNode(page, 'io');
  await page.getByRole('button', { name: '绘制草图' }).click();
  const editor = page.locator('.node-canvas-editor-modal');
  const canvas = editor.getByLabel('图像画布');
  await expect(editor.getByRole('slider', { name: '防抖' })).toHaveValue('25');
  const draw = async (points: number[][]) => {
    const box = (await canvas.boundingBox())!;
    const move = ([x, y]: number[]) => page.mouse.move(box.x + box.width * x, box.y + box.height * y);
    await move(points[0]);
    await page.mouse.down();
    for (const point of points.slice(1)) await move(point);
    await page.mouse.up();
  };
  const center = () => canvas.evaluate((el: HTMLCanvasElement) =>
    el.getContext('2d')!.getImageData(el.width / 2, el.height / 2, 1, 1).data[0]);
  await editor.getByRole('button', { name: '形状', exact: true }).click();
  const shape = editor.getByRole('combobox', { name: '形状', exact: true });
  for (const kind of ['line', 'arrow', 'rectangle', 'rounded', 'ellipse', 'polygon']) {
    await shape.selectOption(kind);
    await draw([[0.25, 0.3], [0.7, 0.7]]);
    await expect(editor.locator('.canvas-transform-frame .canvas-shape-preview path')).toBeVisible();
    await expect.poll(center).toBe(255);
    await page.keyboard.press('Escape');
    await expect(editor.locator('.canvas-transform-frame')).toHaveCount(0);
  }
  await editor.getByRole('button', { name: '手绘识形', exact: true }).click();
  await draw([[0.25, 0.5], [0.4, 0.502], [0.55, 0.498], [0.75, 0.5]]);
  await expect(shape).toHaveValue('line');
  await page.keyboard.press('Enter');
  await expect.poll(center).toBeLessThan(80);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(center).toBe(255);
  await draw([[0.25, 0.3], [0.4, 0.65], [0.55, 0.31], [0.7, 0.72]]);
  await expect(editor.getByRole('button', { name: '保留手绘' })).toBeVisible();
  await page.keyboard.press('Escape');

  await editor.getByRole('button', { name: '矩形选区', exact: true }).click();
  const feather = editor.getByRole('spinbutton', { name: '羽化 (px)' });
  await feather.fill('32');
  await feather.press('Enter');
  await draw([[0.2, 0.3], [0.5, 0.7]]);
  await editor.getByRole('button', { name: '形状', exact: true }).click();
  await shape.selectOption('rectangle');
  await draw([[0.3, 0.35], [0.75, 0.65]]);
  await editor.getByRole('checkbox', { name: '填充', exact: true }).check();
  await editor.getByLabel('填充颜色').fill('#222222');
  const width = editor.getByRole('spinbutton', { name: '宽', exact: true });
  await width.fill('320');
  await width.press('Enter');
  await expect(width).toHaveValue('320');
  await editor.getByRole('button', { name: '应用形状' }).click();
  const samples = await canvas.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext('2d')!;
    return [0.4, 0.5, 0.6].map((x) => ctx.getImageData(el.width * x, el.height / 2, 1, 1).data[0]);
  });
  expect(samples[0]).toBeLessThan(80);
  expect(samples[1]).toBeGreaterThan(80);
  expect(samples[1]).toBeLessThan(220);
  expect(samples[2]).toBe(255);
});

test('an IO image board resizes with transparency and clips drawing to a selection', async ({ page }) => {
  test.setTimeout(45_000);
  await clearLocalState(page);
  await page.getByTestId('workflow-new').click();
  await addWorkflowNode(page, 'io');
  const editor = page.locator('.node-canvas-editor-modal');
  await page.getByRole('button', { name: '绘制草图' }).click();
  await editor.locator('canvas').click();
  await editor.getByRole('button', { name: '保存到节点', exact: true }).click();
  const image = page.locator('.react-flow__node-io .workflow-content-frame img');
  await expect(image).toHaveAttribute('src', /^\/api\/files\//);
  await image.dblclick();
  const preview = page.getByRole('dialog', { name: '查看大图' });
  await preview.getByRole('button', { name: '画板', exact: true }).click();

  const canvas = editor.locator('canvas');
  await editor.getByRole('spinbutton', { name: '高度 (px)' }).fill('1024');
  await editor.getByRole('group', { name: '原图锚点' }).getByRole('button', { name: '下', exact: true }).click();
  await editor.getByRole('button', { name: '应用尺寸' }).click();
  await expect(canvas).toHaveAttribute('height', '1024');

  await editor.getByRole('slider', { name: '防抖' }).focus();
  await page.keyboard.press('Home');
  const pixel = (x: number, y: number) =>
    canvas.evaluate((element: HTMLCanvasElement, point) =>
      Array.from(element.getContext('2d')!.getImageData(point.x, point.y, 1, 1).data), { x, y });
  expect(await pixel(16, 16)).toEqual([0, 0, 0, 0]);
  expect(await pixel(16, 270)).toEqual([255, 255, 255, 255]);

  await editor.getByRole('button', { name: '矩形选区' }).click();
  const box = (await canvas.boundingBox())!;
  const drag = async (startX: number, startY: number, endX: number, endY: number) => {
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + startX * box.width, box.y + startY * box.height);
    await page.mouse.down();
    await page.mouse.move(box.x + endX * box.width, box.y + endY * box.height, { steps: 8 });
    await page.mouse.up();
  };
  await drag(0.25, 0.05, 0.75, 0.2);
  await editor.getByRole('button', { name: '画笔', exact: true }).click();
  await drag(0.15, 0.1, 0.85, 0.1);
  expect(await pixel(384, 102)).toEqual([255, 55, 95, 255]);
  expect(await pixel(150, 102)).toEqual([0, 0, 0, 0]);
  await editor.getByTitle('隐藏：绘制层').click();
  expect(await pixel(384, 102)).toEqual([0, 0, 0, 0]);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();
  expect(await pixel(384, 102)).toEqual([255, 55, 95, 255]);
  await editor.getByRole('combobox', { name: '混合模式' }).selectOption('multiply');
  const opacity = editor.getByRole('spinbutton', { name: '不透明度' });
  await opacity.fill('50');
  await opacity.press('Enter');
  expect((await pixel(384, 102))[3]).toBe(128);

  await editor.getByRole('button', { name: '椭圆选区', exact: true }).click();
  await drag(0.4, 0.06, 0.6, 0.14);
  await expect(editor.locator('.canvas-document__selection ellipse').first()).toBeVisible();
  await editor.getByRole('button', { name: '清除像素', exact: true }).click();
  expect(await pixel(384, 102)).toEqual([0, 0, 0, 0]);
  expect((await pixel(200, 102))[3]).toBe(128);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();
  expect((await pixel(384, 102))[3]).toBe(128);

  await editor.getByText('绘制层', { exact: true }).dblclick();
  const layerName = editor.getByRole('textbox', { name: '图层名称' });
  await layerName.fill('标注');
  await layerName.press('Enter');
  await expect(editor.getByRole('button', { name: '选择图层：标注' })).toHaveAttribute('aria-pressed', 'true');

  const startTransform = editor.getByRole('button', { name: '自由变换', exact: true });
  await startTransform.click();
  await expect(editor.locator('.canvas-transform-frame [data-handle]')).toHaveCount(9);
  const frame = editor.locator('.canvas-transform-frame');
  const frameBox = (await frame.boundingBox())!;
  const x = frameBox.x + frameBox.width / 4;
  const y = frameBox.y + frameBox.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + box.height * 0.08, { steps: 6 });
  await page.mouse.up();
  expect(await pixel(384, 102)).toEqual([0, 0, 0, 0]);
  expect((await pixel(384, 184))[3]).toBe(128);
  await page.keyboard.press('Escape');
  expect((await pixel(384, 102))[3]).toBe(128);
  expect(await pixel(384, 184)).toEqual([0, 0, 0, 0]);

  await startTransform.click();
  const angle = editor.getByRole('spinbutton', { name: '角度' });
  await angle.fill('90');
  await angle.press('Enter');
  await editor.getByRole('button', { name: '应用变换' }).click();
  expect(await pixel(200, 102)).toEqual([0, 0, 0, 0]);
  expect((await pixel(384, 184))[3]).toBe(128);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();
  expect((await pixel(200, 102))[3]).toBe(128);

  await editor.getByRole('button', { name: '套索选区', exact: true }).click();
  const lassoBox = (await canvas.boundingBox())!;
  const moveLasso = (x: number, y: number) => page.mouse.move(lassoBox.x + x * lassoBox.width, lassoBox.y + y * lassoBox.height);
  await moveLasso(0.35, 0.07);
  await page.mouse.down();
  await moveLasso(0.65, 0.07);
  await moveLasso(0.5, 0.18);
  await page.mouse.up();
  await expect(editor.locator('.canvas-document__selection polygon').first()).toBeVisible();
  await editor.getByRole('button', { name: '清除像素', exact: true }).click();
  expect(await pixel(384, 102)).toEqual([0, 0, 0, 0]);
  expect((await pixel(275, 102))[3]).toBe(128);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();

  await editor.getByRole('button', { name: '图层菜单' }).click();
  await editor.getByRole('button', { name: '导出图层到当前 IO 节点', exact: true }).click();
  await expect(editor.getByRole('status').filter({ hasText: '图层已添加到当前 IO 节点' })).toBeVisible();
  const images = page.locator('.react-flow__node-io .workflow-content-frame img');
  await expect(page.locator('.react-flow__node-io')).toHaveCount(1);
  await expect(images).toHaveCount(2);
  const exportedPixels = await images.nth(1).evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const bitmap = document.createElement('canvas');
    bitmap.width = element.naturalWidth;
    bitmap.height = element.naturalHeight;
    const context = bitmap.getContext('2d')!;
    context.drawImage(element, 0, 0);
    return [bitmap.height, context.getImageData(384, 102, 1, 1).data[3], context.getImageData(16, 270, 1, 1).data[3]];
  });
  expect(exportedPixels).toEqual([1024, 128, 0]);

  await editor.getByRole('button', { name: '图层大小', exact: true }).click();
  const layerWidth = editor.getByRole('spinbutton', { name: '图层宽度 (px)' });
  const originalWidth = Number(await layerWidth.inputValue());
  expect(Math.abs(originalWidth - 384)).toBeLessThanOrEqual(3);
  const layerHeight = editor.getByRole('spinbutton', { name: '图层高度 (px)' });
  const originalHeight = Number(await layerHeight.inputValue());
  await layerWidth.fill('192');
  await expect(layerHeight).toHaveValue(String(Math.round(originalHeight * 192 / originalWidth)));
  await editor.getByRole('button', { name: '应用图层大小' }).click();
  await expect(canvas).toHaveAttribute('height', '1024');
  expect((await pixel(240, 96))[3]).toBeGreaterThan(100);
  expect((await pixel(500, 102))[3]).toBe(0);
  expect(await pixel(16, 270)).toEqual([255, 255, 255, 255]);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();

  await editor.getByRole('button', { name: '图像大小', exact: true }).click();
  await editor.getByRole('spinbutton', { name: '图像宽度 (px)' }).fill('384');
  await expect(editor.getByRole('spinbutton', { name: '图像高度 (px)' })).toHaveValue('512');
  await editor.getByRole('button', { name: '应用图像大小' }).click();
  await expect(canvas).toHaveAttribute('width', '384');
  await expect(canvas).toHaveAttribute('height', '512');
  expect((await pixel(192, 51))[3]).toBe(128);
  expect(await pixel(8, 135)).toEqual([255, 255, 255, 255]);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();

  await editor.getByRole('button', { name: '矩形选区', exact: true }).click();
  const outsideBox = (await canvas.boundingBox())!;
  await page.mouse.move(outsideBox.x - 12, outsideBox.y + outsideBox.height * 0.08);
  await page.mouse.down();
  await page.mouse.move(outsideBox.x + outsideBox.width * 0.2, outsideBox.y + outsideBox.height * 0.15);
  await page.mouse.up();
  const outline = editor.locator('.canvas-document__selection');
  await expect(outline).toBeVisible();
  expect(await outline.evaluate((element) => Number.parseInt((element as SVGElement).style.left, 10))).toBeLessThan(0);

  await editor.getByRole('button', { name: '画笔', exact: true }).click();
  await page.mouse.move(outsideBox.x - 12, outsideBox.y + outsideBox.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(outsideBox.x + outsideBox.width * 0.1, outsideBox.y + outsideBox.height * 0.1, { steps: 8 });
  await page.mouse.up();
  expect((await pixel(8, 102))[3]).toBe(128);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();
  expect((await pixel(8, 102))[3]).toBe(0);

  await editor.getByRole('button', { name: '平移', exact: true }).click();
  const beforePan = (await canvas.boundingBox())!;
  await page.mouse.move(beforePan.x - 12, beforePan.y + beforePan.height / 2);
  await page.mouse.down();
  await page.mouse.move(beforePan.x + 12, beforePan.y + beforePan.height / 2);
  await page.mouse.up();
  expect((await canvas.boundingBox())!.x - beforePan.x).toBeCloseTo(24);

  await editor.getByRole('button', { name: '平移', exact: true }).click();
  await editor.getByRole('button', { name: '适合视图' }).click();
  await editor.getByRole('button', { name: '矩形选区', exact: true }).click();
  await drag(0.25, 0.04, 0.75, 0.2);
  await editor.getByRole('button', { name: '纯色填充', exact: true }).click();
  await editor.getByRole('button', { name: '填充选区', exact: true }).click();
  expect((await pixel(384, 61))[3]).toBe(128);
  expect((await pixel(100, 61))[3]).toBe(0);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();

  await editor.getByRole('button', { name: '渐变填充', exact: true }).click();
  await drag(0.2, 0.06, 0.8, 0.06);
  const gradientStart = await pixel(100, 61);
  const gradientEnd = await pixel(670, 61);
  expect(gradientStart[3]).toBe(128);
  expect(gradientEnd[3]).toBe(128);
  expect(gradientEnd[1]).toBeGreaterThan(gradientStart[1] + 150);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();
  expect((await pixel(100, 61))[3]).toBe(0);

  await editor.getByRole('button', { name: '图层菜单' }).click();
  await editor.getByRole('button', { name: '导出图层到当前 IO 节点（裁紧）', exact: true }).click();
  await expect(images).toHaveCount(3);
  const trimmedSize = await images.nth(2).evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    return [element.naturalWidth, element.naturalHeight];
  });
  expect(Math.abs(trimmedSize[0] - 384)).toBeLessThanOrEqual(3);
  expect(trimmedSize[1]).toBeLessThan(40);

  await editor.getByRole('button', { name: '矩形选区', exact: true }).click();
  const mode = editor.getByRole('combobox', { name: '选区模式' });
  await drag(0.1, 0.2, 0.5, 0.035);
  await mode.selectOption('add');
  await drag(0.6, 0.2, 0.9, 0.035);
  await mode.selectOption('subtract');
  await drag(0.25, 0.2, 0.4, 0.035);
  await mode.selectOption('intersect');
  await drag(0.05, 0.2, 0.8, 0.035);
  await editor.getByRole('button', { name: '纯色填充', exact: true }).click();
  await editor.getByRole('button', { name: '填充选区', exact: true }).click();
  for (const x of [120, 340, 520]) expect((await pixel(x, 65))[3]).toBe(128);
  for (const x of [50, 235, 420, 650]) expect((await pixel(x, 65))[3]).toBe(0);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();

  await editor.getByRole('button', { name: '矩形选区', exact: true }).click();
  await mode.selectOption('replace');
  const feather = editor.getByRole('spinbutton', { name: '羽化 (px)' });
  await feather.fill('32');
  await feather.press('Enter');
  await drag(0.25, 0.12, 0.75, 0.03);
  await editor.getByRole('button', { name: '纯色填充', exact: true }).click();
  await editor.getByRole('button', { name: '填充选区', exact: true }).click();
  const featheredAlpha = (await pixel(192, 65))[3];
  expect(featheredAlpha).toBeGreaterThan(10);
  expect(featheredAlpha).toBeLessThan(115);
  expect((await pixel(384, 65))[3]).toBeGreaterThan(115);
  await editor.getByRole('button', { name: '撤销', exact: true }).click();

  const sourceUrl = await image.first().getAttribute('src');
  await editor.getByRole('button', { name: '保存并应用', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect.poll(() => image.first().getAttribute('src')).not.toBe(sourceUrl);
  await expect.poll(() => image.first().evaluate((element: HTMLImageElement) => element.naturalHeight)).toBe(1024);
});

test('large image preview supports dragging the divider and synchronized zoom', async ({ page }) => {
  await clearLocalState(page);
  const sources = ['/compare-red.png', '/compare-green.png', '/compare-blue.png'];
  const colors = ['red', 'green', 'blue'];
  await page.route('**/compare-*.png', (route) => {
    const color = colors[sources.indexOf(new URL(route.request().url()).pathname)];
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="${color}"/></svg>`,
    });
  });
  const workflow = {
    id: 'wf_image_compare_test',
    name: '图片对比',
    version: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    nodes: [{ id: 'comparison', type: 'io', position: { x: 0, y: 0 }, data: { content: sources } }],
    edges: [],
    settings: {},
  };
  await page.getByTestId('workflow-import-file').setInputFiles({
    name: 'compare.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(workflow)),
  });
  await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭' }).click();
  const thumbnails = page.locator('.react-flow__node-io .workflow-content-frame img');
  await expect(thumbnails).toHaveCount(3);
  await thumbnails.first().dispatchEvent('dblclick');

  const preview = page.getByRole('dialog', { name: '查看大图' });
  const button = (name: string) => preview.getByRole('button', { name, exact: true });
  const stage = preview.locator('.workflow-image-preview-modal__stage');
  const zoom = (percent: number) => button(`适应窗口，当前缩放 ${percent}%`);
  await button('放大预览').click();
  await expect(zoom(125)).toBeVisible();
  await button('缩小预览').click();
  await expect(zoom(100)).toBeVisible();

  await button('对比').click();
  const thumbBadges = preview.locator('.workflow-image-preview-modal__thumb-badge');
  await expect(thumbBadges).toHaveText(['A', 'B']);
  await expect(thumbBadges.first()).toHaveCSS('background-color', 'rgb(37, 37, 43)');
  await expect(thumbBadges.first()).toHaveCSS('color', 'rgb(255, 255, 255)');
  const slider = preview.getByRole('slider', { name: '对比分割线' });
  const bounds = (await stage.boundingBox())!;
  const y = bounds.y + bounds.height / 2;
  const moveTo = (fraction: number) => page.mouse.move(bounds.x + bounds.width * fraction, y, { steps: 5 });
  await moveTo(0.5);
  await page.mouse.down();
  await moveTo(0.75);
  await page.mouse.up();
  await expect(slider).toHaveAttribute('aria-valuenow', '75');
  const a = preview.getByRole('img', { name: '对比图 A' });
  const b = preview.getByRole('img', { name: '对比图 B' });
  await expect(a.locator('..')).toHaveCSS('clip-path', /inset\(0px 25% 0px/);
  await expect(b.locator('..')).toHaveCSS('clip-path', 'inset(0px 0px 0px 75%)');
  await slider.press('Home');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuenow', '2');

  await button('选 A').click();
  await preview.getByRole('button', { name: /^第 3 张/ }).click();
  await expect(a).toHaveAttribute('src', sources[2]);
  await expect(b).toHaveAttribute('src', sources[1]);
  await button('交换 A/B').click();
  await expect(a).toHaveAttribute('src', sources[1]);
  await expect(b).toHaveAttribute('src', sources[2]);

  await button('并排').click();
  await expect(slider).toHaveCount(0);
  await expect(a.locator('..')).toHaveCSS('clip-path', 'none');
  await moveTo(0.25);
  await page.mouse.wheel(0, -100);
  await expect(zoom(112)).toBeVisible();
  const transform = () => a.evaluate((image) => getComputedStyle(image).transform);
  const beforePan = await transform();
  await page.mouse.down();
  await moveTo(0.3);
  await page.mouse.up();
  await expect.poll(transform).not.toBe(beforePan);
  await expect(b).toHaveCSS('transform', await transform());
  await zoom(112).click();
  await expect(zoom(100)).toBeVisible();
  await button('退出对比').click();
  await expect(button('对比')).toBeVisible();
  await button('对比').click();
  await page.keyboard.press('Escape');
  await expect(button('对比')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
});

test('workflow modals isolate input from the workspace and underlying dialogs', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-new').click();
  await addWorkflowNode(page, 'io');
  const editor = page.locator('.node-canvas-editor-modal');
  await page.getByRole('button', { name: '绘制草图' }).click();
  await editor.locator('canvas').click();
  await editor.getByRole('button', { name: '保存到节点', exact: true }).click();
  const node = page.locator('.react-flow__node-io');
  const image = node.locator('.workflow-content-frame img');
  await expect(image).toHaveAttribute('src', /^\/api\/files\//);
  await node.click({ position: { x: 30, y: 15 } });
  await expect(node).toHaveClass(/selected/);
  await image.dblclick();
  const preview = page.getByRole('dialog', { name: '查看大图' });
  await expect(preview).toBeFocused();
  const halo = page.locator('.workflow-grid-glow-halo');
  const haloPosition = () => halo.evaluateAll((elements) => elements.map((element) => {
    const { left, top } = (element as HTMLElement).style;
    return { left, top };
  }));
  const expectBackgroundPointerStill = async () => {
    const before = await haloPosition();
    await page.mouse.move(340, 300);
    await page.mouse.move(550, 380, { steps: 4 });
    const after = await haloPosition();
    // The previous glow may finish fading while the modal is open.
    expect(after.length === 0 || JSON.stringify(after) === JSON.stringify(before)).toBe(true);
  };
  await expectBackgroundPointerStill();
  const previewBackdrop = page.locator('.workflow-image-preview-modal > .ui-workspace-dialog__backdrop');
  const sharedBackdropColor = await page.locator('html').evaluate(
    (root) => getComputedStyle(root).getPropertyValue('--modal-backdrop').trim(),
  );
  await expect(previewBackdrop).toHaveCSS('background-color', sharedBackdropColor);
  await expect(page.locator('#root')).toHaveAttribute('inert', '');
  await page.mouse.wheel(0, 250);
  await page.keyboard.press('Delete');
  await expect(node).toHaveCount(1);

  await preview.getByRole('button', { name: '画板', exact: true }).click();
  await expect(page.locator('.workflow-image-preview-modal')).toHaveAttribute('inert', '');
  await expectBackgroundPointerStill();
  await expect(editor.locator('.ui-workspace-dialog__backdrop')).toHaveCSS('background-color', sharedBackdropColor);
  await page.keyboard.press('Delete');
  await expect(node).toHaveCount(1);
  await editor.locator('canvas').click();
  await page.keyboard.press('Escape');
  const confirm = page.getByRole('dialog', { name: '关闭画板？' });
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(editor.locator('canvas')).toBeFocused();
  await page.keyboard.press('Escape');
  await confirm.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(page.locator('#root')).not.toHaveAttribute('inert', '');

  const pasteTextFile = () => page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File(['弹窗键盘测试'], 'keyboard.txt', { type: 'text/plain' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData }));
  });
  await page.locator('.react-flow__pane').hover({ position: { x: 180, y: 180 } });
  await pasteTextFile();
  const textSnippet = page.locator('.react-flow__node-io .workflow-content-frame').getByText(/弹窗键盘测试/);
  await textSnippet.dblclick();
  const nodeCount = await node.count();
  const text = page.getByRole('dialog', { name: '查看文本' });
  await expect(text).toBeFocused();
  await expectBackgroundPointerStill();
  await page.keyboard.press('Tab');
  await expect(text.getByRole('button').first()).toBeFocused();
  await pasteTextFile();
  await page.keyboard.press('Delete');
  await expect(node).toHaveCount(nodeCount);
  await expect(textSnippet).toHaveText('[keyboard.txt] 弹窗键盘测试');
  await previewBackdrop.click({ position: { x: 10, y: 10 } });
  await expect(text).toHaveCount(0);
});

test('image tools use the current preview and AI enhancement runs only after confirmation', async ({ page }) => {
  await clearLocalState(page);
  const sources = ['/api/files/enhance-first.png', '/api/files/enhance-second.png'];
  await page.route('**/enhance-*.png', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>',
    }),
  );
  const workflow = {
    id: 'wf_preview_enhancement',
    name: '大图 AI 增强',
    version: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    nodes: [{ id: 'source', type: 'io', position: { x: 0, y: 0 }, data: { content: sources } }],
    edges: [],
    settings: {},
  };
  await page.getByTestId('workflow-import-file').setInputFiles({
    name: 'preview-enhancement.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(workflow)),
  });
  await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭' }).click();
  const io = page.locator('.react-flow__node-io');
  await io.click({ position: { x: 24, y: 12 } });
  await expect(io).toHaveClass(/selected/);
  await expect(page.getByTestId('node-quick-action-bar')).toHaveCount(1);
  await io.locator('.workflow-content-frame img').first().dispatchEvent('dblclick');

  const storePath = '/src/domains/workflow/lib/store.ts';
  await page.evaluate(async (modulePath) => {
    const { useWorkflowStore } = await import(modulePath) as typeof import('../../src/domains/workflow/lib/store');
    useWorkflowStore.setState((state) => ({
      availableModels: {
        ...state.availableModels,
        image: [{ value: 'test-image', modelId: 'test-image', label: '测试图像模型', configId: '', configName: '' }],
      },
      executeWorkflowToNode: async (nodeId) => {
        document.body.dataset.testExecutedNode = nodeId;
      },
    }));
  }, storePath);

  const preview = page.getByRole('dialog', { name: '查看大图' });
  const nextImage = preview.getByRole('button', { name: '下一张' });
  await expect(nextImage).toBeVisible();
  await nextImage.click();
  await preview.getByRole('button', { name: '调色', exact: true }).click();
  const editor = page.locator('.node-canvas-editor-modal');
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);

  const openSettings = async () => {
    await preview.getByRole('button', { name: 'AI 增强', exact: true }).click();
    await preview.getByRole('button', { name: '高清放大 2x' }).click();
  };
  await openSettings();
  const settings = page.getByRole('dialog', { name: 'AI 放大设置' });
  await expect(settings.getByRole('combobox', { name: '放大倍率' })).toHaveValue('2x');
  await expect(page.locator('body')).not.toHaveAttribute('data-test-executed-node');
  await expect(page.locator('.react-flow__node')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'AI 增强', exact: true })).toBeFocused();
  await expect(page.locator('.react-flow__node')).toHaveCount(1);

  await openSettings();
  await settings.getByRole('combobox', { name: '放大倍率' }).selectOption('4x');
  await settings.getByRole('combobox', { name: '放大模式' }).selectOption('creative');
  await settings.getByRole('textbox', { name: '提示词（可选）' }).fill('保留原图纹理');
  await settings.getByRole('button', { name: '开始执行' }).click();
  await expect(preview).toHaveCount(0);
  const result = await page.evaluate(async (modulePath) => {
    const { useWorkflowStore } = await import(modulePath) as typeof import('../../src/domains/workflow/lib/store');
    const { nodes, edges } = useWorkflowStore.getState();
    const ai = nodes.find((node) => node.type === 'ai');
    const edge = edges.find((item) => item.target === ai?.id);
    const reference = nodes.find((node) => node.id === edge?.source);
    return { ai: ai?.data, reference: reference?.data.content, ran: document.body.dataset.testExecutedNode === ai?.id };
  }, storePath);
  expect(result).toMatchObject({
    ai: { model: 'test-image', upscaleScale: '4x', upscaleMode: 'creative', prompt: '保留原图纹理' },
    reference: [sources[1]],
    ran: true,
  });
});
