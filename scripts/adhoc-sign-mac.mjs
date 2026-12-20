import { execFileSync } from 'node:child_process';
import path from 'node:path';

/**
 * Ensure unsigned macOS builds have a structurally valid ad-hoc signature so
 * Apple Silicon does not report "app is damaged" due to broken Electron resources.
 * Preserves official signing when CSC_LINK or a valid keychain signature is present.
 */
export default async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  if (process.env.CSC_LINK) return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);

  try {
    execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'ignore' });
    return;
  } catch {
    // Signature missing or invalidated after electron-builder updated bundle metadata/resources.
  }

  console.log(`[afterSign] Applying ad-hoc signature to ${appPath}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
}
