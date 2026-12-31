import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const version = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
const ref = `v${version}`;
const sha = '0123456789abcdef0123456789abcdef01234567';
const platforms = {
  windows: ['msi/900CRM installer.msi', 'nsis/900CRM setup.exe'],
  linux: ['deb/900CRM package.deb', 'appimage/900CRM portable.AppImage']
};

function run(script, ...args) {
  const result = spawnSync(process.execPath, [path.join(scriptDir, script), ...args], { encoding: 'utf8' });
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

function createFile(root, relativePath, content) {
  const file = path.join(root, relativePath);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

function fixture(testContext) {
  const root = mkdtempSync(path.join(os.tmpdir(), '900crm-release-test-'));
  testContext.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function generate(packageDir, outDir, platform, releaseRef = ref) {
  return run('generate-release-manifest.mjs', '--artifact-dir', packageDir, '--out-dir', outDir,
    '--platform', platform, '--release-version', version, `--release-ref=${releaseRef}`, `--release-sha=${sha}`);
}

function verify(root, ...args) {
  return run('verify-release-artifacts.mjs', '--artifact-root', root, '--platforms', 'windows,linux',
    '--release-version', version, `--release-ref=${ref}`, `--release-sha=${sha}`, ...args);
}

function createDownload(root) {
  for (const [platform, files] of Object.entries(platforms)) {
    const packages = path.join(root, `${platform}-packages`);
    for (const file of files) {
      createFile(packages, file, `Synthetic ${platform} package ${file}\n`);
    }
    assertPassed(generate(packages, path.join(root, `${platform}-metadata`), platform));
  }
}

test('release metadata verifies workflow downloads and checksum files verify flat assets', (context) => {
  const root = fixture(context);
  const downloads = path.join(root, 'downloads');
  const flat = path.join(root, 'flat');
  mkdirSync(flat);
  createDownload(downloads);
  assertPassed(verify(downloads, '--for-publication'));

  for (const [platform, files] of Object.entries(platforms)) {
    for (const file of files) {
      copyFileSync(path.join(downloads, `${platform}-packages`, file), path.join(flat, path.basename(file)));
    }
    const prefix = `900CRM-${version}-${platform}`;
    for (const suffix of ['-SHA256SUMS.txt', '-release-metadata.json', '-sbom.spdx.json']) {
      const file = `${prefix}${suffix}`;
      copyFileSync(path.join(downloads, `${platform}-metadata`, file), path.join(flat, file));
    }
    const lines = readFileSync(path.join(flat, `${prefix}-SHA256SUMS.txt`), 'utf8').trimEnd().split('\n');
    assert.equal(lines.length, files.length);
    for (const line of lines) {
      const [digest, name] = line.split('  ');
      assert.equal(path.basename(name), name);
      assert.equal(createHash('sha256').update(readFileSync(path.join(flat, name))).digest('hex'), digest);
    }
  }
  assertPassed(verify(flat, '--for-publication'));
});

test('publication rejects unchecked, changed, and incorrectly sourced packages', (context) => {
  const root = fixture(context);
  createDownload(root);
  const extra = createFile(root, 'extra.exe', 'unverified');
  assertFailed(verify(root, '--for-publication'), /not covered by the release manifests/);
  rmSync(extra);

  const metadataPath = path.join(root, 'linux-metadata', `900CRM-${version}-linux-release-metadata.json`);
  const originalMetadata = readFileSync(metadataPath, 'utf8');
  const metadata = JSON.parse(originalMetadata);
  for (const [target, field, value, message] of [
    [metadata, 'releaseRef', 'different-ref', /releaseRef mismatch/],
    [metadata, 'releaseSha', 'different-sha', /releaseSha mismatch/],
    [metadata.app, 'version', 'different-version', /app version mismatch/]
  ]) {
    const original = target[field];
    target[field] = value;
    writeFileSync(metadataPath, JSON.stringify(metadata));
    assertFailed(verify(root, '--for-publication'), message);
    target[field] = original;
  }
  writeFileSync(metadataPath, originalMetadata);

  const bundlePath = path.join(root, 'linux-packages', 'deb', '900CRM package.deb');
  const content = readFileSync(bundlePath);
  content[0] ^= 1;
  writeFileSync(bundlePath, content);
  assertFailed(verify(root, '--for-publication'), /none matched metadata size and sha256/);
});

test('legacy downloads still verify and cannot pass the publication gate with nested checksums', (context) => {
  const root = fixture(context);
  createDownload(root);
  const prefix = path.join(root, 'linux-metadata', `900CRM-${version}-linux`);
  const metadata = JSON.parse(readFileSync(`${prefix}-release-metadata.json`, 'utf8'));
  writeFileSync(`${prefix}-SHA256SUMS.txt`, metadata.artifacts.map((artifact) =>
    `${artifact.sha256}  ${artifact.relativePath}\n`
  ).join(''));

  assertPassed(verify(root));
  assertFailed(verify(root, '--for-publication'), /Checksum file is missing metadata artifact/);
});

test('manifest rejects files that would collide in a release download', (context) => {
  const root = fixture(context);
  createFile(root, 'first/same.deb', 'first');
  createFile(root, 'second/same.deb', 'second');
  assertFailed(generate(root, path.join(root, 'metadata'), 'linux'), /Duplicate release artifact basename: same.deb/);
});

test('release version check compares release input with the source manifests', () => {
  assertPassed(run('generate-release-manifest.mjs', '--check-release-version', `--release-version=${version}`));
  assertFailed(run('generate-release-manifest.mjs', '--check-release-version', '--release-version=0.0.0-mismatch'),
    /Release version mismatch in package.json/);
});
