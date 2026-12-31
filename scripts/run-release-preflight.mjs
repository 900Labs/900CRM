#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseVersion = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const steps = [
  {
    label: 'Check the release version across app manifests',
    command: process.execPath,
    args: ['scripts/generate-release-manifest.mjs', '--check-release-version', '--release-version', releaseVersion]
  },
  {
    label: 'Test release integrity, signing and updater verification',
    command: process.execPath,
    args: ['--test', 'scripts/release-artifacts.test.mjs', 'scripts/release-updater.test.mjs', 'scripts/release-signed.test.mjs',
      'scripts/verify-public-release-guardrails.test.mjs']
  },
  {
    label: 'Check contributor links, templates and documented npm scripts',
    command: process.execPath,
    args: ['scripts/check-doc-references.mjs']
  },
  {
    label: 'Read the database version for release smoke checks',
    command: process.execPath,
    args: ['scripts/ci/schema-version.mjs']
  },
  {
    label: 'Generate sample release notes',
    command: npmCommand,
    args: ['run', 'release:notes:sample']
  },
  {
    label: 'Generate sample release manifest',
    command: npmCommand,
    args: ['run', 'release:manifest:sample']
  },
  {
    label: 'Verify sample downloaded release artifacts',
    command: npmCommand,
    args: ['run', 'release:artifacts:verify:sample']
  },
  {
    label: 'Check public release guardrails',
    command: npmCommand,
    args: ['run', 'check:release-guardrails']
  },
  {
    label: 'Lint frontend tooling',
    command: npmCommand,
    args: ['run', 'lint']
  },
  {
    label: 'Verify language keys and placeholders',
    command: process.execPath,
    args: ['scripts/locale-review.mjs']
  },
  {
    label: 'Check frontend types',
    command: npmCommand,
    args: ['run', 'check']
  },
  {
    label: 'Test frontend',
    command: npmCommand,
    args: ['run', 'test']
  },
  {
    label: 'Build frontend',
    command: npmCommand,
    args: ['run', 'build']
  },
  {
    label: 'Measure Day, Contacts and Pipeline at 4x and 6x CPU slowdown against the production build',
    command: npmCommand,
    args: ['run', 'test:low-resource:built']
  },
  {
    label: 'Browser smoke test',
    command: npmCommand,
    args: ['run', 'test:e2e']
  },
  {
    label: 'Exercise opt-in updates with simulated desktop commands',
    command: npmCommand,
    args: ['run', 'test:e2e', '--', 'updater.smoke.spec.ts'],
    env: { VITE_900CRM_SIGNED_UPDATES: '1' }
  },
  {
    label: 'Check Rust formatting',
    command: 'cargo',
    args: ['fmt', '--all', '--', '--check']
  },
  {
    label: 'Lint Rust',
    command: 'cargo',
    args: ['clippy', '--locked', '--workspace', '--', '-D', 'warnings']
  },
  {
    label: 'Check Rust workspace',
    command: 'cargo',
    args: ['check', '--locked', '--workspace']
  },
  {
    label: 'Test Rust workspace',
    command: 'cargo',
    args: ['test', '--locked', '--workspace']
  }
];

console.log('Running local release preflight source gates.');
console.log('Signing tests use disposable keys and sample files. Preflight does not build or sign installers, publish releases, or prove platform installability.');

for (const [index, step] of steps.entries()) {
  const commandText = [step.command, ...step.args].join(' ');
  console.log(`\n[${index + 1}/${steps.length}] ${step.label}`);
  console.log(`$ ${commandText}`);

  const result = spawnSync(step.command, step.args, {
    cwd: repoRoot,
    env: { ...process.env, CRM_PREFLIGHT: '1', VITE_900CRM_SIGNED_UPDATES: '0', ...step.env },
    stdio: 'inherit'
  });

  if (result.error) {
    console.error(`\nLocal release preflight failed during "${step.label}".`);
    console.error(`Could not start command: ${commandText}`);
    console.error(result.error.message);
    process.exit(1);
  }

  if (result.status !== 0) {
    console.error(`\nLocal release preflight failed during "${step.label}".`);
    if (result.signal) {
      console.error(`Command was terminated by signal ${result.signal}: ${commandText}`);
    } else {
      console.error(`Command exited with status ${result.status}: ${commandText}`);
    }
    process.exit(result.status ?? 1);
  }
}

console.log('\nLocal release preflight completed successfully.');
