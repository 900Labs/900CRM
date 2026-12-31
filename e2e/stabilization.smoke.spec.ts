import { expect, loadHashRoute, test } from './tauri-shim';

test('finds deal 501 in Pipeline and Reports and reapplies its saved owner', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__!.invoke;
    const deal = await invoke('create_deal', {
      title: 'Oldest rollout', owner: 'North', value: 250, stage: 'Proposal',
    }) as { id: string };
    await invoke('create_activity', {
      activity_type: 'visit', title: 'Site appointment', deal_id: deal.id, due_date: '2099-12-01',
    });
    const key = '900crm.browser-smoke.state';
    const state = JSON.parse(localStorage.getItem(key)!);
    const oldest = state.deals[0];
    const now = new Date().toISOString();
    state.deals = Array.from({ length: 500 }, (_, i) => ({
      ...oldest, title: 'Recent ' + i, owner: 'South', id: 'recent-' + i,
      created_at: now, updated_at: now, stage: 'Closed Won',
    }));
    state.deals.push({ ...oldest, created_at: '2020-01-01T12:00:00Z', updated_at: '2020-01-01T12:00:00Z' });
    localStorage.setItem(key, JSON.stringify(state));
  });

  await loadHashRoute(page, '/pipeline');
  await page.getByLabel('Filter by owner').fill('North');
  await expect(page.getByRole('button', { name: /Oldest rollout/ })).toBeVisible();

  await loadHashRoute(page, '/reports');
  const stale = page.getByTestId('stale-deal-report');
  await expect(stale.getByRole('button', { name: 'Oldest rollout' })).toBeVisible();
  await expect(stale.getByText('Site appointment')).toBeVisible();
  await page.getByLabel('Filter by owner').fill('North');
  await page.getByLabel('View name').fill('Northern accounts');
  await page.getByRole('button', { name: 'Save view' }).click();
  const saved = page.getByLabel('Saved view', { exact: true });
  await expect(saved).toHaveValue(/view-/);
  await loadHashRoute(page, '/reports');
  await saved.selectOption({ label: 'Northern accounts' });
  await expect(page.getByLabel('Filter by owner')).toHaveValue('North');
  await expect(stale.getByText('Site appointment')).toBeVisible();
  await assertNoConsoleErrors();
});

test.describe('timed follow-ups', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('restores a WhatsApp view and reschedules across a clock change at the same local time', async ({
    page, assertNoConsoleErrors,
  }) => {
    await loadHashRoute(page, '/activities/list');
    await page.evaluate(async () => {
      await window.__TAURI_INTERNALS__!.invoke('create_activity', {
        activity_type: 'whatsapp', title: 'Send reminder', due_date: '2030-01-15T00:45:00Z',
      });
    });
    await loadHashRoute(page, '/activities/list');
    const type = page.getByRole('group', { name: 'Type' }).getByRole('button', { name: 'WhatsApp' });
    await type.click();
    await page.getByLabel('View name').fill('Messages');
    await page.getByRole('button', { name: 'Save view' }).click();
    const saved = page.getByLabel('Saved view', { exact: true });
    await expect(saved).toHaveValue(/view-/);
    await loadHashRoute(page, '/activities/list');
    await saved.selectOption({ label: 'Messages' });
    await expect(type).toHaveClass(/active/);
    const date = page.getByLabel('Reschedule', { exact: true });
    await expect(date).toHaveValue('2030-01-14');
    await date.fill('2030-06-14');
    await date.blur();
    await expect.poll(() => page.evaluate(async () => {
      const rows = await window.__TAURI_INTERNALS__!.invoke('list_activities') as { due_date: string }[];
      return new Date(rows[0].due_date).toISOString();
    })).toBe('2030-06-14T23:45:00.000Z');
    await assertNoConsoleErrors();
  });
});

