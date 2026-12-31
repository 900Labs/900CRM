import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { updaterInstallers } from './release-updater.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const scriptPath = 'scripts/release-updater.mjs';
const configPath = 'apps/desktop/src-tauri/tauri.conf.json';
const signer = path.join(repoRoot, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const version = '0.9.0';
const installers = {
  'windows-x86_64-msi': '900CRM_0.9.0_x64_en-US.msi',
  'windows-x86_64-nsis': '900CRM_0.9.0_x64-setup.exe',
  'linux-x86_64-deb': '900CRM_0.9.0_amd64.deb',
  'linux-x86_64-appimage': '900CRM_0.9.0_amd64.AppImage'
};

test('updater filenames are specific to their packaging format and version', () => {
  assert.deepEqual(updaterInstallers(version), installers);
  assert.equal(updaterInstallers('1.0.0-rc.2')['linux-x86_64-deb'], '900CRM_1.0.0-rc.2_amd64.deb');
  for (const invalid of ['v0.9.0', '0.9.0-01', '0.9.0\n', '0.9.0/../x']) {
    assert.throws(() => updaterInstallers(invalid), /canonical semantic version/);
  }
});

test('updater release CLI verifies generated Tauri signatures before writing or checking a feed', async (context) => {
  const { root, testRepo, artifacts, packages } = createFixture(context);
  const out = path.join(root, 'staged feed', 'latest.json');
  const args = ['--artifact-root', artifacts, '--release-version', version];
  const run = (...options) => invokeUpdater(testRepo, ...args, ...options);
  await context.test('writes exactly four format-specific entries and verifies them', () => {
    assertPassed(run('--out', out));
    const manifest = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(manifest.version, version);
    assert.deepEqual(Object.keys(manifest.platforms), Object.keys(installers));
    for (const [target, filename] of Object.entries(installers)) {
      assert.deepEqual(manifest.platforms[target], {
        signature: readFileSync(packages[filename].signature, 'utf8'),
        url: `https://github.com/900Labs/900CRM/releases/download/v${version}/${filename}`
      });
    }
    assertPassed(run('--verify', out));
  });
  const feed = readFileSync(out, 'utf8');

  await context.test('rejects a manifest that points to a different installer format', () => {
    const changed = path.join(root, 'changed.json');
    const manifest = JSON.parse(feed);
    manifest.platforms['windows-x86_64-msi'].url = manifest.platforms['windows-x86_64-nsis'].url;
    writeFileSync(changed, JSON.stringify(manifest, null, 2) + '\n');
    assertFailed(run('--verify', changed), /does not match the verified installers/);
  });

  await context.test('rejects changed package bytes in both modes and preserves a staged feed', () => {
    const { installer } = packages[installers['linux-x86_64-appimage']];
    const original = readFileSync(installer);
    try {
      writeFileSync(installer, Buffer.concat([original, Buffer.from('tampered')]));
      assertFailed(run('--out', out), /signature verification failed for 900CRM_0\.9\.0_amd64\.AppImage/);
      assertFailed(run('--verify', out), /signature verification failed for 900CRM_0\.9\.0_amd64\.AppImage/);
      assert.equal(readFileSync(out, 'utf8'), feed);
    } finally {
      writeFileSync(installer, original);
    }
  });

  await context.test('rejects both a swapped signature and malformed Minisign data', () => {
    const msi = packages[installers['windows-x86_64-msi']].signature;
    const nsis = packages[installers['windows-x86_64-nsis']].signature;
    const original = readFileSync(msi);
    try {
      for (const replacement of [readFileSync(nsis), Buffer.from('invalid!')]) {
        writeFileSync(msi, replacement);
        assertFailed(run('--out', out), /signature verification failed for 900CRM_0\.9\.0_x64_en-US\.msi/);
      }
    } finally {
      writeFileSync(msi, original);
    }
  });

  await context.test('rejects missing and ambiguous installer or sidecar basenames', () => {
    const deb = packages[installers['linux-x86_64-deb']];
    const signature = readFileSync(deb.signature);
    rmSync(deb.signature);
    try {
      assertFailed(run('--verify', out), /Missing updater artifacts: 900CRM_0\.9\.0_amd64\.deb\.sig/);
    } finally {
      writeFileSync(deb.signature, signature);
    }

    for (const original of [deb.installer, deb.signature]) {
      const duplicate = path.join(artifacts, path.basename(original));
      copyFileSync(original, duplicate);
      try {
        assertFailed(run('--verify', out), /Duplicate updater artifact: 900CRM_0\.9\.0_amd64\.deb/);
      } finally {
        rmSync(duplicate);
      }
    }
  });

  await context.test('the source-pinned CLI rejects the ephemeral test key', () => {
    const productionCli = invokeUpdater(repoRoot, ...args, '--verify', out);
    assertFailed(productionCli, /signature verification failed for 900CRM_0\.9\.0_x64_en-US\.msi/);
    assertFailed(invokeUpdater(repoRoot, ...args, '--verify', out, '--public-key', 'override'), /unknown option/i);
  });
});

function createFixture(context) {
  const root = mkdtempSync(path.join(os.tmpdir(), '900crm-updater-fixture-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const testRepo = path.join(root, 'test repo');
  const artifacts = path.join(root, 'downloaded bundles');
  const testConfig = path.join(testRepo, configPath);
  const key = path.join(root, 'ephemeral-fixture-key');

  // Keep the CLI unchanged and pin the disposable key in its isolated copy.
  runSigner('generate', '--ci', '--password', '', '--write-keys', key);
  const pubkey = readFileSync(`${key}.pub`, 'utf8');
  mkdirSync(path.dirname(testConfig), { recursive: true });
  writeFileSync(testConfig, JSON.stringify({ plugins: { updater: { pubkey } } }));
  for (const name of [scriptPath, 'scripts/updater-verify/Cargo.toml', 'scripts/updater-verify/Cargo.lock',
    'scripts/updater-verify/src/main.rs']) {
    const destination = path.join(testRepo, name);
    mkdirSync(path.dirname(destination), { recursive: true });
    copyFileSync(path.join(repoRoot, name), destination);
  }

  const packageDir = path.join(artifacts, 'nested', 'packages');
  const signatureDir = path.join(artifacts, 'signatures');
  mkdirSync(packageDir, { recursive: true });
  mkdirSync(signatureDir, { recursive: true });
  const packages = {};
  for (const [index, filename] of Object.values(installers).entries()) {
    const installer = path.join(packageDir, filename);
    const signature = path.join(signatureDir, `${filename}.sig`);
    // Cross multiple verification chunks and give each package different bytes.
    writeFileSync(installer, Buffer.alloc(140_000, index + 1));
    runSigner('sign', '--private-key-path', key, '--password', '', installer);
    copyFileSync(`${installer}.sig`, signature);
    rmSync(`${installer}.sig`);
    packages[filename] = { installer, signature };
  }
  rmSync(key);
  return { root, testRepo, artifacts, packages };
}

function runSigner(...args) {
  const env = {};
  for (const name of ['PATH', 'Path', 'SystemRoot', 'TMP', 'TEMP', 'TMPDIR']) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  const result = spawnSync(process.execPath, [signer, 'signer', ...args], { encoding: 'utf8', env, timeout: 30_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, 'Tauri fixture signer failed');
}

function invokeUpdater(root, ...args) {
  const result = spawnSync(process.execPath, [path.join(root, scriptPath), ...args], {
    encoding: 'utf8',
    timeout: 130_000
  });
  assert.ifError(result.error);
  return result;
}

function assertPassed(result) {
  assert.equal(result.status, 0, result.stderr);
}

function assertFailed(result, message) {
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, message);
}
