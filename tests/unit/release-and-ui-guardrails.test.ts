import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function readText(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

function readCssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? '';
}

describe('Release packaging and UI surface guardrails', () => {
  it('keeps macOS ad-hoc afterSign hook, Linux deb maintainer email, and sharp asarUnpack rules configured', () => {
    const pkg = JSON.parse(readText('package.json')) as {
      build?: {
        afterSign?: string;
        asarUnpack?: string[];
        linux?: { maintainer?: string };
      };
    };

    expect(pkg.build?.afterSign).toBe('scripts/adhoc-sign-mac.mjs');
    expect(existsSync(resolve(process.cwd(), 'scripts/adhoc-sign-mac.mjs'))).toBe(true);
    expect(pkg.build?.linux?.maintainer).toMatch(/<[^>\s]+@[^>\s]+>/);
    expect(pkg.build?.asarUnpack).toEqual(
      expect.arrayContaining(['backend/node_modules/sharp/**/*', 'backend/node_modules/@img/**/*']),
    );
  });

  it('keeps release workflow macOS architectures isolated and verifies native sharp runtimes', () => {
    const releaseWorkflow = readText('.github/workflows/release.yml');

    expect(releaseWorkflow).toContain('--mac dmg zip --arm64 --publish never');
    expect(releaseWorkflow).toContain('--mac dmg zip --x64 --publish never');
    expect(releaseWorkflow).toContain('release/*-arm64.zip');
    expect(releaseWorkflow).toContain('release/*-x64.zip');
    expect(releaseWorkflow).toContain('sharp-darwin-arm64');
    expect(releaseWorkflow).toContain('sharp-darwin-x64');
    expect(releaseWorkflow).toContain('sharp-win32-x64');
    expect(releaseWorkflow).toContain('sharp-linux-x64');
    expect(releaseWorkflow).toContain('SHA256SUMS.txt');
  });

  it('keeps GlassHost panel containers non-scrolling so .ui-glass-backdrop never clips on scroll', () => {
    const cases = [
      { file: 'src/features/settings/components/settings-panel.css', selector: '.settings-panel__main' },
      { file: 'src/domains/workflow/components/asset-library.css', selector: '.asset-library__sidebar' },
      { file: 'src/domains/workflow/styles/modals-library.css', selector: '.workflow-library-modal__content' },
    ];

    for (const { file, selector } of cases) {
      const block = readCssBlock(readText(file), selector);
      expect(block, `${file} should define ${selector}`).not.toBe('');
      expect(block, `${selector} in ${file} must clip overflow on host`).toMatch(/overflow\s*:\s*hidden\s*;/);
      expect(block, `${selector} in ${file} must scroll in an inner container, not on GlassHost`).not.toMatch(
        /overflow(?:-y)?\s*:\s*(?:auto|scroll)\s*;/,
      );
    }
  });
});
