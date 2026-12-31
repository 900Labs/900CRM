/* global window */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect as playwrightExpect } from '@playwright/test';

const unprotected = { workspace_encrypted: false, app_lock_enabled: false, locked: false };
const invalidGrant = 'Choose a file or folder for this operation again';
const sqliteHeader = Buffer.from('SQLite format 3\0');
const expect = playwrightExpect.configure({ timeout: 15_000 });

async function invoke(page, command, args = {}, expectedError = null) {
  const result = await page.evaluate(async ({ command, args, expectedError }) => {
    const nativeInvoke = window.__TAURI_INTERNALS__?.invoke;
    if (typeof nativeInvoke !== 'function') throw new Error('Native Tauri bridge unavailable');
    try {
      return { accepted: true, value: await nativeInvoke(command, args) };
    } catch (error) {
      // Rejection bodies can include app data. Return only whether the expected reason matched.
      return { accepted: false, expected: error === expectedError };
    }
  }, { command, args, expectedError });
  if (expectedError !== null) {
    assert.ok(!result.accepted && result.expected, `${command} should reject with ${expectedError}`);
    return;
  }
  assert.ok(result.accepted, `${command} failed in the installed app`);
  return result.value;
}

function dataPath(filename) {
  assert.equal(process.platform, 'win32', 'Recovery acceptance requires Windows');
  assert.ok(process.env.APPDATA, 'APPDATA is required to verify installed workspace files');
  return join(process.env.APPDATA, 'com.900labs.crm', filename);
}

async function databaseHeader(path = dataPath('900crm.db')) {
  const file = await open(path, 'r');
  try {
    const header = Buffer.alloc(sqliteHeader.length);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    assert.equal(bytesRead, header.length, 'Installed database header is truncated');
    return header;
  } finally {
    await file.close();
  }
}

