import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromium, expect as playwrightExpect } from '@playwright/test';

const runCommand = promisify(execFile);
const expect = playwrightExpect.configure({ timeout: 12_000 });
const appUrl = /^https?:\/\/tauri\.localhost(?:\/|$)/;

async function getLoopbackPort() {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

async function launchDesktop(executable) {
  const port = await getLoopbackPort();
  // Use a fresh WebView2 profile per launch. Tauri resolves the CRM workspace
  // separately in the disposable runner user's Roaming AppData folder.
  const profile = await mkdtemp(join(tmpdir(), '900crm-webview-'));
  const app = spawn(executable, [], {
    cwd: dirname(executable),
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        `--remote-debugging-port=${port}`,
    },
    stdio: 'ignore',
  });
  const endpoint = `http://127.0.0.1:${port}`;
  let browser;
  let result;
  const finished = new Promise((resolve) => {
    app.once('error', (error) => resolve({ error }));
    app.once('exit', (code, signal) => resolve({ code, signal }));
  }).then((exit) => {
    result = exit;
    return exit;
  });

  async function connect() {
    const deadline = Date.now() + 60_000;
    let observed;
    let lastFailure;
    while (Date.now() < deadline) {
      if (result?.error) throw result.error;
      if (result) throw new Error(`900CRM exited before WebView2 was ready (exit ${result.code}, signal ${result.signal}).`);
      try {
        if (!browser?.isConnected()) {
          const response = await globalThis.fetch(`${endpoint}/json/list`, {
            signal: globalThis.AbortSignal.timeout(1_000),
          });
          if (!response.ok) throw new Error(`WebView2 target discovery returned HTTP ${response.status}.`);
          const targets = await response.json();
          const info = JSON.stringify(targets.map(({ type, url }) => [type, URL.canParse(url) ? new URL(url).origin : 'unknown']));
          if (info !== observed) console.log('WebView2 target types and origins', info);
          observed = info;
          lastFailure = undefined;
          if (targets.some(({ url }) => appUrl.test(url))) {
            browser = await chromium.connectOverCDP(endpoint, { timeout: 5_000, noDefaults: true });
          }
        }
        const page = browser?.contexts().flatMap((context) => context.pages()).find((target) => appUrl.test(target.url()));
        if (page) {
          page.setDefaultTimeout(12_000);
          page.setDefaultNavigationTimeout(15_000);
          await writeFile(join(process.env.CRM_EVIDENCE_DIR, 'webview-version.txt'), browser.version(), 'utf8');
          console.log(`Attached to installed 900CRM in WebView2 ${browser.version()}.`);
          return page;
        }
      } catch (error) {
        lastFailure = error;
      }
      await delay(250);
    }
    throw new Error('The installed app did not expose its Tauri page through loopback WebView2 CDP before the deadline.', { cause: lastFailure });
  }

  async function close() {
    try {
      if (result?.error) return;
      if (result) throw new Error(`900CRM exited before the native close check (exit ${result.code}, signal ${result.signal}).`);
      // CloseMainWindow sends the same close message as the window button.
      const command = [
        '$ErrorActionPreference = "Stop"',
        `$crm = Get-Process -Id ${app.pid}`,
        'if (!$crm.CloseMainWindow()) { throw "900CRM did not have a closeable main window" }',
        'if (!$crm.WaitForExit(15000)) { throw "900CRM did not exit within 15 seconds of CloseMainWindow" }',
      ].join('\n');
      const encoded = Buffer.from(command, 'utf16le').toString('base64');
      await runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        timeout: 20_000,
        windowsHide: true,
      });
      const exit = await Promise.race([finished, delay(2_000, null, { ref: false })]);
      assert.equal(exit?.code, 0, '900CRM must exit with code 0 after its native window is closed');
      console.log('900CRM closed through its native window and exited with code 0.');
    } finally {
      if (!result && app.pid) {
        await runCommand('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], {
          timeout: 5_000,
          windowsHide: true,
        }).catch(() => {
          if (!result) app.kill();
        });
      }
      if (browser?.isConnected()) await browser.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    }
  }

  return { connect, close };
}

