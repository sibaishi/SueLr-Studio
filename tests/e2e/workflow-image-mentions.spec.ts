import { expect, type Page, test } from '@playwright/test';

const [red, blue] = ['red', 'blue'].map(
  (color) =>
    `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="${color}"/></svg>`)}`,
);

async function openEditor(
  page: Page,
  legacy: boolean,
  count = 2,
  secondSource = false,
  mixed?: 'chat' | 'audio' | 'video',
) {
  const files = Array.from({ length: count }, (_, i) => (i % 2 ? blue : red));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('suelr_onboarding_dismissed', 'true'));
  await page.goto('/');
  await expect(page.locator('.splash-overlay')).toBeHidden();
  await page.getByTestId('workflow-import-file').setInputFiles({
    name: 'mentions.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        id: 'mentions',
        name: '图片引用',
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        nodes: [
          {
            id: 'source',
            type: 'io',
            position: { x: 0, y: 0 },
            data: {
              content: mixed ? [red, 'data:video/mp4;base64,YQ==', 'data:audio/mpeg;base64,YQ=='] : files,
              ...(mixed
                ? {
                    label: '产品说明',
                    text: '蓝色无线耳机',
                    _fileKinds: ['image', 'video', 'audio'],
                    _fileIds: [101, 102, 103],
                    _fileNames: ['正面图.png', '展示.mp4', '配乐.mp3'],
                  }
                : legacy
                  ? {}
                  : { _fileIds: files.map((_, i) => 101 + i), _fileKinds: files.map(() => 'image') }),
            },
          },
          ...(secondSource
            ? [
                {
                  id: 'other',
                  type: 'io',
                  position: { x: 0, y: 350 },
                  data: { content: [blue], _fileIds: [201], _fileKinds: ['image'] },
                },
              ]
            : []),
          {
            id: 'generate',
            type: 'ai',
            position: { x: 550, y: 0 },
            data: mixed
              ? {
                  mode: mixed,
                  model: mixed === 'video' ? 'seedance-2.5' : `demo-${mixed}`,
                  systemPrompt: '',
                  prompt: '',
                }
              : { mode: legacy ? 'video' : 'image', model: legacy ? 'seedance-2.5' : 'seedream-5.5', prompt: '' },
          },
        ],
        edges: [
          { id: 'link', source: 'source', sourceHandle: 'result', target: 'generate', targetHandle: 'input' },
          ...(secondSource
            ? [{ id: 'second', source: 'other', sourceHandle: 'result', target: 'generate', targetHandle: 'input' }]
            : []),
        ],
        settings: {},
      }),
    ),
  });
  await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: 'mentions，未保存', exact: true }).click();
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  const ai = page.locator('.react-flow__node-ai');
  await ai.click();
  const input = page.getByRole('textbox', {
    name: mixed === 'chat' ? '系统提示词' : mixed === 'audio' ? '合成文本' : '生成提示词',
  });
  const tags = input.locator('[data-image-id]');
  await input.click();

  return { ai, input, tags };
}

test('allows double digit references, multiline paste, and keyboard editing in the middle of a prompt', async ({
  page,
}) => {
  const { input, tags } = await openEditor(page, false, 10);
  await input.pressSequentially('@image10');
  await expect(tags.first()).toHaveAttribute('data-image-id', 'link/f110');
  await input.press('Enter');
  await input.evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', '参考@image2\r\n结束');
    data.setData('text/html', '<b>忽略 HTML</b>');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(tags).toHaveCount(2);
  expect(await input.textContent()).toEqual('@image10\n参考@image2\n结束');
  await input.press('Home');
  await page.keyboard.insertText('＠');
  await expect(page.getByRole('option')).toHaveCount(10);
  await input.press('Tab');
  expect(await input.textContent()).toEqual('@image10\n参考@image2\n@image1结束');
  await input.press('Backspace');
  expect(await input.textContent()).toEqual('@image10\n参考@image2\n结束');
});

for (const legacy of [false, true]) {
  test(`select, preview, replace, repeat and reorder bound images (legacy IO: ${legacy})`, async ({
    page,
  }, testInfo) => {
    const { ai, input, tags } = await openEditor(page, legacy);
    await page.keyboard.insertText('保留@');
    await expect(page.getByRole('option')).toHaveCount(2);
    const shell = page.locator('.workflow-style-panel-shell');
    const box = await shell.boundingBox();
    if (box) {
      await page.screenshot({
        path: testInfo.outputPath('image-picker.png'),
        clip: { x: box.x - 8, y: box.y - 122, width: box.width + 16, height: box.height + 130 },
      });
    }
    await input.press('ArrowDown');
    await input.press('Enter');
    await expect(tags.first()).toHaveText('@image2');
    await page.keyboard.insertText('的构图，参考');
    await page.getByRole('button', { name: '插入 @image1' }).click();
    await expect(input).toHaveText('保留@image2的构图，参考@image1');
    await shell.screenshot({ path: testInfo.outputPath('image-references.png') });
    await tags.first().hover();
    await expect(page.getByAltText('参考图预览')).toHaveAttribute('src', blue);
    await tags.first().click();
    await page.getByRole('option').first().click();
    await expect(input).toHaveText('保留@image1的构图，参考@image1');
    await input.press('End');
    await input.press('Backspace');
    await expect(tags).toHaveCount(1);
    await page.keyboard.insertText('@image2');
    await expect(tags).toHaveCount(2);
    await page.keyboard.insertText('2个人');
    await expect(input).toHaveText('保留@image1的构图，参考@image22个人');
    await expect(tags.last()).toHaveText('@image2');
    await input.press('Control+z');
    await expect(input).toHaveText('保留@image1的构图，参考@image2');
    const source = page.locator('.react-flow__node[data-id="source"]');
    const thumbs = source.locator('.workflow-io-thumbnail img');
    await thumbs.first().dragTo(thumbs.nth(1));
    await expect(thumbs.first()).toHaveAttribute('src', blue);
    await ai.click();
    await expect(input).toHaveText('保留@image2的构图，参考@image1');
    await expect(tags.first().locator('img')).toHaveAttribute('src', red);
    await thumbs.first().hover();
    await source.getByRole('button', { name: '移除图片 1' }).click();
    await ai.click();
    await expect(tags.last()).toHaveAttribute('data-invalid', 'true');
    await expect(tags.first()).toHaveText('@image1');
  });
}

test('attachment thumbnail click inserts at the caret and dragging reorders source groups', async ({ page }) => {
  const { input, tags } = await openEditor(page, false, 1, true);
  await page.keyboard.insertText('保留构图');
  await input.press('ArrowLeft');
  await input.press('ArrowLeft');
  await page.keyboard.insertText('@');
  const first = page.getByRole('button', { name: '插入 @image1' });
  const second = page.getByRole('button', { name: '插入 @image2' });
  await first.click();
  await expect(input).toHaveText('保留@image1构图');
  await first.dragTo(second);
  await expect(input).toHaveText('保留@image2构图');
  await expect(tags.first().locator('img')).toHaveAttribute('src', red);
});

test('system prompt selects text by name, previews the source and accepts image attachments', async ({ page }) => {
  const { input } = await openEditor(page, false, 1, false, 'chat');
  await page.keyboard.insertText('检查＠');
  const options = page.getByRole('option');
  await expect(options).toHaveCount(2);
  await expect(options.first()).toContainText('蓝色无线耳机');
  await page.keyboard.insertText('产品说明');
  await expect(options.first()).toContainText('@text1');
  await input.press('Tab');
  const text = input.locator('[data-reference-id="link/text"]');
  await expect(text).toHaveText('@text1');
  await text.hover();
  await expect(page.locator('.image-prompt-preview')).toContainText('蓝色无线耳机');
  await page.getByRole('button', { name: '插入 @image1' }).click();
  await expect(input).toHaveText('检查@text1@image1');
  await input.press('Backspace');
  await expect(input).toHaveText('检查@text1');
  await input.press('Control+z');
  await expect(input).toHaveText('检查@text1@image1');
});

test('video prompts mix text, image, video and audio without losing file identity', async ({ page }, testInfo) => {
  const { input } = await openEditor(page, false, 1, false, 'video');
  await page.keyboard.insertText('参考@');
  await expect(page.getByRole('option')).toHaveCount(4);
  await page.screenshot({ path: testInfo.outputPath('mixed-picker.png') });
  await page.getByRole('option').filter({ hasText: '@video1' }).click();
  await page.keyboard.insertText('，配合');
  await page.getByRole('button', { name: '插入 @audio1' }).click();
  await page.keyboard.insertText('，展示@text1和@image1');
  await expect(input).toHaveText('参考@video1，配合@audio1，展示@text1和@image1');
  await expect(input.locator('[data-reference-id]')).toHaveCount(4);
  const video = input.locator('[data-reference-id="link/f102"]');
  await video.hover();
  await expect(page.getByLabel('参考视频预览', { exact: true })).toBeVisible();
  await input.locator('[data-reference-id="link/f103"]').hover();
  await expect(page.getByLabel('参考音频试听', { exact: true })).toBeVisible();
  await video.click();
  await page.getByRole('option').filter({ hasText: '@text1' }).click();
  await expect(input).toHaveText('参考@text1，配合@audio1，展示@text1和@image1');
});

test('speech editor only offers text and displays dangling references', async ({ page }) => {
  const { input } = await openEditor(page, false, 1, false, 'audio');
  await page.keyboard.insertText('播报@');
  await expect(page.getByRole('option')).toHaveCount(1);
  await input.press('Enter');
  await expect(input).toHaveText('播报@text1');
  await page.keyboard.insertText('和@audio1');
  await expect(input.locator('[data-invalid]')).toHaveText('@audio1');
  await input.press('Backspace');
  await expect(input).toHaveText('播报@text1和');
});