function hasCredential(account) {
  assert.match(account, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
  const target = `${account}.com.900labs.crm.app-lock.v1`;
  // cmdkey lists metadata only. Keep even that output out of the acceptance logs.
  const entries = execFileSync('cmdkey.exe', [`/list:${target}`], {
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  // The /list query header repeats the requested target even when absent.
  // Require an actual entry and its type on the English hosted runner.
  const found = entries.split(/\r?\n/).some((line) =>
    /^\s*Target:\s*/i.test(line) && line.trimEnd().toLowerCase().endsWith(target.toLowerCase()));
  const generic = /^\s*Type:\s*Generic\s*$/im.test(entries);
  assert.equal(found, generic, 'Unexpected Credential Manager metadata for the app lock');
  if (!found) assert.match(entries.toLowerCase(), /none|no credentials|not found/, 'Unrecognized empty credential result');
  return found;
}

async function lockWorkspace(page, gateInput) {
  // The native lock event destroys this document, possibly before the IPC result arrives.
  await page.evaluate(() => {
    const invoke = window.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== 'function') throw new Error('Native Tauri bridge unavailable');
    void invoke('lock_workspace').catch(() => {});
  });
  await page.locator(gateInput).waitFor({ state: 'visible', timeout: 20_000 });
}

async function verifyBackupGuards(page) {
  const grant_id = randomUUID();
  await invoke(page, 'create_local_backup', { grant_id }, invalidGrant);
  await invoke(page, 'validate_local_backup', { grant_id }, invalidGrant);
  await invoke(page, 'restore_local_backup_to_app_data', {
    grant_id, confirm_destructive_restore: false,
  }, 'Local restore is destructive and requires explicit confirmation');
  await invoke(page, 'restore_local_backup_to_app_data', {
    grant_id, confirm_destructive_restore: true,
  }, invalidGrant);
}

async function verifyNetworkBookmarkGuard(page) {
  const { contacts } = await invoke(page, 'list_contacts');
  const contact = contacts.find(({ email }) => /^win\d+@example\.test$/.test(email));
  assert.ok(contact, 'The installed contact acceptance fixture is required for the bookmark check');
  const entity = { entity_type: 'contact', entity_id: contact.id };
  const link = await invoke(page, 'create_entity_link', {
    ...entity, title: 'Synthetic Windows network bookmark', kind: 'path',
    target: `\\\\localhost\\900crm-acceptance-${randomUUID()}\\document.pdf`,
  });
  try {
    await invoke(page, 'open_local_bookmark', {
      ...entity, link_id: link.id,
    }, 'Network and device paths are unsupported');
  } finally {
    await invoke(page, 'delete_entity_link', { id: link.id });
  }
}

export async function runRecovery(page, { relaunch } = {}) {
  const checks = [];
  assert.deepEqual(await invoke(page, 'get_protection_status'), unprotected);
  await verifyBackupGuards(page);
  checks.push('Native IPC: backup creation, validation and restore require picker grants, and restore requires confirmation');
  await verifyNetworkBookmarkGuard(page);
  checks.push('Native IPC: rejected a loopback UNC document bookmark before opening it');

  const app_lock_code = randomBytes(24).toString('hex');
  const withAppLock = { ...unprotected, app_lock_enabled: true };
  const marker = dataPath('.900crm-app-lock');
  const before = await invoke(page, 'get_dashboard_stats');
  let account;
  try {
    assert.deepEqual(await invoke(page, 'enable_app_lock', { app_lock_code }), withAppLock);
    account = await readFile(marker, 'utf8');
    assert.ok(hasCredential(account), 'Windows Credential Manager has no entry for the synthetic app lock');
    checks.push('Native IPC and Windows Credential Manager: app lock created a matching credential');
    const gateInput = '#unlock-app-lock-code';
    if (relaunch) {
      page = await relaunch();
      await page.locator(gateInput).waitFor({ state: 'visible', timeout: 20_000 });
      assert.equal(await readFile(marker, 'utf8'), account, 'App lock marker changed during restart');
      assert.ok(hasCredential(account), 'Windows Credential Manager has no app lock entry after restart');
    } else {
      await lockWorkspace(page, gateInput);
    }
    assert.deepEqual(await invoke(page, 'get_protection_status'), { ...withAppLock, locked: true });
    await invoke(page, 'get_dashboard_stats', {}, 'workspace_locked');
    await invoke(page, 'unlock_workspace', {}, 'app_lock_code_required');
    await invoke(page, 'unlock_workspace', { app_lock_code: randomBytes(24).toString('hex') }, 'app_lock_code_rejected');
    assert.deepEqual(await invoke(page, 'unlock_workspace', { app_lock_code }), withAppLock);
    assert.deepEqual(await invoke(page, 'get_dashboard_stats'), before);
    checks.push(`Native IPC: app lock blocked CRM reads, rejected missing and wrong codes, and reopened the same data after ${relaunch ? 'app restart' : 'locking'}`);
  } finally {
    const status = await invoke(page, 'get_protection_status');
    if (status.locked) await invoke(page, 'unlock_workspace', { app_lock_code });
    if (status.app_lock_enabled) {
      assert.deepEqual(await invoke(page, 'disable_app_lock', { app_lock_code }), unprotected);
    }
  }
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  assert.ok(!hasCredential(account), 'Windows Credential Manager retained the synthetic app lock credential');
  checks.push('Native IPC and Windows Credential Manager: authorized removal cleared the app lock marker and credential');
  return checks;
}

// Workspace encryption has no disable command. Run this only on a disposable installed profile.
export async function runEncryptedRecovery(page, { relaunch } = {}) {
  const checks = [];
  assert.deepEqual(await invoke(page, 'get_protection_status'), unprotected);
  assert.deepEqual(await databaseHeader(), sqliteHeader);
  const passphrase = randomBytes(24).toString('hex');
  const first_name = `Recovery-${randomUUID()}`;
  const { id } = await invoke(page, 'create_contact', {
    contact_type: 'person', first_name, last_name: 'Synthetic',
  });
  assert.ok(id, 'The synthetic encryption fixture has no contact ID');
  const encrypted = { ...unprotected, workspace_encrypted: true };
  assert.deepEqual(await invoke(page, 'enable_workspace_encryption', { passphrase }), encrypted);
  assert.notDeepEqual(await databaseHeader(), sqliteHeader, 'The database still has a plaintext SQLite header');
  assert.equal((await invoke(page, 'get_contact', { id })).first_name, first_name);
  checks.push('Native IPC and database file: enabled workspace encryption and preserved a synthetic contact');

  const gateInput = '#unlock-workspace-passphrase';
  if (relaunch) {
    page = await relaunch();
    await page.locator(gateInput).waitFor({ state: 'visible', timeout: 20_000 });
  } else {
    await lockWorkspace(page, gateInput);
  }
  assert.deepEqual(await invoke(page, 'get_protection_status'), { ...encrypted, locked: true });
  await invoke(page, 'get_contact', { id }, 'workspace_locked');
  await invoke(page, 'unlock_workspace', {}, 'workspace_passphrase_required');
  await invoke(page, 'unlock_workspace', { passphrase: randomBytes(24).toString('hex') }, 'workspace_passphrase_rejected');
  assert.deepEqual(await invoke(page, 'unlock_workspace', { passphrase }), encrypted);
  assert.equal((await invoke(page, 'get_contact', { id })).first_name, first_name);
  checks.push(`Native IPC: encrypted workspace rejected missing and wrong passphrases and reopened the same contact after ${relaunch ? 'app restart' : 'locking'}`);
  return checks;
}

async function digest(path) {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

async function createBackupContact(page, marker) {
  const { id } = await invoke(page, 'create_contact', {
    contact_type: 'person', first_name: 'Synthetic Windows', last_name: marker,
  });
  assert.ok(id, 'The backup fixture contact has no ID');
  return id;
}

// This restores the disposable job workspace to a snapshot taken in this test.
export async function runBackup(page) {
  const { withPicker, withRestoreConfirmation } = await import('./windows-dialog.mjs');
  assert.deepEqual(await invoke(page, 'get_protection_status'), unprotected);
  assert.equal((await invoke(page, 'list_contacts')).total, 0, 'Backup acceptance requires a fresh synthetic workspace');
  const folder = await mkdtemp(join(tmpdir(), '900crm-backup-'));
  const backupDatabase = join(folder, '900crm.db');
  const backupMetadata = join(folder, 'metadata.json');
  const passphrase = randomBytes(24).toString('hex');
  const wrongPassphrase = randomBytes(24).toString('hex');
  const checks = [];

  try {
    const saved = await createBackupContact(page, 'Before Backup');
    await page.evaluate(() => { window.location.hash = '/settings'; });
    await page.locator('#settings-tab-data').click();
    const panel = page.locator('.backup-panel');
    const success = panel.locator('.backup-status--success');
    await panel.getByLabel('Encrypt this backup', { exact: true }).check();
    await panel.locator('#backup-create-passphrase').fill(passphrase);
    await panel.locator('#backup-create-confirmation').fill(passphrase);
    await withPicker(page, folder, () => panel.getByRole('button', { name: 'Create Backup', exact: true }).click());
    await expect(success).toContainText('Backup created at');
    const metadata = JSON.parse(await readFile(backupMetadata, 'utf8'));
    assert.equal(metadata.encrypted, true);
    assert.equal(metadata.database_file, '900crm.db');
    assert.notDeepEqual(await databaseHeader(backupDatabase), sqliteHeader, 'The backup has a plaintext SQLite header');
    const backupHashes = await Promise.all([digest(backupDatabase), digest(backupMetadata)]);
    checks.push('UI and native folder picker: created and inspected a separately encrypted backup');

    const added = await createBackupContact(page, 'After Backup');
    const contactIds = async () => (await invoke(page, 'list_contacts')).contacts.map(({ id }) => id).sort();
    const both = [saved, added].sort();
    assert.deepEqual(await contactIds(), both);
    await withPicker(page, folder, () => panel.getByRole('button', { name: 'Choose Folder', exact: true }).click());
    const restorePassphrase = panel.locator('#backup-restore-passphrase');
    const validate = panel.getByRole('button', { name: 'Validate Backup', exact: true });
    const restore = panel.getByRole('button', { name: 'Restore Backup', exact: true });
    await expect(restore).toBeDisabled();
    await restorePassphrase.fill(wrongPassphrase);
    await validate.click();
    await expect(panel.locator('.backup-status--error')).toHaveText('Enter the correct passphrase for this backup and try again.');
    await expect(restore).toBeDisabled();
    await restorePassphrase.fill(passphrase);
    await validate.click();
    await expect(success).toContainText('Backup validated from');
    await expect(restore).toBeEnabled();
    checks.push('UI: rejected the wrong backup passphrase and enabled restore only after validation');

    await withRestoreConfirmation(page, false, () => restore.click());
    await expect(success).toHaveText('Restore cancelled');
    assert.deepEqual(await contactIds(), both, 'Cancelling restore must keep both synthetic contacts');
    checks.push('UI and native confirmation: cancelling restore kept both contacts');

    await withRestoreConfirmation(page, true, () => restore.click());
    await expect(success).toContainText('Backup restored to');
    assert.deepEqual(await contactIds(), [saved], 'Confirmed restore must keep only the backed-up contact');
    assert.equal((await invoke(page, 'get_contact', { id: saved })).last_name, 'Before Backup');
    assert.deepEqual(await invoke(page, 'get_protection_status'), unprotected);
    assert.deepEqual(await databaseHeader(), sqliteHeader);
    assert.deepEqual(await Promise.all([digest(backupDatabase), digest(backupMetadata)]), backupHashes);
    checks.push('UI and native confirmation: confirmed restore recovered the snapshot and kept the source backup and destination protection unchanged');
    return checks;
  } catch (error) {
    // Playwright action errors can include the value passed to fill().
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.replaceAll(passphrase, '[redacted]').replaceAll(wrongPassphrase, '[redacted]'));
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

// SQLCipher encryption has no disable command. Run this in its own fresh hosted job.
export async function runCombined(page, { relaunch }) {
  assert.equal(process.platform, 'win32', 'Combined protection acceptance requires Windows');
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Combined protection acceptance requires GitHub Actions');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'Combined protection acceptance requires a disposable runner');
  assert.ok(process.env.APPDATA, 'APPDATA is required for installed workspace file checks');
  assert.equal(typeof relaunch, 'function', 'A native installed-app relaunch is required');

  const marker = dataPath('.900crm-app-lock');
  const encryptedOnly = { ...unprotected, workspace_encrypted: true };
  const protectedAndOpen = { ...encryptedOnly, app_lock_enabled: true };
  const protectedAndLocked = { ...protectedAndOpen, locked: true };
  assert.deepEqual(await invoke(page, 'get_protection_status'), unprotected);
  assert.equal((await invoke(page, 'list_contacts')).total, 0, 'Combined protection acceptance requires a fresh synthetic workspace');
  assert.ok((await databaseHeader()).equals(sqliteHeader), 'Fresh workspace should start with a plaintext SQLite header');

  const app_lock_code = randomBytes(24).toString('hex');
  const passphrase = randomBytes(24).toString('hex');
  const first_name = 'Synthetic Windows';
  const last_name = 'Combined Protection';
  const { id } = await invoke(page, 'create_contact', { contact_type: 'person', first_name, last_name });
  assert.ok(id, 'The combined protection fixture has no contact ID');

  const checks = [];
  let account;
  try {
    assert.deepEqual(await invoke(page, 'enable_app_lock', { app_lock_code }), { ...unprotected, app_lock_enabled: true });
    account = await readFile(marker, 'utf8');
    assert.ok(hasCredential(account), 'Windows Credential Manager has no synthetic app lock entry');
    assert.deepEqual(await invoke(page, 'enable_workspace_encryption', { passphrase }), protectedAndOpen);
    assert.ok(!(await databaseHeader()).equals(sqliteHeader), 'Combined protection must encrypt the workspace database');
    checks.push('Native IPC, Windows Credential Manager and database file: enabled both protections in the same workspace');

    page = await relaunch();
    await page.locator('#unlock-app-lock-code').waitFor({ state: 'visible', timeout: 20_000 });
    await page.locator('#unlock-workspace-passphrase').waitFor({ state: 'visible', timeout: 20_000 });
    assert.ok((await readFile(marker, 'utf8')) === account, 'The synthetic app lock marker changed during restart');
    assert.ok(hasCredential(account), 'Windows Credential Manager lost the synthetic credential during restart');
    assert.deepEqual(await invoke(page, 'get_protection_status'), protectedAndLocked);
    await invoke(page, 'get_contact', { id }, 'workspace_locked');

    for (const [credentials, reason] of [
      [{ passphrase }, 'app_lock_code_required'],
      [{ app_lock_code }, 'workspace_passphrase_required'],
      [{ app_lock_code: randomBytes(24).toString('hex'), passphrase }, 'app_lock_code_rejected'],
      [{ app_lock_code, passphrase: randomBytes(24).toString('hex') }, 'workspace_passphrase_rejected'],
    ]) {
      await invoke(page, 'unlock_workspace', credentials, reason);
      await invoke(page, 'get_contact', { id }, 'workspace_locked');
    }
    assert.deepEqual(await invoke(page, 'unlock_workspace', { app_lock_code, passphrase }), protectedAndOpen);
    const contact = await invoke(page, 'get_contact', { id });
    assert.equal(contact.first_name, first_name);
    assert.equal(contact.last_name, last_name);
    checks.push('WebView gate and native IPC: both protections persisted across restart, each missing or wrong input kept CRM reads locked, and the correct pair recovered the same contact');
  } finally {
    if (!page.isClosed()) {
      const state = await invoke(page, 'get_protection_status');
      if (state.app_lock_enabled) {
        if (state.locked) await invoke(page, 'unlock_workspace', { app_lock_code, passphrase });
        const remaining = await invoke(page, 'disable_app_lock', { app_lock_code });
        assert.deepEqual(remaining, { ...state, app_lock_enabled: false, locked: false });
      }
    }
  }

  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  assert.ok(!hasCredential(account), 'Windows Credential Manager retained the synthetic credential');
  assert.deepEqual(await invoke(page, 'get_protection_status'), encryptedOnly);
  assert.ok(!(await databaseHeader()).equals(sqliteHeader), 'Removing app lock must leave the workspace database encrypted');
  checks.push('Native IPC and Windows Credential Manager: removed the app lock credential and left the workspace encrypted');
  return checks;
}