async function withDesktop(executable, exercise) {
  let session;
  const faults = [];

  async function close() {
    const current = session;
    session = undefined;
    if (current) await current.close();
  }

  async function relaunch() {
    await close();
    session = await launchDesktop(executable);
    return session.connect();
  }

  // Only the exchange job switches profiles. It starts with no app data on
  // a disposable runner. Move the entire closed database directory, including
  // any sidecars, rather than trying to override Windows Known Folders.
  let sender;
  async function switchProfile(next) {
    assert.equal(process.env.CRM_ACCEPTANCE_PHASE, 'exchange');
    assert.equal(next, sender ? 'sender' : 'receiver');
    await close();
    const parent = process.env.APPDATA;
    const profile = join(parent, 'com.900labs.crm');
    assert((await lstat(profile)).isDirectory());
    assert((await lstat(join(profile, '900crm.db'))).isFile());
    if (next === 'receiver') {
      sender = await mkdtemp(join(parent, '900crm-acceptance-'));
      await rename(profile, join(sender, 'sender'));
    } else {
      await rename(profile, join(sender, 'receiver'));
      await rename(join(sender, 'sender'), profile);
      sender = undefined;
    }
    return relaunch();
  }

  try {
    await exercise(await relaunch(), { relaunch, switchProfile });
  } catch (error) {
    faults.push(error);
  }
  try {
    await close();
  } catch (error) {
    faults.push(error);
  }
  if (faults.length === 1) throw faults[0];
  if (faults.length) throw new AggregateError(faults, 'Desktop session and cleanup failed.');
}

function navigate(page, label) {
  return page.getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: label, exact: true }).click();
}

