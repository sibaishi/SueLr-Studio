import { expect, test } from '@playwright/test';

test('node and group backgrounds are solid and keep their contours in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('suelr_onboarding_dismissed', 'true'));
  await page.reload();
  await page.getByTestId('workflow-import-file').setInputFiles({
    name: 'glass-sampling.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      id: 'glass-sampling', name: '玻璃采样检查', version: 1,
      createdAt: Date.now(), updatedAt: Date.now(),
      nodes: [
        { id: 'glass-group', type: 'group', position: { x: 0, y: 0 }, style: { width: 700, height: 450 }, data: {} },
        { id: 'glass-io', type: 'io', position: { x: 760, y: 0 }, data: {} },
      ],
      edges: [], settings: {},
    })),
  });
  await page.getByRole('dialog', { name: '工作流导入结果' }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: 'glass-sampling，未保存', exact: true }).click();
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  const grid = page.locator('.react-flow > .workflow-grid-dots');
  await expect(grid).toBeVisible();
  await expect(page.locator('.react-flow')).toHaveCSS('filter', 'none');
  await expect(page.locator('[data-glisse-backdrop], feDisplacementMap')).toHaveCount(0);

  const fills = {
    light: { group: 'rgb(236, 238, 243)', card: 'rgba(255, 255, 255, 0.84)' },
    dark: { group: 'rgb(28, 28, 32)', card: 'rgba(20, 23, 33, 0.82)' },
  };
  for (const theme of ['light', 'dark'] as const) {
    await page.locator('.workflow-page').evaluate((element, value) => element.setAttribute('data-theme', value), theme);
    for (const variant of ['group', 'card'] as const) {
      const shell = page.locator(`.workflow-node-shell[data-variant="${variant}"]`).first();
      const material = shell.locator(':scope > .ui-glass-backdrop');
      await expect(material).toHaveCSS('background-color', fills[theme][variant]);
      await expect(material).toHaveCSS('backdrop-filter', /blur\(22px\)/);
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