test('keeps backup creation separate from a validated restore selection', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/settings/data');
  const restore = page.getByRole('button', { name: 'Restore Backup', exact: true });
  const validate = page.getByRole('button', { name: 'Validate Backup' });
  const panel = page.locator('.backup-panel');
  const feedback = panel.getByRole('status');
  const restoreWarning = 'Restore is destructive and requires validation plus confirmation.';
  await expect(restore).toHaveAccessibleDescription(restoreWarning);
  await expect(panel).not.toHaveAttribute('aria-live');
  await expect(feedback).toHaveAttribute('aria-live', 'polite');
  await expect(feedback).toHaveAttribute('aria-atomic', 'true');
  await expect(feedback).toBeEmpty();
  await expect(restore).toBeDisabled();
  await page.getByRole('button', { name: 'Create Backup' }).click();
  await expect(page.locator('.backup-status')).toContainText('/mock/backup_create');
  await expect(feedback).toBeEmpty();
  await expect(validate).toBeDisabled();
  await page.getByRole('button', { name: 'Choose Folder' }).click();
  await expect(page.locator('.backup-path')).toHaveText('/mock/backup_restore');
  await expect(restore).toBeDisabled();
  await validate.click();
  await expect(page.getByLabel('Backup metadata')).toContainText('mock');
  await expect(restore).toBeEnabled();
  await restore.focus();
  for (let attempt = 0; attempt < 2; attempt++) {
    const trigger = await restore.elementHandle();
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.keyboard.press('Enter');
    // A changed description on the same node is cached by some native readers.
    await expect.poll(() => trigger.evaluate((button) => button.isConnected)).toBe(false);
    await trigger.dispose();
    await expect(feedback).toHaveText('Restore cancelled');
    await expect(restore).toBeEnabled();
    await expect(restore).toBeFocused();
    await expect(restore).toHaveAccessibleDescription(`Restore cancelled. ${restoreWarning}`);
  }

  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    let attempts = 0;
    bridge.invoke = async (command, args) => {
      if (command === 'restore_local_backup_to_app_data') {
        if (args?.grant_id !== 'chosen-backup_restore' || args?.confirm_destructive_restore !== true) {
          throw new Error('Expected confirmed restore with the selected folder');
        }
        if (++attempts === 1) throw new Error('Fixture workspace in use');
        return { database_path: '/mock/restored.db' };
      }
      if (attempts === 2 && command === 'list_organizations') {
        throw new Error('Fixture refresh interrupted');
      }
      return invoke(command, args);
    };
  });
  page.once('dialog', (dialog) => dialog.accept());
  await restore.click();
  await expect(page.locator('.backup-status--error')).toContainText('Fixture workspace in use');
  await expect(feedback).toBeEmpty();
  await expect(restore).toBeDisabled();
  await expect(validate).toBeDisabled();
  await expect(restore).toHaveAccessibleDescription(restoreWarning);
  await page.getByRole('button', { name: 'Choose Folder' }).click();
  await validate.click();
  page.once('dialog', (dialog) => dialog.accept());
  await restore.click();
  await expect(page.locator('.backup-status--success')).toContainText('/mock/restored.db');
  await expect(page.locator('.backup-status--error')).toContainText('Fixture refresh interrupted');
  await expect(restore).toBeDisabled();
  await assertNoConsoleErrors();
});

test('clears the previous follow-up time after saving a quick activity', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/activities/list');
  const expand = page.locator('.page-header').getByRole('button', { name: 'Add Activity', exact: true });
  const form = page.getByRole('form', { name: 'Add Activity' });
  await expand.click();
  await form.getByLabel('Subject').fill('Review new account');
  await form.getByLabel('Due Date').fill('2030-07-14');
  await form.getByLabel('Due time').fill('13:30');
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(form).toBeHidden();
  await expand.click();
  await form.getByLabel('Due Date').fill('2030-07-15');
  await expect(form.getByLabel('Due time')).toHaveValue('');
  await assertNoConsoleErrors();
});
