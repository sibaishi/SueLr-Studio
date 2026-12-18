import fs from 'node:fs';
import path from 'node:path';

function isWithinDirectory(targetPath: string, baseDir: string): boolean {
  return targetPath === baseDir || targetPath.startsWith(`${baseDir}${path.sep}`);
}

export function safeResolveWithin(baseDir: string, relativePath: string) {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativePath);
  if (!isWithinDirectory(resolved, normalizedBase)) {
    return null;
  }

  try {
    if (fs.existsSync(resolved) && fs.existsSync(normalizedBase)) {
      const realBase = fs.realpathSync(normalizedBase);
      const realTarget = fs.realpathSync(resolved);
      if (!isWithinDirectory(realTarget, realBase)) {
        return null;
      }
    }
  } catch {
    return null;
  }

  return resolved;
}
