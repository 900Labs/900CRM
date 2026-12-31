import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./windows-dialog.ps1', import.meta.url));
let dialogActive = false;

async function targetPath(input) {
  assert.match(input, /^[a-z]:[\\/]/i, 'Choose a local absolute Windows path');
  const requested = resolve(input);
  const existing = await stat(requested).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  assert(!existing || existing.isFile() || existing.isDirectory(), 'Expected a file or folder');
  const target = existing
    ? await realpath(requested)
    : join(await realpath(dirname(requested)), basename(requested));
  const roots = await Promise.all([tmpdir(), process.env.RUNNER_TEMP].filter(Boolean).map((root) => realpath(root)));
  assert(roots.some((root) => {
    const subpath = relative(root, target);
    return subpath && subpath !== '..' && !subpath.startsWith(`..${sep}`) && !isAbsolute(subpath);
  }), 'The native picker requires a synthetic path under a runner temporary directory');
  return { target, mode: existing?.isDirectory() ? 'folder' : existing ? 'open' : 'save' };
}

async function withNativeDialog(page, mode, target, trigger, accepted) {
  assert.equal(process.platform, 'win32', 'Native dialog automation requires Windows');
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Native dialog automation requires GitHub Actions');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'Native dialog automation requires a disposable runner');
  assert.match(page.url(), /^https?:\/\/tauri\.localhost(?:\/|$)/, 'Expected installed 900CRM WebView2');
  assert(isAbsolute(process.env.CRM_EXE ?? ''), 'The installed CRM_EXE path is required');
  assert(!dialogActive, 'Run only one native picker or restore confirmation at a time');
  dialogActive = true;

  const args = [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', script, '-ParentProcessId', String(process.pid), '-Mode', mode,
  ];
  if (accepted !== undefined) args.push('-Answer', accepted ? 'ok' : 'cancel');
  const child = spawn('powershell.exe', args, {
    env: { ...process.env, CRM_PICKER_TARGET: target },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  const ready = new Promise((notify) => {
    child.stdout.setEncoding('utf8').on('data', (data) => {
      stdout += data;
      if (stdout.includes('READY\n') || stdout.includes('READY\r\n')) notify();
    });
  });
  child.stderr.setEncoding('utf8').on('data', (data) => { stderr += data; });
  const done = new Promise((complete, fail) => {
    child.once('error', fail);
    child.once('close', (code, signal) => {
      if (code === 0 && stdout.trimEnd().endsWith('DONE')) complete();
      else fail(new Error(`Native 900CRM ${mode} dialog failed (${signal ?? code}). ${stderr.trim()}`));
    });
  });
  let timer;
  const timeout = new Promise((_, fail) => {
    timer = setTimeout(() => fail(new Error(`Native 900CRM ${mode} dialog timed out`)), 35_000);
  });
  try {
    await Promise.race([ready, done.then(() => { throw new Error('Native dialog helper exited before its ready signal'); }), timeout]);
    const [result] = await Promise.race([Promise.all([Promise.resolve().then(trigger), done]), timeout]);
    return result;
  } finally {
    clearTimeout(timer);
    child.kill();
    dialogActive = false;
  }
}

export async function withPicker(page, absolutePath, trigger) {
  const { target, mode } = await targetPath(absolutePath);
  const result = await withNativeDialog(page, mode, target, trigger);
  if (result === null) throw new Error('900CRM returned no selection from the native picker');
  if (typeof result?.display_path === 'string') {
    const selected = result.display_path.replace(/^\\\\\?\\/, '');
    assert.equal(resolve(selected).toLowerCase(), target.toLowerCase(), 'The picker must return the requested synthetic path');
  }
  return result;
}

export async function withRestoreConfirmation(page, accepted, trigger) {
  assert.equal(typeof accepted, 'boolean', 'Choose an explicit restore answer');
  return withNativeDialog(page, 'settings-restore', '', trigger, accepted);
}

export async function withImportConfirmation(page, operation, accepted, trigger) {
  assert(['rollback', 'restore'].includes(operation), 'Choose an import rollback or pre-import restore prompt');
  assert.equal(typeof accepted, 'boolean', 'Choose an explicit import confirmation answer');
  return withNativeDialog(page, `import-${operation}`, '', trigger, accepted);
}
