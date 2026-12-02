import { expect, test } from '@playwright/test';

test('real canvas group backgrounds and node frames frost and refract the grid', async ({ page }) => {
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
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  const grid = page.locator('.react-flow > .workflow-grid-dots');
  await expect(grid).toBeVisible();
  // A filtered ancestor is a backdrop root. The grid must be inside it, with the nodes.
  await expect(page.locator('.react-flow[data-glisse-backdrop]')).toHaveCSS('filter', /url/);

  for (const theme of ['light', 'dark']) {
    await page.locator('.workflow-page').evaluate((element, value) => element.setAttribute('data-theme', value), theme);
    // Draw a controlled pattern into the real grid canvas; no project data is modified.
    await grid.evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext('2d')!;
      context.resetTransform();
      for (let x = 0; x < canvas.width; x += 16) {
        context.fillStyle = (x / 16) % 2 ? '#ff0000' : '#0033ff';
        context.fillRect(x, 0, 16, canvas.height);
      }
    });
    for (const variant of ['group', 'card']) {
      const shell = page.locator(`.workflow-node-shell[data-variant="${variant}"]`).first();
      const material = shell.locator(':scope > .ui-glass-backdrop');
      await expect(material).toHaveCSS('backdrop-filter', /blur\(8px\).*url/);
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

      // Identical blur, brightness and saturation: only the lens is removed here.
      const lens = await shell.screenshot({ animations: 'disabled' });
      await material.evaluate((element: HTMLElement) => element.style.setProperty('backdrop-filter', 'blur(8px) brightness(1) saturate(1.5)', 'important'));
      const frost = await shell.screenshot({ animations: 'disabled' });
      expect(lens.equals(frost), `${theme} ${variant} must bend the visible pattern`).toBe(false);
      if (variant === 'group') {
        // Crop away rim, shadows and header so only actual background frosting is measured.
        const box = (await shell.boundingBox())!;
        const clip = { x: box.x + 50, y: box.y + 100, width: 100, height: 100 };
        const blurred = await page.screenshot({ clip });
        await material.evaluate((element: HTMLElement) => element.style.setProperty('backdrop-filter', 'brightness(1) saturate(1.5)', 'important'));
        const unfrosted = await page.screenshot({ clip });
        expect(blurred.equals(unfrosted), `${theme} group must frost pixels inside its face`).toBe(false);
      }
      await material.evaluate((element: HTMLElement) => element.style.removeProperty('backdrop-filter'));
    }
  }
});
