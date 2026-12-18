import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { createStorageDir } from './runtime-test.ts';

// Each Node test worker gets its own storage before any application imports.
// Tests can still override it with a narrower per-case fixture.
const root = createStorageDir('backend', 'test');
process.env.APP_CONFIG_DIR = root;
process.env.APP_STORAGE_BOOTSTRAP_FILE = join(root, 'config', 'bootstrap.json');
process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';
process.once('exit', () => rmSync(root, { recursive: true, force: true }));
