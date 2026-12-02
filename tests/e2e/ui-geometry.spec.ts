import { expect, test } from '@playwright/test';

test('shared contours render in both themes while round controls and dialog focus remain intact', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/?view=studio-components');
  const gallery = page.getByRole('main', { name: '工作室组件库' });
  const card = gallery.locator('.ui-panel-card').first();
  const trigger = gallery.getByRole('button', { name: '打开工作区弹窗' });
  const dialog = gallery.getByRole('dialog', { name: '工作区弹窗演示' });

  for (const label of ['深色', '浅色']) {
    await gallery.getByRole('button', { name: label, exact: true }).click();
    await expect(card).toHaveCSS('corner-shape', /squircle|superellipse\(2\)/);
    await expect(gallery.getByRole('switch', { name: '启用当前配置' })).toHaveCSS('corner-shape', /round|superellipse\(1\)/);
    await page.screenshot({ path: testInfo.outputPath(`gallery-${label}.png`), fullPage: true, animations: 'disabled' });

    // Verify that the contour affects actual pixels, not just a declared token.
    const continuous = await card.screenshot({ animations: 'disabled' });
    await card.evaluate((element: HTMLElement) => element.style.setProperty('corner-shape', 'round'));
    const circular = await card.screenshot({ animations: 'disabled' });
    expect(continuous.equals(circular)).toBe(false);
    await card.evaluate((element: HTMLElement) => element.style.removeProperty('corner-shape'));

    await trigger.click();
    const surface = dialog.locator('.modal-surface');
    const material = surface.locator(':scope > .ui-glass-backdrop');
    await expect(material).toHaveCSS('corner-shape', /squircle|superellipse\(2\)/);
    await expect(material).toHaveCSS('backdrop-filter', /blur\(8px\).*url/);
    const bounds = (await surface.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(1440);
    await page.screenshot({ path: testInfo.outputPath(`dialog-${label}.png`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  }

  // Browsers without corner-shape use the same radii with ordinary round corners.
  await page.evaluate(() => document.documentElement.style.setProperty('--ui-corner-shape', 'round'));
  await expect(card).toHaveCSS('corner-shape', /round|superellipse\(1\)/);
  await trigger.click();
  await expect(dialog.locator('.modal-surface > .ui-glass-backdrop')).toHaveCSS('corner-shape', /round|superellipse\(1\)/);
  await page.keyboard.press('Escape');
});
