import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { updaterInstallers } from './release-updater.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const version = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
const tag = `v${version}`;
const sha = 'a'.repeat(40);
const env = { ...process.env, RELEASE_VERSION: version, RELEASE_TAG: tag, RELEASE_SHA: sha };
for (const name of Object.keys(env)) {
  if (name.startsWith('TAURI_SIGNING_')) delete env[name];
}

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { cwd: repo, env, encoding: 'utf8', timeout: 150_000, ...options });
  assert.ifError(result.error);
  return result;
}

function passed(result) {
  assert.equal(result.status, 0, result.stderr);
}

function rejected(result, pattern) {
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, pattern);
}

function workspace(context) {
  const root = mkdtempSync(path.join(tmpdir(), '900crm-signed-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('only a matching tag at the checked out commit can request signing or a draft', { skip: process.platform === 'win32' }, () => {
  // Emulate just the two git rev-parse results. Never tag the caller's repository.
  const gate = (overrides = {}) => run('bash', ['-c', `
    git() {
      case "$*" in
        'rev-parse --verify refs/tags/${tag}^{commit}') echo "${sha}" ;;
        'rev-parse HEAD') echo "${sha}" ;;
        *) exit 2 ;;
      esac
    }
    source scripts/ci/check-release-tag.sh
  `], { env: { ...env, SIGNED_RELEASE: 'true', REQUEST_DRAFT: 'true',
    GITHUB_REF: `refs/tags/${tag}`, GITHUB_SHA: sha, ...overrides } });
  passed(gate());
  passed(gate({ SIGNED_RELEASE: 'false', REQUEST_DRAFT: 'false', GITHUB_REF: 'refs/heads/main' }));
  rejected(gate({ SIGNED_RELEASE: 'false' }), /requires signed_release/);
  rejected(gate({ RELEASE_TAG: 'v0.0.1' }), /matching/);
  rejected(gate({ GITHUB_REF: 'refs/heads/main' }), /matching/);
  rejected(gate({ GITHUB_SHA: 'b'.repeat(40) }), /commit/);
});

const config = name => JSON.parse(readFileSync(path.join(repo, 'apps/desktop/src-tauri', name), 'utf8'));

test('Windows installers name 900 Labs as publisher in both build modes', () => {
  const windows = config('tauri.windows.conf.json');
  assert.equal(windows.bundle.publisher, '900 Labs');
  const signedBundle = { ...windows.bundle, ...config('tauri.signed.conf.json').bundle };
  assert.equal(signedBundle.publisher, '900 Labs');
});

test('ordinary builds have no updater permissions and signed builds limit them to main on Windows and Linux', () => {
  const defaults = config('capabilities/default.json');
  assert.doesNotMatch(JSON.stringify(defaults.permissions), /updater:|process:allow-restart/);
  const [base, signed] = config('tauri.signed.conf.json').app.security.capabilities;
  assert.equal(base, defaults.identifier);
  assert.deepEqual(signed.windows, ['main']);
  assert.deepEqual(signed.platforms, ['windows', 'linux']);
  assert.equal(signed.local, true);
  assert.deepEqual(signed.permissions, ['updater:allow-check', 'updater:allow-download', 'updater:allow-install', 'process:allow-restart']);
  assert.deepEqual(config('tauri.conf.json').plugins.updater.endpoints,
    ['https://github.com/900Labs/900CRM/releases/latest/download/latest.json']);
});

test('notes distinguish signed downloads from unsigned rehearsals and omit Apple installers', context => {
  const output = path.join(workspace(context), 'notes.md');
  for (const signed of [true, false]) {
    passed(run(process.execPath, ['scripts/generate-release-notes.mjs', '--out', output, ...(signed ? ['--signed'] : [])]));
    const text = readFileSync(output, 'utf8');
    assert.match(text, signed ? /Authenticode/ : /Unsigned test packages/);
    assert.doesNotMatch(text, signed ? /Unsigned test packages/ : /Authenticode/);
    assert.match(text, /No macOS installer/);
  }
});

test('flat release rehearsal signs all four final files and rechecks the exact download', context => {
  const root = workspace(context);
  const input = path.join(root, 'artifacts');
  const output = path.join(root, 'release');
  const installers = updaterInstallers(version);
  for (const platform of ['windows', 'linux']) {
    const packages = path.join(input, `${platform}-packages`);
    mkdirSync(packages, { recursive: true });
    for (const [target, file] of Object.entries(installers)) {
      if (target.startsWith(platform)) writeFileSync(path.join(packages, file), 'Synthetic ' + file);
    }
    passed(run(process.execPath, ['scripts/generate-release-manifest.mjs', '--artifact-dir', packages,
      '--platform', platform, '--out-dir', path.join(input, `${platform}-metadata`),
      '--release-version', version, '--release-ref', tag, '--release-sha', sha]));
  }

  // Run the production commands in a disposable copy with a different public trust key.
  for (const name of ['release-signed.mjs', 'release-updater.mjs', 'verify-release-artifacts.mjs',
    'updater-verify/Cargo.toml', 'updater-verify/Cargo.lock', 'updater-verify/src/main.rs']) {
    const target = path.join(root, 'scripts', name);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(repo, 'scripts', name), target);
  }
  symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  const phase = (action, options = {}) => run(process.execPath, ['scripts/release-signed.mjs', action,
    ...(action === 'stage' ? [input] : []), output], { cwd: root, ...options });
  rejected(phase('stage', { env: { ...env, RELEASE_SHA: 'b'.repeat(40) } }), /releaseSha mismatch/);
  passed(phase('stage'));
  rejected(phase('sign'), /must both be configured/);
  rejected(phase('finalize'), /Unexpected release contents/);

  const key = path.join(root, 'temporary-key');
  const passphrase = randomBytes(24).toString('hex');
  const generation = run(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'signer', 'generate',
    '--ci', '--password', passphrase, '--write-keys', key], { stdio: 'ignore' });
  assert.equal(generation.status, 0, 'Failed to generate the temporary test key');
  const config = path.join(root, 'apps/desktop/src-tauri/tauri.conf.json');
  mkdirSync(path.dirname(config), { recursive: true });
  writeFileSync(config, JSON.stringify({ plugins: { updater: { pubkey: readFileSync(key + '.pub', 'utf8') } } }));
  passed(phase('sign', { env: { ...env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, 'utf8'),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: passphrase } }));
  rmSync(key);
  passed(phase('finalize'));
  assert.equal(readdirSync(output).length, 15);
  passed(phase('verify'));
  const metadataPath = path.join(output, `900CRM-${version}-linux-release-metadata.json`);
  const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
  metadata.releaseBoundaries.signed = false;
  writeFileSync(metadataPath, JSON.stringify(metadata));
  rejected(phase('verify'), /Incorrect signing metadata/);
  writeFileSync(path.join(output, 'unrelated.zip'), 'unverified');
  rejected(phase('verify'), /Unexpected release contents/);
});
