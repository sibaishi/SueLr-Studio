import { expect, test, type Locator, type Page } from '@playwright/test';

const image = (color: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="${color}"/></svg>`)}`;

const red = image('red');
const blue = image('blue');
const green = image('green');
const yellow = image('yellow');

async function expectStoredSvg(thumbnail: Locator, original: string) {
  await expect(thumbnail).toHaveAttribute('src', /^\/api\/files\/[^/]+\.svg$/);
  const url = await thumbnail.getAttribute('src');
  if (!url) throw new Error('未找到已保存的图片地址');
  const response = await thumbnail.page().request.get(url);
  await expect(response).toBeOK();
  expect(await response.text()).toBe(decodeURIComponent(original.split(',')[1]));
}

async function openWorkflow(page: Page, { withOutput = false, withTargets = false } = {}) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('suelr_onboarding_dismissed', 'true'));
  await page.goto('/');
  await page.getByTestId('workflow-import-file').setInputFiles({
    name: 'io-images.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        id: 'io-images',
        name: 'IO 图片',
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        nodes: [
          {
            id: 'source',
            type: 'io',
            position: { x: 0, y: 0 },
            data: {
              text: withOutput ? '保留文字' : '',
              content: withOutput ? [red, blue, green] : [red, '保留文字', blue, green],
              ...(withOutput ? { _fileIds: [101, 102, 103], _fileKinds: ['image', 'image', 'image'] } : {}),
            },
          },
          ...(withOutput ? [{ id: 'output', type: 'io', position: { x: 550, y: 0 }, data: {} }] : []),
          ...(withTargets
            ? [
                {
                  id: 'target',
                  type: 'io',
                  position: { x: 0, y: 370 },
                  data: { text: '目标文本', content: [yellow, green] },
                },
                { id: 'empty', type: 'io', position: { x: 550, y: 370 }, data: {} },
                { id: 'locked', type: 'io', position: { x: 1080, y: 370 }, data: { locked: true } },
              ]
            : []),
        ],
        edges: withOutput
          ? [{ id: 'connection', source: 'source', sourceHandle: 'result', target: 'output', targetHandle: 'input' }]
          : [],
        settings: {},
      }),
    ),
  });
  await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: 'io-images，未保存', exact: true }).click();
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
}

test('reorders, removes and moves an existing IO image directly from the node card', async ({ page }) => {
  await openWorkflow(page);
  const source = page.locator('.react-flow__node[data-id="source"]');
  const thumbs = source.locator('.workflow-io-thumbnail img');
  await expect(thumbs).toHaveCount(3);

  // Keep the style panel open to catch metadata getting out of sync after card edits.
  await source.getByText('保留文字').click();
  await expect(page.getByLabel('IO 输入内容')).toBeVisible();
  await thumbs.nth(0).dragTo(thumbs.nth(1));
  await expect(thumbs.nth(0)).toHaveAttribute('src', blue);
  await expect(thumbs.nth(1)).toHaveAttribute('src', red);

  await thumbs.nth(2).hover();
  await source.getByRole('button', { name: '移除图片 3' }).click();
  await expect(thumbs).toHaveCount(2);

  await thumbs.nth(0).dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 220, y: 160 } });
  const moved = page.locator('.react-flow__node-io:not([data-id="source"])');
  await expect(moved.locator('.workflow-io-single-image img, .workflow-io-thumbnail img')).toHaveAttribute('src', blue);
  await expect(thumbs).toHaveCount(1);
  await expect(thumbs.first()).toHaveAttribute('src', red);
  await expect(source.getByText('保留文字')).toBeVisible();
});

test('dragging a linked IO image onto the canvas keeps the original link', async ({ page }) => {
  await openWorkflow(page, { withOutput: true });
  const output = page.locator('.react-flow__node[data-id="output"]');
  const image = output.locator('.workflow-io-thumbnail img').first();
  await expect(image).toHaveAttribute('src', red);
  await image.dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 220, y: 160 } });
  const copied = page.locator('.react-flow__node-io:not([data-id="source"]):not([data-id="output"])');
  await expectStoredSvg(copied.locator('.workflow-io-single-image img, .workflow-io-thumbnail img'), red);
  await expect(image).toHaveAttribute('src', red);
  await expect(page.locator('.react-flow__edge[data-id="connection"]')).toHaveCount(1);
});

