import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('release checks cover new sources and the staged version of a partially staged file', (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'crm-release-files-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '--quiet');
  mkdirSync(path.join(cwd, 'scripts'));
  const script = 'scripts/verify-public-release-guardrails.mjs';
  copyFileSync(new URL('./verify-public-release-guardrails.mjs', import.meta.url), path.join(cwd, script));
  const scan = () => spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });
  const example = ['https:/', 'example.internal'].join('/');
  writeFileSync(path.join(cwd, '.gitignore'), 'wiki/\n');
  mkdirSync(path.join(cwd, 'wiki'));
  writeFileSync(path.join(cwd, 'wiki/private.md'), example);
  git('add', '.gitignore', script);
  assert.equal(scan().status, 0);

  const file = 'scripts/new template.html';
  writeFileSync(path.join(cwd, file), example);
  const untracked = scan();
  assert.equal(untracked.status, 1);
  assert.match(untracked.stderr, /new template\.html:1 \[private-host\]/);
  git('add', file);
  writeFileSync(path.join(cwd, file), 'public');
  const partial = scan();
  assert.equal(partial.status, 1);
  assert.match(partial.stderr, /private-host/);
  git('add', file);
  assert.equal(scan().status, 0);
  git('add', '-f', 'wiki/private.md');
  assert.match(scan().stderr, /private-file/);
});
