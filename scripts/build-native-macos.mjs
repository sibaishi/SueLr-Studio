import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();
const readJSON = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const packagePath = 'native/macos';
const name = 'SueLr Studio for Mac';
const runtimeFiles = [
  'backend/package.json',
  'backend/server.ts',
  'backend/src',
  'src/shared/workflow',
  'src/shared/types/generation.ts',
];

function standaloneNode() {
  const nvm = path.join(process.env.NVM_DIR || path.join(os.homedir(), '.nvm'), 'versions/node');
  const versions = fs.existsSync(nvm)
    ? fs.readdirSync(nvm).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    : [];
  const candidates = process.env.SUELR_NODE_BINARY
    ? [process.env.SUELR_NODE_BINARY]
    : [process.execPath, ...versions.filter((v) => v.startsWith('v22.')).map((v) => path.join(nvm, v, 'bin/node'))];
  for (const binary of candidates) {
    const file = fs.realpathSync(binary);
    const deps = run('otool', ['-L', file]).split('\n').slice(1);
    if (deps.some((line) => !/^\s+\/(usr\/lib|System\/Library)\//.test(line))) continue;
    const [major, minor, arch] = run(file, [
      '-p',
      'process.versions.node.split(".").slice(0,2).concat(process.arch).join(" ")',
    ]).split(' ');
    const license = path.resolve(path.dirname(file), '../LICENSE');
    if (major === '22' && Number(minor) >= 12 && arch === process.arch && fs.existsSync(license))
      return { file, license };
  }
  throw new Error('请用 SUELR_NODE_BINARY 指定同架构、带 LICENSE 的独立 Node 22.12+ 发行版。');
}

export function buildNativeApp(output) {
  assert.equal(process.platform, 'darwin');
  const { version } = readJSON('package.json');
  assert.equal(version, readJSON('backend/package.json').version);
  const node = standaloneNode();
  const args = ['build', '--package-path', packagePath, '-c', 'release', '--product', 'SueLrStudio'];
  execFileSync('swift', args, { stdio: 'inherit' });
  const bin = run('swift', [...args, '--show-bin-path']);
  const app = path.join(output, name + '.app');
  const contents = path.join(app, 'Contents');
  const resources = path.join(contents, 'Resources');
  const engine = path.join(resources, 'engine');
  fs.mkdirSync(output, { recursive: true });
  fs.mkdirSync(app);
  function copy(source, target) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(source, target, {
      recursive: true,
      filter: (file) => {
        assert(!fs.lstatSync(file).isSymbolicLink(), '原生包禁止外部链接 ' + file);
        return true;
      },
    });
  }
  copy(path.join(bin, 'SueLrStudio'), path.join(contents, 'MacOS/SueLrStudio'));
  copy(node.file, path.join(contents, 'Helpers/node'));
  copy(node.license, path.join(resources, 'Node-LICENSE'));
  copy('build/icon.icns', path.join(resources, 'AppIcon.icns'));
  for (const file of runtimeFiles) copy(file, path.join(engine, file));
  // Keep JS workflow modules in an explicit ESM package, independent of the source tree.
  fs.writeFileSync(path.join(engine, 'package.json'), JSON.stringify({ type: 'module', version }));
  const deps = run('npm', ['ls', '--prefix', 'backend', '--all', '--omit=dev', '--parseable']).split('\n').slice(1);
  for (const dir of deps) {
    const relative = path.relative(process.cwd(), dir);
    assert(relative.startsWith('backend/node_modules/'));
    if (!fs.existsSync(path.join(engine, relative))) copy(dir, path.join(engine, relative));
  }
  const info = {
    CFBundleIdentifier: 'com.suelr.studio.macos',
    CFBundleName: name,
    CFBundleExecutable: 'SueLrStudio',
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
    CFBundleIconFile: 'AppIcon.icns',
    CFBundlePackageType: 'APPL',
    CFBundleDevelopmentRegion: 'zh-Hans',
    LSMinimumSystemVersion: '14.0',
  };
  const plist = path.join(contents, 'Info.plist');
  fs.writeFileSync(plist, JSON.stringify(info));
  run('plutil', ['-convert', 'xml1', plist]);
  const sign = (file) => run('codesign', ['--force', '--sign', '-', '--timestamp=none', file]);
  for (const file of fs.readdirSync(engine, { recursive: true })) {
    if (/\.(node|dylib)$/.test(file)) sign(path.join(engine, file));
  }
  sign(path.join(contents, 'Helpers/node'));
  sign(app);
  run('codesign', ['--verify', '--deep', '--strict', app]);
  return app;
}

if (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suelr-build-'));
  console.log(buildNativeApp(dir));
}
