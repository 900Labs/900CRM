#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const configPath = path.join(repoRoot, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json');
const verifierPath = path.join(repoRoot, 'scripts', 'updater-verify', 'Cargo.toml');
const downloadBase = 'https://github.com/900Labs/900CRM/releases/download';
const verifierTimeoutMs = 120_000;

const entryFile = process.argv[1];
if (entryFile && statSync(entryFile, { throwIfNoEntry: false })?.isFile() &&
  realpathSync(entryFile) === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

export function updaterInstallers(version) {
  validateVersion(version);
  return {
    'windows-x86_64-msi': `900CRM_${version}_x64_en-US.msi`,
    'windows-x86_64-nsis': `900CRM_${version}_x64-setup.exe`,
    'linux-x86_64-deb': `900CRM_${version}_amd64.deb`,
    'linux-x86_64-appimage': `900CRM_${version}_amd64.AppImage`
  };
}

function run() {
  const { values, tokens } = parseArgs({
    options: {
      'artifact-root': { type: 'string' },
      'release-version': { type: 'string' },
      out: { type: 'string' },
      verify: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    },
    tokens: true
  });
  if (values.help) {
    console.log('Usage: node scripts/release-updater.mjs --artifact-root DIR --release-version VERSION (--out PATH | --verify PATH)');
    return;
  }
  if (new Set(tokens.map((token) => token.name)).size !== tokens.length) {
    throw new Error('Specify each updater argument at most once.');
  }
  const { 'artifact-root': artifactRoot, 'release-version': version, out, verify } = values;
  if (!artifactRoot || !version || !(out ?? verify) || (out !== undefined && verify !== undefined)) {
    throw new Error('Provide --artifact-root, --release-version, and exactly one of --out or --verify.');
  }

  const installers = updaterInstallers(version);
  const expectedNames = Object.values(installers).flatMap((name) => [name, `${name}.sig`]);
  const files = findArtifacts(path.resolve(artifactRoot), expectedNames);
  const packages = Object.entries(installers).map(([target, name]) => ({
    target,
    name,
    installer: files.get(name),
    signature: readSignature(files.get(`${name}.sig`))
  }));
  verifySignatures(packages);

  const platforms = Object.fromEntries(packages.map(({ target, name, signature }) => [
    target,
    {
      signature,
      url: `${downloadBase}/v${encodeURIComponent(version)}/${encodeURIComponent(name)}`
    }
  ]));
  const content = `${JSON.stringify({ version, platforms }, null, 2)}\n`;
  const manifestPath = path.resolve(out ?? verify);
  if (verify) {
    if (readFileSync(manifestPath, 'utf8') !== content) {
      throw new Error(`Updater manifest does not match the verified installers: ${manifestPath}`);
    }
    console.log(`Verified updater manifest ${manifestPath}.`);
    return;
  }

  writeManifest(manifestPath, content);
  console.log(`Wrote updater manifest ${manifestPath}.`);
}

function validateVersion(version) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version);
  const maxU64 = 18446744073709551615n;
  if (
    !match || match[0] !== version ||
    match.slice(1, 4).some((part) => BigInt(part) > maxU64) ||
    match[4]?.split('.').some((part) => /^0\d+$/.test(part))
  ) {
    throw new Error('Provide a canonical semantic version such as 0.9.0, without a leading v.');
  }
}

function findArtifacts(root, expectedNames) {
  if (!lstatSync(root).isDirectory()) {
    throw new Error(`Artifact root must be a directory: ${root}`);
  }
  const expected = new Set(expectedNames);
  const files = new Map();
  const directories = [root];
  for (const directory of directories) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const location = path.join(directory, entry.name);
      if (expected.has(entry.name)) {
        if (!entry.isFile()) {
          throw new Error(`Updater artifact must be a regular file: ${location}`);
        }
        if (files.has(entry.name)) {
          throw new Error(`Duplicate updater artifact: ${entry.name}`);
        }
        files.set(entry.name, location);
      }
      if (entry.isDirectory()) {
        directories.push(location);
      }
    }
  }
  const missing = expectedNames.filter((name) => !files.has(name));
  if (missing.length > 0) {
    throw new Error(`Missing updater artifacts: ${missing.join(', ')}`);
  }
  return files;
}

function readSignature(file) {
  if (statSync(file).size > 4096) {
    throw new Error(`Updater signature sidecar is too large: ${file}`);
  }
  return readFileSync(file, 'utf8');
}

function verifySignatures(signatures) {
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const publicKey = config.plugins?.updater?.pubkey;
  if (typeof publicKey !== 'string' || publicKey.length === 0) {
    throw new Error('Missing updater public key in apps/desktop/src-tauri/tauri.conf.json.');
  }
  const args = ['run', '--quiet', '--release', '--locked', '--offline', '--manifest-path', verifierPath, '--',
    publicKey, ...signatures.flatMap(({ installer, signature }) => [installer, signature])];
  const result = spawnSync('cargo', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    killSignal: 'SIGKILL',
    timeout: verifierTimeoutMs
  });
  if (result.error) {
    throw new Error(`Could not run offline updater signature verifier: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `Updater signature verifier exited with ${result.signal ?? result.status}.`);
  }
}

function writeManifest(file, content) {
  const directory = path.dirname(file);
  mkdirSync(directory, { recursive: true });
  const staging = mkdtempSync(path.join(directory, '.release-updater-'));
  try {
    const stagedFile = path.join(staging, 'manifest.json');
    writeFileSync(stagedFile, content);
    renameSync(stagedFile, file);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
