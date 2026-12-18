import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';

async function clearLocalState(page: import('@playwright/test').Page) {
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

async function addTextInputNode(page: import('@playwright/test').Page) {
  await page.getByTestId('workflow-add-node').click();
  await page.getByTestId('workflow-node-catalog-item-io').click();
}

async function addWorkflowNode(page: import('@playwright/test').Page, nodeType: 'ai' | 'io') {
  await page.getByTestId('workflow-add-node').click();
  await page.getByTestId(`workflow-node-catalog-item-${nodeType}`).click();
}

async function openSettings(page: import('@playwright/test').Page) {
  await page.getByTestId('workflow-open-settings').click();
  await expect(page.getByTestId('settings-page')).toBeVisible();
}

async function openConnectionSettings(page: import('@playwright/test').Page) {
  await openSettings(page);
  await page.getByTestId('settings-module-connection').click();
  await expect(page.getByTestId('settings-base-url-field')).toBeVisible();
}

async function readPersistedStudioConfig(page: import('@playwright/test').Page) {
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

async function readStableNodeCount(page: import('@playwright/test').Page) {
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

async function readWorkflowByName(page: import('@playwright/test').Page, name: string) {
  return page.evaluate(async (workflowName) => {
    const response = await fetch('/api/workflows');
    const payload = await response.json();
    const workflows = Array.isArray(payload?.data) ? payload.data : [];
    return workflows.find((workflow: { name?: string }) => workflow.name === workflowName) ?? null;
  }, name);
}

async function readWorkflowDocument(page: import('@playwright/test').Page, workflowId: string) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/workflows/${encodeURIComponent(id)}`);
    const payload = await response.json();
    return payload?.data ?? null;
  }, workflowId);
}

async function readDuplicateWorkflow(
  page: import('@playwright/test').Page,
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

async function readWorkflowExistence(
  page: import('@playwright/test').Page,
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

test.describe('studio smoke', () => {
  test('public developer docs reflect the current main plus release branch model', async ({ page }) => {
    await page.goto('/docs/developer-guide.md');
    await expect(page.locator('body')).toContainText('## Variant Delivery Model');
    await expect(page.locator('body')).toContainText('main');
    await expect(page.locator('body')).toContainText('release/local-web');
    await expect(page.locator('body')).toContainText('release/desktop');
  });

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
    const save = editor.getByRole('button', { name: '保存到 IO 节点' });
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
    const pixels = await image.evaluate((element: HTMLImageElement) => {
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
    await editor.getByRole('button', { name: '保存到 IO 节点' }).click();
    const image = page.locator('.react-flow__node-io .workflow-content-frame img');
    await expect(image).toHaveAttribute('src', /^\/api\/files\//);
    await image.dblclick();
    await page.getByRole('button', { name: '画板', exact: true }).click();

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
    await page.mouse.move(outsideBox.x - 12, outsideBox.y + outsideBox.height * 0.03);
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
    await drag(0.1, 0.035, 0.5, 0.2);
    await mode.selectOption('add');
    await drag(0.6, 0.035, 0.9, 0.2);
    await mode.selectOption('subtract');
    await drag(0.25, 0.035, 0.4, 0.2);
    await mode.selectOption('intersect');
    await drag(0.05, 0.035, 0.8, 0.2);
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
    await drag(0.25, 0.03, 0.75, 0.12);
    await editor.getByRole('button', { name: '纯色填充', exact: true }).click();
    await editor.getByRole('button', { name: '填充选区', exact: true }).click();
    const featheredAlpha = (await pixel(192, 65))[3];
    expect(featheredAlpha).toBeGreaterThan(10);
    expect(featheredAlpha).toBeLessThan(115);
    expect((await pixel(384, 65))[3]).toBeGreaterThan(115);
    await editor.getByRole('button', { name: '撤销', exact: true }).click();

    const sourceUrl = await image.first().getAttribute('src');
    await editor.getByRole('button', { name: '保存图片', exact: true }).click();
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
    await button('放大').click();
    await expect(zoom(125)).toBeVisible();
    await button('缩小').click();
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
    await editor.getByRole('button', { name: '保存到 IO 节点' }).click();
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
    await image.hover();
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

  test('a workflow package restores local media into an independent upload', async ({ page }) => {
    await clearLocalState(page);
    await page.getByTestId('workflow-new').click();
    await addWorkflowNode(page, 'io');
    await page.getByRole('button', { name: '绘制草图' }).click();
    await page.locator('.node-canvas-editor-modal canvas').click();
    await page.getByRole('button', { name: '保存到 IO 节点' }).click();
    const image = page.locator('.react-flow__node-io .workflow-content-frame img');
    await expect(image).toHaveAttribute('src', /^\/api\/files\//);
    const originalUrl = (await image.getAttribute('src'))!;
    const original = await (await page.request.get(originalUrl)).body();

    await page.getByTestId('workflow-export').click();
    const exportDialog = page.getByRole('dialog', { name: '导出工作流' });
    await expect(exportDialog).toContainText(originalUrl.split('/').at(-1)!);
    const jsonDownload = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: '仅导出 JSON' }).click();
    expect((await jsonDownload).suggestedFilename()).toMatch(/\.json$/);

    await page.getByTestId('workflow-export').click();
    const downloadPromise = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: '带素材导出 ZIP' }).click();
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
    await page.getByRole('button', { name: '测试连接并发现模型' }).click();
    await page.getByRole('button', { name: '配置项目模型' }).click();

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
    await expect(page.locator('[data-testid^="settings-project-model-card-"]')).toHaveCount(0);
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

test('Arc keeps canvas settings per conversation and persists conversation deletion', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-toggle-agent').click();
  const panel = page.getByTestId('workflow-agent-panel');
  const composer = panel.getByRole('textbox');
  const canvas = panel.getByRole('button', { name: '引用画布' });
  const listButton = panel.getByRole('button', { name: '对话列表' });

  await composer.fill('需要删除的草稿');
  await canvas.click();
  await expect(canvas).toHaveAttribute('aria-pressed', 'false');
  await panel.getByRole('button', { name: '新会话' }).click();
  await expect(canvas).toHaveAttribute('aria-pressed', 'true');
  await composer.fill('保留的草稿');

  await listButton.click();
  const list = panel.getByRole('navigation', { name: '对话列表' });
  await list.getByRole('button', { name: '新会话', exact: true }).last().click();
  await expect(composer).toHaveValue('需要删除的草稿');
  await expect(canvas).toHaveAttribute('aria-pressed', 'false');

  await listButton.click();
  await list.locator('[aria-current="true"] + button').click();
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  await expect(composer).toHaveValue('保留的草稿');
  await expect(canvas).toHaveAttribute('aria-pressed', 'true');

  await expect.poll(() => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('suelr-agent', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction('sessions').objectStore('sessions').get('workspace');
      read.onsuccess = () => {
        db.close();
        resolve(read.result?.sessions.length ?? 0);
      };
      read.onerror = () => {
        db.close();
        reject(read.error);
      };
    };
  }))).toBe(1);

  await page.reload();
  if (!(await panel.isVisible())) await page.getByTestId('workflow-toggle-agent').click();
  await expect(composer).toHaveValue('保留的草稿');
  await listButton.click();
  await expect(list.getByRole('button', { name: '新会话', exact: true })).toHaveCount(1);
  await list.locator('[aria-current="true"] + button').click();
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  await expect(composer).toHaveValue('');
});

test('Arc retains conversation history with canvas reference off and on', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const model = { label: '测试模型', value: 'test-model', modelId: 'test-model', configId: 'test', configName: '测试' };
  await page.route('**/api/settings/models', (route) => route.fulfill({
    json: { success: true, data: { all: [model], chat: [model], image: [], video: [] } },
  }));
  await page.route('**/api/agent/chat', (route) => route.fulfill({
    json: { success: true, data: { answer: '采用高对比度的黑白方案' } },
  }));
  const runId = '2026-11-18T12-26-06-547Z_example_starter_image_to_image';
  await page.route('**/api/execute/*/history', (route) => route.fulfill({
    json: { success: true, data: [{
      runId, status: 'completed', startedAt: 1795004766547, nodeCount: 4,
      failures: [], outputs: [], recoverableVideos: [],
    }] },
  }));
  await clearLocalState(page);
  await page.getByTestId('workflow-toggle-agent').click();
  const panel = page.getByTestId('workflow-agent-panel');
  const canvas = panel.getByRole('button', { name: '引用画布' });
  const snapshotMarker = '以下是应用为本轮附带的只读画布快照';

  async function send(text: string) {
    await panel.getByRole('textbox').fill(text);
    const request = page.waitForRequest('**/api/agent/chat');
    await panel.getByRole('button', { name: '发送消息' }).click();
    const payload = (await request).postDataJSON();
    await expect(canvas).toBeEnabled();
    return payload;
  }

  const linked = await send('帮我确定海报的配色');
  expect(linked.canvasEnabled).toBe(true);
  expect(JSON.stringify(linked.messages)).toContain(snapshotMarker);
  expect(JSON.stringify(linked.messages)).toContain(runId);
  await expect(panel.getByText(/^画布 · /)).toBeVisible();
  await expect(panel.getByText(runId, { exact: false })).toHaveCount(0);
  await expect(panel.getByText('采用高对比度的黑白方案', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: '下载回复 .md' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: '复制回复原文' })).toHaveCount(0);

  await canvas.click();
  const unlinked = await send('继续用刚才定好的配色');
  expect(unlinked.canvasEnabled).toBe(false);
  expect(unlinked.messages.slice(0, 2)).toEqual([
    { role: 'user', content: [{ type: 'text', text: '帮我确定海报的配色' }] },
    { role: 'assistant', content: '采用高对比度的黑白方案' },
  ]);
  expect(JSON.stringify(unlinked.messages)).not.toContain(snapshotMarker);

  await canvas.click();
  const relinked = await send('按照这个方案继续');
  expect(relinked.canvasEnabled).toBe(true);
  expect(relinked.messages.slice(0, 4)).toEqual([
    ...unlinked.messages,
    { role: 'assistant', content: '采用高对比度的黑白方案' },
  ]);
  expect(JSON.stringify(relinked.messages.at(-1))).toContain(snapshotMarker);

  await page.getByRole('button', { name: '展开结果栏' }).click();
  await page.getByRole('button', { name: '历史', exact: true }).click();
  const history = page.locator('.workflow-results__history-item');
  await expect(history.getByText(runId, { exact: false })).toBeHidden();
  await history.locator('summary').click();
  await history.getByRole('button', { name: '复制运行 ID' }).click();
  await expect(history.getByRole('status')).toHaveText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(runId);
});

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
    await expect(settings.locator('main.modal-inset-panel > .ui-glass-backdrop')).toHaveCSS('background-color', theme.inset);
    await expect(settings.locator('main.modal-inset-panel > .ui-glass-backdrop')).toHaveCSS('backdrop-filter', 'none');
    await expect(page.locator('.react-flow')).toHaveCSS('filter', 'none');
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();

    await page.getByRole('button', { name: '打开资产库' }).click();
    const assets = page.locator('.ui-workspace-dialog__panel.asset-library');
    await expect(assets.locator(':scope > .ui-glass-backdrop')).toHaveCSS('background-color', theme.frame);
    const assetsInset = assets.locator('main.modal-inset-panel > .ui-glass-backdrop');
    await expect(assetsInset).toHaveCSS('background-color', theme.inset);
    await expect(assetsInset).toHaveCSS('backdrop-filter', 'none');
    const typeFilter = assets.getByRole('combobox', { name: '资产类型' });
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
  await exportDialog.getByRole('button', { name: '仅导出 JSON' }).click();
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
  await page.getByRole('button', { name: '打开资产库' }).click();
  const assets = page.getByRole('dialog', { name: '资产库', exact: true });
  await expect(assets).toHaveAttribute('data-theme', 'light');
  await assets.getByRole('combobox', { name: '资产类型' }).selectOption('text');
  await expect(assets.getByRole('button', { name: '查看 示例提示词' })).toBeVisible();
  await expect(assets.getByRole('button', { name: '查看 示例参考图' })).toHaveCount(0);
  await assets.getByRole('button', { name: '收藏 示例提示词', exact: true }).click();
  await expect(assets.getByRole('button', { name: '取消收藏 示例提示词' })).toBeVisible();
  await assets.getByRole('combobox', { name: '资产类型' }).selectOption('image');
  await assets.getByRole('button', { name: '查看 示例参考图' }).click();
  await expect(assets.getByRole('button', { name: '新建 IO' })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('asset-library-light.png') });
  await assets.getByRole('button', { name: '查看大图' }).click();
  await page.getByRole('button', { name: '关闭大图' }).click();
  await expect(assets.getByRole('button', { name: '查看大图' })).toBeFocused();
  await assets.getByRole('button', { name: '新建 IO' }).click();
  await expect(assets).toBeHidden();
  await expect(page.locator('.react-flow__node').getByRole('img', { name: '示例参考图' })).toBeVisible();
  expect(apiRequests).toEqual([]);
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

test('Arc and node menus share the same glass layers', async ({ page }) => {
  await clearLocalState(page);
  await addTextInputNode(page);
  await page.locator('.react-flow__node').last().click({ button: 'right' });
  const nodeMenu = page.locator('.workflow-context-menu--root');
  await expect(nodeMenu).toBeVisible();
  const frame = await nodeMenu.evaluate((element) => getComputedStyle(element).backgroundColor);
  const inset = await nodeMenu.locator('.menu-group').evaluate((element) => getComputedStyle(element).backgroundColor);
  await page.getByTestId('workflow-toggle-agent').click();
  const arc = page.getByTestId('workflow-agent-panel');

  await arc.getByRole('button', { name: 'Skills 清单' }).click();
  const skills = arc.getByRole('region', { name: 'Skills 清单' });
  await expect(skills).toHaveCSS('background-color', frame);
  await expect(skills.locator('.agent-skill-body')).toHaveCSS('background-color', inset);

  await arc.getByRole('button', { name: '选择模型' }).click();
  const models = arc.getByRole('region', { name: '模型配置' });
  await expect(models).toHaveCSS('background-color', frame);
  await expect(models.locator('.menu-group').first()).toHaveCSS('background-color', inset);

  await arc.getByRole('button', { name: '添加附件' }).click();
  const attachments = page.getByRole('group', { name: '文件来源' });
  await expect(attachments).toHaveCSS('background-color', frame);
  await expect(attachments.locator('.menu-group')).toHaveCSS('background-color', inset);
});

test('Arc renders Markdown and preserves source when wrapping, copying, and downloading', async ({ page, context }) => {
  const model = { label: '测试模型', value: 'test-model', modelId: 'test-model', configId: 'test', configName: '测试' };
  const code = `  const label = '${'abcdefghijklmnopqrstuvwxyz'.repeat(12)}';\n  return label;`;
  const document = '# 分镜文档\n\n1. 景别\n2. 动作';
  const answer = [
    '## 分镜计划', '', '> 保持光线一致', '', '| 镜头 | 内容 |', '| --- | --- |', '| 1 | **特写** |', '',
    '\x60\x60\x60js', code, '\x60\x60\x60', '', '\x60\x60\x60md', document, '\x60\x60\x60',
  ].join('\n');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/api/settings/models', (route) => route.fulfill({
    json: { success: true, data: { all: [model], chat: [model], image: [], video: [] } },
  }));
  await page.route('**/api/agent/chat', (route) => route.fulfill({
    json: { success: true, data: { answer } },
  }));
  await clearLocalState(page);
  await page.getByTestId('workflow-toggle-agent').click();
  const panel = page.getByTestId('workflow-agent-panel');
  await panel.getByRole('textbox', { name: '消息' }).fill('给我分镜计划和示例代码');
  await panel.getByRole('button', { name: '发送消息' }).click();

  await expect(panel.getByRole('heading', { name: '分镜计划' })).toBeVisible();
  await expect(panel.getByRole('cell', { name: '特写' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: '分镜文档' })).toBeVisible();
  const block = panel.locator('pre.agent-markdown__code');
  await expect(block).toHaveCSS('white-space', 'pre-wrap');
  await expect.poll(() => block.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await panel.getByRole('button', { name: '关闭换行' }).click();
  await expect(block).toHaveCSS('white-space', 'pre');
  await expect.poll(() => block.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeGreaterThan(0);
  await panel.getByRole('button', { name: '开启换行' }).click();
  await panel.getByRole('button', { name: '复制代码' }).click();
  await expect(panel.getByText('已复制', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);

  await panel.getByRole('button', { name: '查看原文' }).click();
  const sources = panel.locator('pre.agent-markdown__code code');
  await expect.poll(() => sources.last().textContent()).toBe(document);
  await panel.getByRole('button', { name: '查看预览' }).click();
  await expect(panel.getByRole('heading', { name: '分镜文档' })).toBeVisible();
  for (const [button, source] of [['下载文档 .md', document], ['下载回复 .md', answer]]) {
    const pending = page.waitForEvent('download');
    await panel.getByRole('button', { name: button, exact: true }).click();
    const download = await pending;
    expect(await readFile((await download.path())!, 'utf8')).toBe(source);
  }
});


test('Arc floating window resizes from all edges and corners', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-toggle-agent').click();
  const panel = page.getByTestId('workflow-agent-panel');
  await panel.getByRole('button', { name: '脱离为浮动窗口' }).click();
  for (const edge of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
    const before = (await panel.boundingBox())!;
    const handle = (await panel.locator(`[data-resize-edge="${edge}"]`).boundingBox())!;
    // Move each edge independently and verify the opposite edge stays fixed.
    const dx = edge.includes('w') ? -8 : edge.includes('e') ? -8 : 0;
    const dy = edge.includes('n') ? 8 : edge.includes('s') ? -8 : 0;
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 3 });
    await page.mouse.up();
    const after = (await panel.boundingBox())!;
    expect(after.x).toBeCloseTo(before.x + (edge.includes('w') ? dx : 0));
    expect(after.y).toBeCloseTo(before.y + (edge.includes('n') ? dy : 0));
    expect(after.width).toBeCloseTo(before.width + (edge.includes('w') ? -dx : dx));
    expect(after.height).toBeCloseTo(before.height + (edge.includes('n') ? -dy : dy));
  }
});

test('Arc, IO and AI use matching text input styling without a glow or resize grip', async ({ page }) => {
  await clearLocalState(page);
  await page.getByTestId('workflow-new').click();
  await addWorkflowNode(page, 'io');
  await addWorkflowNode(page, 'ai');
  await page.getByTestId('workflow-auto-arrange').click();
  await page.getByRole('button', { name: 'Fit View' }).click();

  async function readComposer(field: import('@playwright/test').Locator) {
    await field.focus();
    return field.evaluate((element) => {
      const fieldStyle = getComputedStyle(element);
      const frame = getComputedStyle(element.parentElement!);
      return {
        resize: fieldStyle.resize,
        shadow: fieldStyle.boxShadow,
        outline: fieldStyle.outlineStyle,
        padding: fieldStyle.padding,
        fontSize: fieldStyle.fontSize,
        lineHeight: fieldStyle.lineHeight,
        background: frame.backgroundColor,
        border: frame.borderColor,
        radius: frame.borderRadius,
      };
    });
  }

  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
    await page.locator('.react-flow__node').filter({ hasText: 'IO' }).last().click();
    const io = await readComposer(page.getByPlaceholder('输入文本内容...'));
    expect(io).toMatchObject({ resize: 'none', shadow: 'none', outline: 'none' });
    await page.locator('.react-flow__pane').click({ position: { x: 20, y: 110 } });
    await page.locator('.react-flow__node-ai').last().click();
    const ai = await readComposer(page.locator('.node-text-composer textarea'));
    expect(ai).toEqual(io);
    await page.getByTestId('workflow-toggle-agent').click();
    const arc = await readComposer(page.getByTestId('workflow-agent-panel').getByRole('textbox', { name: '消息' }));
    expect(arc).toEqual(io);
    await page.getByTestId('workflow-toggle-agent').click();
  }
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