async function openDay(page) {
  await navigate(page, 'Activities');
  const day = page.getByRole('tab', { name: 'Day', exact: true });
  await expect(day).toHaveAttribute('aria-selected', 'true');
  const panel = page.getByRole('tabpanel', { name: 'Day', exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

function findTask(day, subject) {
  return day.getByRole('region', { name: 'Unscheduled', exact: true })
    .getByText(subject, { exact: true });
}

async function createTask(page, subject) {
  await page.locator('.page-header').getByRole('button', { name: 'Add Activity', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add Activity', exact: true });
  await form.getByLabel('Type', { exact: true }).selectOption('task');
  await form.getByLabel('Subject', { exact: true }).fill(subject);
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(form).toBeHidden();
}

async function openContacts(page) {
  await navigate(page, 'Contacts');
  await expect(page.getByRole('heading', { name: 'Contacts', exact: true })).toBeVisible();
}

async function main() {
  const executable = process.env.CRM_EXE ?? '';
  const evidence = process.env.CRM_EVIDENCE_DIR ?? '';
  const phase = process.env.CRM_ACCEPTANCE_PHASE ?? 'candidate';
  assert.equal(process.platform, 'win32', 'The installed desktop check requires Windows.');
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'The test requires GitHub Actions.');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'The test uses a disposable GitHub-hosted workspace.');
  assert(isAbsolute(executable) && (await stat(executable)).isFile(), 'CRM_EXE must identify the installed executable.');
  assert(isAbsolute(evidence) && (await stat(evidence)).isDirectory(), 'CRM_EVIDENCE_DIR must identify the evidence directory.');
  assert(['candidate', 'baseline', 'upgrade', 'encrypted', 'board', 'transfer', 'backup', 'rollback', 'exchange', 'print', 'contacts', 'drafts', 'combined'].includes(phase), 'Unknown desktop acceptance phase.');
  console.log(`Starting installed desktop acceptance for ${phase}.`);

  const failures = [];
  async function check(label, exercise) {
    try {
      const details = await exercise();
      if (Array.isArray(details)) {
        for (const detail of details) console.log(`PASS ${detail}`);
      }
      console.log(`PASS ${label}`);
    } catch (error) {
      failures.push(label);
      console.error(`FAIL ${label}`, error);
    }
  }

  if (phase === 'baseline') {
    const { seedUpgrade } = await import('./windows-upgrade.mjs');
    await check('0.9.0 renders Contacts and creates linked upgrade records', () =>
      withDesktop(executable, async (page) => {
        await openContacts(page);
        await seedUpgrade(page);
      }));
  } else {
    const subject = `Synthetic Windows task ${randomUUID()}`;
    await check('installed 0.10.0 opens Day and saves a synthetic task', () => withDesktop(executable, async (page) => {
      if (phase === 'upgrade') {
        const { checkUpgrade } = await import('./windows-upgrade.mjs');
        await check('the 0.9.0 workspace and language survived the installer upgrade', () => checkUpgrade(page));
      }
      const day = await openDay(page);
      if (phase !== 'upgrade') {
        await expect(day.getByRole('link', { name: 'Open Dashboard', exact: true })).toBeVisible();
      }
      await createTask(page, subject);
      await expect(findTask(day, subject)).toBeVisible();
      await writeFile(join(evidence, 'windows-candidate-task.txt'), `${subject}\n`, 'utf8');
    }));
    await check('0.10.0 relaunches and closes cleanly', () => withDesktop(executable, async (page, session) => {
      await check('the synthetic Day task is visible after a native process restart', async () => {
        await expect(findTask(await openDay(page), subject)).toBeVisible();
      });
      if (phase === 'candidate') {
        await check('the installed app runs the sales and reporting workflows', async () => {
          const { runWorkflows } = await import('./windows-workflows.mjs');
          return runWorkflows(page);
        });
        await check('the installed app enforces app lock and local file restrictions', async () => {
          const { runRecovery } = await import('./windows-recovery.mjs');
          return runRecovery(page, session);
        });
      }
      if (phase === 'encrypted') {
        await check('the installed app runs encrypted recovery and unlock after restart', async () => {
          const { runEncryptedRecovery } = await import('./windows-recovery.mjs');
          return runEncryptedRecovery(page, session);
        });
      }
      if (phase === 'combined') {
        await check('app lock and encryption protect the same workspace across restart', async () => {
          const { runCombined } = await import('./windows-recovery.mjs');
          return runCombined(page, session);
        });
      }
      if (phase === 'drafts') {
        await check('drafts survive edits and a confirmed deletion removes just one monthly task', async () => {
          const { runDrafts } = await import('./windows-drafts.mjs');
          return runDrafts(page, session);
        });
      }
      if (phase === 'contacts') {
        await check('contact and organization CSV round trips keep every email address', async () => {
          const { runContacts } = await import('./windows-contacts.mjs');
          return runContacts(page);
        });
      }
      if (phase === 'board') {
        await check('the installed app loads and navigates a large pipeline', async () => {
          const { runBoard } = await import('./windows-board.mjs');
          await runBoard(page);
        });
      }
      if (phase === 'backup') {
        await check('the installed app validates and restores an encrypted backup', async () => {
          const { runBackup } = await import('./windows-recovery.mjs');
          return runBackup(page);
        });
      }
      if (phase === 'print') {
        await check('English and Arabic quotes render as PDFs in WebView2', async () => {
          const { runPrint } = await import('./windows-print.mjs');
          return runPrint(page);
        });
      }
      if (phase === 'rollback') {
        await check('native Cancel and confirmation preserve import boundaries', async () => {
          const { runRollback } = await import('./windows-rollback.mjs');
          return runRollback(page);
        });
      }
      if (phase === 'exchange') {
        await check('two independent workspaces exchange tasks in both directions', async () => {
          const { runExchange } = await import('./windows-exchange.mjs');
          return runExchange(page, session);
        });
      }
      if (phase === 'transfer') {
        await check('the installed app runs the local folder transfer workflow', async () => {
          const { runTransfer } = await import('./windows-transfer.mjs');
          return runTransfer(page);
        });
      }
    }));
  }
  if (failures.length) throw new Error(`Failed desktop checks: ${failures.join(', ')}.`);
}

await main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
