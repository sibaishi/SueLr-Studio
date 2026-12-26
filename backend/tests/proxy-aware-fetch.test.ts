// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  configureOutboundProxy,
  readMacSystemProxySettings,
  readWindowsInternetSettings,
  resolveProxyStrategy,
  selectWindowsProxyServer,
} from '../src/platform/http/proxy-aware-fetch.ts';

test('selectWindowsProxyServer picks https entry from registry proxy list', () => {
  const proxyUrl = selectWindowsProxyServer('http=127.0.0.1:7890;https=127.0.0.1:7897', 'https:');
  assert.equal(proxyUrl, 'http://127.0.0.1:7897');
});

test('readWindowsInternetSettings parses registry output', () => {
  const sample = `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ       127.0.0.1:7897
    ProxyOverride  REG_SZ       *.local;<local>
`;
  const settings = readWindowsInternetSettings(() => sample);
  assert.deepEqual(settings, {
    enabled: true,
    proxyServer: '127.0.0.1:7897',
    proxyOverride: '*.local;<local>',
    autoConfigUrl: '',
  });
});

test('resolveProxyStrategy prefers explicit environment proxy', () => {
  configureOutboundProxy({ mode: 'system' });
  const strategy = resolveProxyStrategy(
    'https://api.example.com/v1/models',
    { HTTPS_PROXY: 'http://127.0.0.1:8888' },
    'win32',
  );
  assert.equal(strategy.mode, 'env');
  assert.equal(strategy.proxyUrl, 'http://127.0.0.1:8888');
});

test('resolveProxyStrategy uses app custom proxy before environment proxy', () => {
  configureOutboundProxy({
    mode: 'custom',
    httpProxy: '127.0.0.1:7890',
    httpsProxy: 'http://127.0.0.1:7897',
  });

  const strategy = resolveProxyStrategy(
    'https://api.example.com/v1/models',
    { HTTPS_PROXY: 'http://127.0.0.1:8888' },
    'win32',
  );

  assert.equal(strategy.mode, 'app-custom');
  assert.equal(strategy.proxySource, 'app-settings');
  assert.equal(strategy.proxyUrl, 'http://127.0.0.1:7897');
  configureOutboundProxy({ mode: 'system' });
});

test('resolveProxyStrategy bypasses custom proxy for noProxy matches', () => {
  configureOutboundProxy({
    mode: 'custom',
    httpsProxy: 'http://127.0.0.1:7897',
    noProxy: 'api.internal,*.local;<local>',
  });

  const exact = resolveProxyStrategy('https://api.internal/v1/models');
  const wildcard = resolveProxyStrategy('https://service.local/v1/models');
  const local = resolveProxyStrategy('https://intranet/v1/models');

  assert.equal(exact.proxySource, 'app-no-proxy');
  assert.equal(wildcard.proxySource, 'app-no-proxy');
  assert.equal(local.proxySource, 'app-no-proxy');
  configureOutboundProxy({ mode: 'system' });
});

test('resolveProxyStrategy direct mode disables environment and system proxy', () => {
  configureOutboundProxy({ mode: 'direct' });
  const strategy = resolveProxyStrategy(
    'https://api.example.com/v1/models',
    { HTTPS_PROXY: 'http://127.0.0.1:8888' },
    'win32',
  );

  assert.equal(strategy.mode, 'direct');
  assert.equal(strategy.proxySource, 'app-direct');
  assert.equal(strategy.proxyUrl, '');
  configureOutboundProxy({ mode: 'system' });
});

test('readMacSystemProxySettings parses scutil --proxy output with ExceptionsList', () => {
  const sample = `
<dictionary> {
  ExceptionsList : <array> {
    0 : 127.0.0.1
    1 : 192.168.0.0/16
    2 : 10.0.0.0/8
    3 : localhost
    4 : *.local
    5 : <local>
  }
  HTTPEnable : 1
  HTTPPort : 7897
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7897
  HTTPSProxy : 127.0.0.1
}
`;
  const settings = readMacSystemProxySettings(() => sample);
  assert.deepEqual(settings, {
    httpProxy: 'http://127.0.0.1:7897',
    httpsProxy: 'http://127.0.0.1:7897',
    exceptions: ['127.0.0.1', '192.168.0.0/16', '10.0.0.0/8', 'localhost', '*.local', '<local>'],
  });
});

test('resolveProxyStrategy applies macOS system proxy for external hosts and bypasses ExceptionsList', () => {
  configureOutboundProxy({ mode: 'system' });
  const macSettings = {
    httpProxy: 'http://127.0.0.1:7897',
    httpsProxy: 'http://127.0.0.1:7897',
    exceptions: ['127.0.0.1', '192.168.0.0/16', '10.0.0.0/8', 'localhost', '*.local', '<local>'],
  };

  const remote = resolveProxyStrategy('https://api.openai.com/v1/models', {}, 'darwin', macSettings);
  assert.equal(remote.mode, 'macos-system');
  assert.equal(remote.proxySource, 'macos-system');
  assert.equal(remote.proxyUrl, 'http://127.0.0.1:7897');

  const loopback = resolveProxyStrategy('http://127.0.0.1:11434/v1/models', {}, 'darwin', macSettings);
  assert.equal(loopback.mode, 'direct');
  assert.equal(loopback.proxySource, 'macos-no-proxy');

  const lan = resolveProxyStrategy('http://192.168.1.25:8000/v1/models', {}, 'darwin', macSettings);
  assert.equal(lan.mode, 'direct');
  assert.equal(lan.proxySource, 'macos-no-proxy');

  const localDomain = resolveProxyStrategy('http://studio.local/v1/models', {}, 'darwin', macSettings);
  assert.equal(localDomain.mode, 'direct');
  assert.equal(localDomain.proxySource, 'macos-no-proxy');
});
