import type { Page, Request } from '@playwright/test';
import { expect, loadHashRoute, test } from './tauri-shim';

const workspacePassphrase = ' synthetic workspace passphrase ';
const appLockCode = 'synthetic app lock code';
const backupPassphrase = ' synthetic backup passphrase ';

async function expectNoWorkspaceMounted(page: Page) {
  await expect(page.locator('.app-shell')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const unexpected = await page.evaluate(() => window.__crmSmokeCalls.filter((command) =>
    !['get_protection_status', 'unlock_workspace'].includes(command) && !command.startsWith('plugin:event|')));
  expect(unexpected).toEqual([]);
}

async function enableAppLock(page: Page) {
  const settings = page.getByRole('region', { name: 'Workspace protection' });
  await settings.getByRole('button', { name: 'Enable app lock', exact: true }).click();
  const enable = settings.getByRole('form', { name: 'Enable app lock' });
  await enable.getByLabel('App lock code', { exact: true }).fill(appLockCode);
  await enable.getByLabel('Confirm app lock code').fill(appLockCode);
  await enable.getByRole('button', { name: 'Enable app lock' }).click();
  await expect(settings.getByRole('status')).toHaveText('App lock enabled');
}

async function rejectNextProtectionCommand(page: Page, command: string, reason: string) {
  await page.evaluate(({ command, reason }) => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    bridge.invoke = async (name, args) => {
      if (name === command) {
        bridge.invoke = invoke;
        throw new Error(reason);
      }
      return invoke(name, args);
    };
  }, { command, reason });
}

test('withholds the CRM when workspace status fails and opens only after a successful retry', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.addInitScript(() => sessionStorage.setItem('900crm.browser-smoke.fail-protection', 'yes'));
  await page.goto('/#/contacts');
  await expect(page.getByRole('alert')).toHaveText('900CRM could not check workspace protection.');
  await expectNoWorkspaceMounted(page);
  await page.evaluate(() => sessionStorage.removeItem('900crm.browser-smoke.fail-protection'));
  await page.getByRole('button', { name: 'Check workspace status' }).click();
  await expect(page.getByRole('heading', { name: 'Contacts', level: 1 })).toBeVisible();
  await assertNoConsoleErrors();
});

test('coalesces the workspace lock event and toolbar reply and requires both credentials', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.addInitScript(() => sessionStorage.setItem('900crm.browser-smoke.lock-events', 'yes'));
  await loadHashRoute(page, '/settings/data');
  const settings = page.getByRole('region', { name: 'Workspace protection' });
  const lock = page.getByRole('button', { name: 'Lock now' });
  await expect(lock).toHaveCount(0);

  await settings.getByRole('button', { name: 'Encrypt workspace', exact: true }).click();
  const encrypt = settings.getByRole('form', { name: 'Encrypt workspace' });
  await encrypt.getByLabel('Workspace passphrase').fill(workspacePassphrase);
  await encrypt.getByLabel('Confirm passphrase').fill(workspacePassphrase + 'mismatch');
  await encrypt.getByRole('button', { name: 'Encrypt workspace' }).click();
  await expect(encrypt.getByRole('alert')).toHaveText('The two entries do not match.');
  expect(await page.evaluate(() => window.__crmSmokeCalls.includes('enable_workspace_encryption'))).toBe(false);
  await encrypt.getByLabel('Confirm passphrase').fill(workspacePassphrase);
  await encrypt.getByRole('button', { name: 'Encrypt workspace' }).click();
  await expect(settings.getByRole('status')).toHaveText('Workspace database encrypted');

  await enableAppLock(page);

  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contacts' }).click();
  const search = page.locator('.top-bar input[type="search"]');
  await search.fill('Private in-progress search');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    const steps: string[] = [];
    bridge.invoke = async (command, args) => {
      if (command === 'plugin:event|unlisten' && args?.event === 'workspace-locked') {
        steps.push('listener removed');
      }
      const result = await invoke(command, args);
      if (command === 'lock_workspace') {
        steps.push('lock reply delivered');
        sessionStorage.setItem('900crm.browser-smoke.lock-steps', JSON.stringify(steps));
      }
      return result;
    };
  });
  const documentRequests: string[] = [];
  const trackDocumentRequest = (request: Request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documentRequests.push(request.url());
    }
  };
  page.on('request', trackDocumentRequest);
  await lock.click();

  const gate = page.getByTestId('workspace-gate');
  await expect(gate.getByRole('heading', { name: 'Workspace locked' })).toBeVisible();
  await expect(page).toHaveURL(/#\/$/);
  await expectNoWorkspaceMounted(page);
  expect(documentRequests).toHaveLength(1);
  page.off('request', trackDocumentRequest);
  expect(await page.evaluate(() => sessionStorage.getItem('900crm.browser-smoke.lock-steps')))
    .toBe(JSON.stringify(['listener removed', 'lock reply delivered']));
  await page.reload();
  await expect(gate.getByRole('heading', { name: 'Workspace locked' })).toBeVisible();
  await expectNoWorkspaceMounted(page);

  const workspace = gate.getByLabel('Workspace passphrase');
  const code = gate.getByLabel('App lock code');
  const unlock = gate.getByRole('button', { name: 'Unlock workspace' });
  await expect(workspace).toBeFocused();
  for (const [passphrase, lockCode] of [
    ['incorrect workspace passphrase', appLockCode],
    [workspacePassphrase, 'incorrect app lock code'],
  ]) {
    await workspace.fill(passphrase);
    await code.fill(lockCode);
    await unlock.click();
    await expect(gate.getByRole('alert')).toContainText('900CRM could not unlock the workspace.');
    await expect(workspace).toHaveValue('');
    await expect(code).toHaveValue('');
    await expectNoWorkspaceMounted(page);
  }

  await workspace.fill(workspacePassphrase);
  await code.fill(appLockCode);
  await unlock.click();
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  await expect(search).toHaveValue('');
  await expect(gate).toHaveCount(0);
  await assertNoConsoleErrors();
});

