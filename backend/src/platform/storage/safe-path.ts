import fs from 'node:fs';
import path from 'node:path';

function normalizeForComparison(filePath: string): string {
  return process.platform === 'win32' ? filePath.toLowerCase() : filePath;
}

function isWithinDirectory(targetPath: string, baseDir: string): boolean {
  const normalizedTarget = normalizeForComparison(targetPath);
  const normalizedBase = normalizeForComparison(baseDir);
  return normalizedTarget === normalizedBase || normalizedTarget.startsWith(`${normalizedBase}${path.sep}`);
}

function findNearestExistingAncestor(targetPath: string): string | null {
  let current = targetPath;
  while (true) {
    if (fs.existsSync(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function safeResolveWithin(baseDir: string, relativePath: string) {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativePath);
  if (!isWithinDirectory(resolved, normalizedBase)) {
    return null;
  }

  try {
    if (fs.existsSync(normalizedBase)) {
      const realBase = fs.realpathSync(normalizedBase);
      const existingCheckPath = findNearestExistingAncestor(resolved);
      if (existingCheckPath) {
        const realTarget = fs.realpathSync(existingCheckPath);
        if (!isWithinDirectory(realTarget, realBase)) {
          return null;
        }
      }
    }
  } catch {
    return null;
  }

  return resolved;
}
