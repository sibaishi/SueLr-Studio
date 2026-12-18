import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const platformDir = path.resolve(__dirname, '../src/platform');

function collectTsFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTsFiles(fullPath, acc);
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      acc.push(fullPath);
    }
  }
  return acc;
}

test('backend platform layer does not import from engine layer', () => {
  const files = collectTsFiles(platformDir);
  assert.ok(files.length > 0, 'expected platform TypeScript files');

  const violations: string[] = [];
  const importPattern = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g;

  for (const filePath of files) {
    const source = fs.readFileSync(filePath, 'utf8');
    for (const match of source.matchAll(importPattern)) {
      const specifier = match[1] || '';
      if (/(?:^|\/)engine(?:\/|$)/.test(specifier)) {
        violations.push(`${path.relative(platformDir, filePath)} -> ${specifier}`);
      }
    }
  }

  assert.deepEqual(violations, [], `platform layer must not depend on engine layer: ${violations.join(', ')}`);
});

test('backend source contains no DynamicValue aliases or noExplicitAny suppressions', () => {
  const backendSrcDir = path.resolve(__dirname, '../src');
  const files = collectTsFiles(backendSrcDir);
  assert.ok(files.length > 0, 'expected backend TypeScript files');

  const violations: string[] = [];
  for (const filePath of files) {
    const source = fs.readFileSync(filePath, 'utf8');
    if (/\bDynamicValue\b|noExplicitAny/.test(source)) {
      violations.push(path.relative(backendSrcDir, filePath));
    }
  }

  assert.deepEqual(violations, [], `backend/src must not reintroduce DynamicValue or noExplicitAny: ${violations.join(', ')}`);
});