test('discards the open document when checking status confirms a lock whose reply was lost', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/settings/data');
  await enableAppLock(page);

  const contacts = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contacts' });
  await contacts.click();
  await page.locator('.page-header').getByRole('button', { name: 'Add Contact' }).click();
  const contact = page.getByRole('dialog', { name: 'Add Contact' });
  await contact.getByLabel('First Name').fill('Protected');
  await contact.getByLabel('Last Name').fill('Fixture');
  await contact.getByRole('button', { name: 'Save' }).click();
  const contactRow = page.getByText('Protected Fixture', { exact: true });
  await expect(contactRow).toBeVisible();

  const search = page.getByLabel('Search contacts…');
  await search.fill('Synthetic private filter');
  await expect(contactRow).toHaveCount(0);
  await page.evaluate(() => {
    document.documentElement.dataset.crmSmokeOpenWorkspace = 'yes';
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === 'lock_workspace') throw new Error('Fixture lock reply lost');
      return result;
    };
  });
  await page.getByRole('button', { name: 'Lock now' }).click();

  const gate = page.getByTestId('workspace-gate');
  await expect(gate.getByRole('alert')).toContainText('Check the workspace status to continue.');
  await expect(page.locator('.app-shell')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-crm-smoke-open-workspace', 'yes');
  await expect(page).toHaveURL(/#\/contacts$/);
  await gate.getByRole('button', { name: 'Check workspace status' }).click();

  await expect(gate.getByRole('heading', { name: 'Workspace locked' })).toBeVisible();
  await expect(page).toHaveURL(/#\/$/);
  await expectNoWorkspaceMounted(page);
  await expect(page.locator('html')).not.toHaveAttribute('data-crm-smoke-open-workspace', 'yes');
  const code = gate.getByLabel('App lock code');
  await expect(code).toHaveValue('');
  await code.fill(appLockCode);
  await gate.getByRole('button', { name: 'Unlock workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  await contacts.click();
  await expect(search).toHaveValue('');
  await expect(contactRow).toBeVisible();
  await assertNoConsoleErrors();
});

test('uses the app lock independently and requires its code to turn it off', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/settings/data');
  const settings = page.getByRole('region', { name: 'Workspace protection' });
  const lock = page.getByRole('button', { name: 'Lock now' });

  await enableAppLock(page);
  await expect(lock).toBeVisible();
  await lock.click();

  const gate = page.getByTestId('workspace-gate');
  await expect(gate.getByLabel('App lock code')).toBeVisible();
  await expect(gate.getByLabel('Workspace passphrase')).toHaveCount(0);
  await rejectNextProtectionCommand(page, 'unlock_workspace', 'keychain_unavailable');
  await gate.getByLabel('App lock code').fill(appLockCode);
  await gate.getByRole('button', { name: 'Unlock workspace' }).click();
  await expect(gate.getByRole('alert')).toContainText('could not access your system keychain');
  await expectNoWorkspaceMounted(page);
  await rejectNextProtectionCommand(page, 'unlock_workspace', 'app_lock_retry_later');
  await gate.getByLabel('App lock code').fill(appLockCode);
  await gate.getByRole('button', { name: 'Unlock workspace' }).click();
  await expect(gate.getByRole('alert')).toContainText('Too many app lock attempts.');
  await expectNoWorkspaceMounted(page);
  await gate.getByLabel('App lock code').fill(appLockCode);
  await gate.getByRole('button', { name: 'Unlock workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();

  await loadHashRoute(page, '/settings/data');
  await settings.getByRole('button', { name: 'Disable app lock', exact: true }).click();
  const disable = settings.getByRole('form', { name: 'Disable app lock' });
  await disable.getByLabel('App lock code').fill('incorrect lock code');
  await disable.getByRole('button', { name: 'Disable app lock' }).click();
  await expect(disable.getByRole('alert')).toContainText('could not change workspace protection');
  await expect(lock).toBeVisible();
  await rejectNextProtectionCommand(page, 'disable_app_lock', 'app_lock_retry_later');
  await disable.getByLabel('App lock code').fill(appLockCode);
  await disable.getByRole('button', { name: 'Disable app lock' }).click();
  await expect(disable.getByRole('alert')).toContainText('Too many app lock attempts.');
  await expect(lock).toBeVisible();
  await disable.getByLabel('App lock code').fill(appLockCode);
  await disable.getByRole('button', { name: 'Disable app lock' }).click();
  await expect(settings.getByRole('status')).toHaveText('App lock disabled');
  await expect(lock).toHaveCount(0);
  await assertNoConsoleErrors();
});

test('preserves a confirmed protected restore result when its pipeline refresh fails', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/settings/data');
  await page.getByRole('checkbox', { name: 'Encrypt this backup' }).check();
  await page.getByLabel('New backup passphrase').fill(backupPassphrase);
  await page.getByLabel('Confirm backup passphrase').fill('Different confirmation');
  await page.getByRole('button', { name: 'Create Backup', exact: true }).click();
  const feedback = page.locator('.backup-panel').getByRole('status');
  await expect(feedback).toHaveText('The two entries do not match.');
  await page.getByLabel('Confirm backup passphrase').fill(backupPassphrase);
  await page.getByRole('button', { name: 'Create Backup', exact: true }).click();
  await expect(page.locator('.backup-status--success')).toContainText('/mock/backup_create');
  await expect(feedback).toBeEmpty();
  await expect(page.getByLabel('New backup passphrase')).toHaveValue('');
  await expect(page.getByLabel('Confirm backup passphrase')).toHaveValue('');

  await page.getByRole('button', { name: 'Choose Folder', exact: true }).click();
  const validate = page.getByRole('button', { name: 'Validate Backup', exact: true });
  const restore = page.getByRole('button', { name: 'Restore Backup', exact: true });
  const passphrase = page.getByLabel('Backup passphrase', { exact: true });
  const backupError = page.locator('.backup-status--error');
  await validate.click();
  await expect(backupError).toContainText('Enter the correct passphrase');
  await expect(validate).toBeEnabled();
  await expect(restore).toBeDisabled();

  await passphrase.fill('incorrect backup passphrase');
  await validate.click();
  await expect(backupError).toContainText('Enter the correct passphrase');
  await expect(restore).toBeDisabled();
  await expect(passphrase).toHaveValue('');

  await passphrase.fill(backupPassphrase);
  await validate.click();
  await expect(page.getByLabel('Backup metadata')).toContainText('Backup encryption');
  await expect(restore).toBeEnabled();
  await passphrase.fill('changed after validation');
  await expect(restore).toBeDisabled();

  await passphrase.fill(backupPassphrase);
  await validate.click();
  page.once('dialog', (dialog) => dialog.dismiss());
  await restore.click();
  await expect(page.locator('.backup-status--success')).toHaveText('Restore cancelled');
  expect(await page.evaluate(() => window.__crmSmokeCalls.includes('restore_local_backup_to_app_data'))).toBe(false);

  // The packaged dialog plugin replaces the browser's blocking confirm with a Promise.
  await page.evaluate(() => {
    const original = window.confirm;
    Object.assign(window, {
      confirm: () => new Promise<boolean>((resolve) => {
        window.addEventListener('decline-restore', () => {
          window.confirm = original;
          resolve(false);
        }, { once: true });
        document.documentElement.dataset.restorePending = 'true';
      }),
    });
  });
  await restore.click();
  await expect(page.locator('html')).toHaveAttribute('data-restore-pending', 'true');
  await expect(page.getByTitle('Restore is destructive and requires validation plus confirmation.')).toBeDisabled();
  expect(await page.evaluate(() => window.__crmSmokeCalls.includes('restore_local_backup_to_app_data'))).toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event('decline-restore')));
  await expect(page.locator('.backup-status--success')).toHaveText('Restore cancelled');
  await expect(restore).toBeEnabled();
  expect(await page.evaluate(() => window.__crmSmokeCalls.includes('restore_local_backup_to_app_data'))).toBe(false);

  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    let restored = false;
    bridge.invoke = async (command, args) => {
      if (restored && command === 'get_pipeline_summary') throw new Error('Fixture pipeline refresh interrupted');
      const result = await invoke(command, args);
      if (command === 'restore_local_backup_to_app_data') restored = true;
      return result;
    };
  });
  page.once('dialog', (dialog) => dialog.accept());
  await restore.click();
  await expect(page.locator('.backup-status--error')).toContainText('The backup was restored, but the workspace could not refresh: Fixture pipeline refresh interrupted.');
  await expect(page.locator('.backup-status--success')).toContainText('/mock/restored.db');
  await expect(passphrase).toHaveCount(0);
  await expect(restore).toBeDisabled();
  await assertNoConsoleErrors();
});
