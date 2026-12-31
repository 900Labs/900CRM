#!/usr/bin/env node
// Run only "sign" with the updater credentials. The other phases need public inputs only.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { updaterInstallers } from './release-updater.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const [phase, directory, destination, ...extra] = process.argv.slice(2);
const { RELEASE_VERSION: version, RELEASE_TAG: tag, RELEASE_SHA: sha } = process.env;

try {
  if (!['stage', 'sign', 'finalize', 'verify'].includes(phase) || !directory || extra.length ||
      (phase === 'stage') !== Boolean(destination)) {
    throw new Error('Usage: release-signed.mjs stage DOWNLOAD OUT | sign OUT | finalize OUT | verify OUT');
  }
  if (!version || tag !== `v${version}` || !/^[0-9a-f]{40}$/.test(sha ?? '')) {
    throw new Error('Supply RELEASE_VERSION, the corresponding RELEASE_TAG and the full RELEASE_SHA.');
  }
  prepare(path.resolve(directory));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

function prepare(root) {
  const installers = Object.values(updaterInstallers(version));
  const prefixes = ['windows', 'linux'].map(platform => `900CRM-${version}-${platform}`);
  const metadata = prefixes.map(prefix => `${prefix}-release-metadata.json`);
  const names = [
    ...installers, ...metadata,
    ...prefixes.flatMap(prefix => [`${prefix}-SHA256SUMS.txt`, `${prefix}-sbom.spdx.json`])
  ];
  if (phase === 'finalize' || phase === 'verify') names.push(...installers.map(name => `${name}.sig`));
  if (phase === 'verify') names.push('latest.json');
  const files = collect(root, new Map(), phase === 'stage');
  if (files.size !== names.length || names.some(name => !files.has(name))) {
    throw new Error(`Unexpected release contents. Expected exactly ${names.length} named assets for ${tag} during ${phase}.`);
  }

  if (phase === 'sign') {
    // Stage already checked these final bytes in the same job, before credentials were supplied.
    if (!process.env.TAURI_SIGNING_PRIVATE_KEY?.trim() || !process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
      throw new Error('The Tauri signing key and password must both be configured.');
    }
    const cli = path.join(repo, 'node_modules/@tauri-apps/cli/tauri.js');
    for (const name of installers) {
      const result = spawnSync(process.execPath, [cli, 'signer', 'sign', files.get(name)], {
        cwd: repo, stdio: 'ignore', timeout: 120_000
      });
      if (result.status !== 0) throw new Error(`Tauri signing failed for ${name}.`);
    }
    return;
  }

  execFileSync(process.execPath, ['scripts/verify-release-artifacts.mjs', '--for-publication',
    '--platforms', 'windows,linux', '--artifact-root', root, '--release-version', version,
    '--release-ref', tag, '--release-sha', sha], { cwd: repo, stdio: 'inherit' });
  if (phase === 'stage') {
    // Flatten only the validated assets into a fresh directory, just as a release download will look.
    mkdirSync(destination);
    for (const [name, source] of files) copyFileSync(source, path.join(destination, name));
    return;
  }

  execFileSync(process.execPath, ['scripts/release-updater.mjs', '--artifact-root', root,
    '--release-version', version, phase === 'verify' ? '--verify' : '--out', path.join(root, 'latest.json')],
  { cwd: repo, stdio: 'inherit' });
  for (const name of metadata) {
    const file = files.get(name);
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    const boundaries = manifest.releaseBoundaries;
    if (phase === 'finalize') {
      // These flags describe the files in the download. Publication and OS testing are separate.
      boundaries.signed = true;
      boundaries.updateChannel = true;
      boundaries.signatureFormat = 'tauri-minisign';
      writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
    } else if (boundaries?.signed !== true || boundaries.updateChannel !== true ||
        boundaries.signatureFormat !== 'tauri-minisign' || boundaries.notarized !== false) {
      throw new Error(`Incorrect signing metadata in ${name}.`);
    }
  }
}

function collect(root, files, nested) {
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, item.name);
    if (nested && item.isDirectory()) collect(file, files, true);
    else if (!item.isFile() || files.has(item.name)) throw new Error(`Unexpected or duplicate entry: ${file}`);
    else files.set(item.name, file);
  }
  return files;
}