test('moves IO images into populated and empty IO nodes and rejects locked targets', async ({ page }) => {
  await openWorkflow(page, { withTargets: true });
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const sourceImages = node('source').locator('.workflow-io-thumbnail img');
  const targetImages = node('target').locator('.workflow-io-thumbnail img');
  await node('target').getByText('目标文本').click();
  await expect(page.getByLabel('IO 输入内容')).toHaveValue('目标文本');

  await sourceImages.first().dragTo(targetImages.first());
  await expect(targetImages).toHaveCount(3);
  await expect(targetImages.nth(0)).toHaveAttribute('src', red);
  await expect(targetImages.nth(1)).toHaveAttribute('src', yellow);
  await expect(sourceImages.first()).toHaveAttribute('src', blue);

  await sourceImages.first().dragTo(node('target').getByText('目标文本'));
  await expect(targetImages).toHaveCount(4);
  await expect(targetImages.last()).toHaveAttribute('src', blue);
  await expect(sourceImages).toHaveCount(1);
  await node('target').getByText('目标文本').waitFor();

  await sourceImages.first().dragTo(node('locked').getByText('待输入'));
  await expect(sourceImages).toHaveCount(1);
  await expect(node('locked').locator('.workflow-io-thumbnail img')).toHaveCount(0);

  await sourceImages.first().dragTo(node('empty').getByText('待输入'));
  await expect(node('empty').locator('.workflow-io-single-image img, .workflow-io-thumbnail img')).toHaveAttribute(
    'src',
    green,
  );
  await expect(sourceImages).toHaveCount(0);
  await expect(node('source').getByText('保留文字')).toBeVisible();
  await expect(page.locator('.react-flow__node-io')).toHaveCount(4);
});

test('copies a linked IO preview into another IO without changing the original connection', async ({ page }) => {
  await openWorkflow(page, { withOutput: true, withTargets: true });
  const source = page.locator('.react-flow__node[data-id="source"] .workflow-io-thumbnail img');
  const output = page.locator('.react-flow__node[data-id="output"] .workflow-io-thumbnail img');
  const target = page.locator('.react-flow__node[data-id="target"] .workflow-io-thumbnail img');

  await source.first().dragTo(output.first());
  await expect(source).toHaveCount(3);
  await expect(output).toHaveCount(3);

  await output.first().dragTo(target.first());
  await expect(target).toHaveCount(3);
  await expectStoredSvg(target.first(), red);
  await expect(output.first()).toHaveAttribute('src', red);
  await expect(source).toHaveCount(3);
  await expect(output).toHaveCount(3);
  await expect(page.locator('.react-flow__edge[data-id="connection"]')).toHaveCount(1);
});

test('an upload that finishes after its image is moved updates the new IO node', async ({ page }) => {
  await openWorkflow(page);
  let finishUpload = () => {};
  const uploadPending = new Promise<void>((resolve) => {
    finishUpload = resolve;
  });
  await page.route('**/api/files/upload', async (route) => {
    await uploadPending;
    await route.fulfill({ json: { success: true, data: { url: green, fileName: 'green.svg' } } });
  });
  const uploadStarted = page.waitForRequest('**/api/files/upload');
  const dataTransfer = await page.evaluateHandle((src) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([decodeURIComponent(src.split(',')[1])], 'green.svg', { type: 'image/svg+xml' }));
    return transfer;
  }, green);
  const pane = page.locator('.react-flow__pane');
  await pane.dispatchEvent('drop', { dataTransfer, clientX: 280, clientY: 270 });
  await uploadStarted;
  const added = page.locator('.react-flow__node-io:not([data-id="source"])');
  const firstId = await added.getAttribute('data-id');
  const pending = added.locator('.workflow-io-single-image img, .workflow-io-thumbnail img');
  await expect(pending).toHaveAttribute('src', /^blob:/);

  await pending.dragTo(pane, { targetPosition: { x: 1050, y: 170 } });
  const moved = page.locator(`.react-flow__node-io:not([data-id="source"]):not([data-id="${firstId}"])`);
  await expect(moved.locator('.workflow-io-single-image img, .workflow-io-thumbnail img')).toHaveAttribute(
    'src',
    /^blob:/,
  );
  await expect(page.locator(`.react-flow__node[data-id="${firstId}"]`).getByText('待输入')).toBeVisible();

  finishUpload();
  await expect(moved.locator('.workflow-io-single-image img, .workflow-io-thumbnail img')).toHaveAttribute(
    'src',
    green,
  );
});
