import dns from 'node:dns/promises';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { setDnsLookupForTesting } from '../../src/platform/security/network-guards.ts';
import { createStorageDir } from './runtime-test.ts';

// Keep unit tests deterministic and isolated from host OS system proxies (macOS/Windows).
process.env.APP_DISABLE_SYSTEM_PROXY_DISCOVERY = '1';

// Each Node test worker gets its own storage before any application imports.
// Tests can still override it with a narrower per-case fixture.
const root = createStorageDir('backend', 'test');
process.env.APP_CONFIG_DIR = root;
process.env.APP_STORAGE_BOOTSTRAP_FILE = join(root, 'config', 'bootstrap.json');
process.env.APP_DISABLE_LEGACY_STORAGE_MIGRATION = '1';
process.once('exit', () => rmSync(root, { recursive: true, force: true }));

const SYNTHETIC_PUBLIC_TEST_HOSTS = new Set([
  'example.com',
  'example.test',
  'api.openai.com',
  'api.ttapi.io',
  'ark.cn-beijing.volces.com',
  'ark.cn-shanghai.volces.com',
  'www.6789api.top',
]);

setDnsLookupForTesting(async (hostname) => {
  const normalized = hostname.trim().toLowerCase();
  if (normalized.endsWith('.invalid')) {
    throw Object.assign(new Error(`ENOTFOUND ${normalized}`), { code: 'ENOTFOUND' });
  }
  if (
    SYNTHETIC_PUBLIC_TEST_HOSTS.has(normalized) ||
    normalized.endsWith('.example.com') ||
    normalized.endsWith('.example.test') ||
    normalized.endsWith('.example')
  ) {
    return ['93.184.216.34'];
  }
  const records = await dns.lookup(normalized, { all: true, verbatim: true });
  return records.map((record) => record.address);
});
