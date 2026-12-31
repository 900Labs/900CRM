import { expect, loadHashRoute, test } from './tauri-shim';

test.use({ timezoneId: 'UTC' });

test('a failed deletion preserves the Day task and keyboard focus for retry', async ({ page, assertNoConsoleErrors }) => {
  await loadHashRoute(page, '/');
  await page.evaluate(() => window.__TAURI_INTERNALS__!.invoke('create_activity', {
    activity_type: 'task', title: 'Review stock',
  }));
  await loadHashRoute(page, '/activities');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'delete_activity') {
        bridge.invoke = invoke;
        throw new Error('Storage unavailable');
      }
      return invoke(command, args);
    };
  });
  const remove = page.getByRole('button', { name: /^Delete Review stock/ });
  const confirm = page.getByRole('dialog', { name: 'Confirm' }).getByRole('button', { name: 'Confirm' });
  await remove.press('Enter');
  await confirm.press('Enter');
  await expect(page.getByText(/Failed to delete activity/i)).toBeVisible();
  await expect(remove).toBeFocused();
  await page.keyboard.press('Enter');
  await confirm.press('Enter');
  await expect(remove).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Day' })).toBeFocused();
  await assertNoConsoleErrors();
});

test('creates independent monthly activities from the activity workspace', async ({ page, assertNoConsoleErrors }) => {
  await loadHashRoute(page, '/activities');
  await page.getByRole('button', { name: 'Add Activity (All)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Activity' });
  await dialog.getByLabel('Subject').fill('Monthly stock review');
  await dialog.getByLabel('Due Date').fill('2028-01-31');
  await dialog.getByLabel('Due time').fill('09:30');
  await dialog.getByLabel('Repeat', { exact: true }).selectOption('monthly');
  await dialog.getByLabel('Number of activities (2–52, including the first)').fill('3');
  await expect(dialog.getByText('3 activities: 2028-01-31 to 2028-03-31.')).toBeVisible();
  await expect(dialog.getByText('Each activity is independent.', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('tab', { name: 'List' }).click();
  const rows = page.locator('li.activity-row').filter({ hasText: 'Monthly stock review' });
  await expect(rows).toHaveCount(3);
  for (const date of ['2028-01-31', '2028-02-29', '2028-03-31']) {
    await expect(rows.locator(`time[datetime^="${date}"]`)).toHaveCount(1);
  }
  const february = rows.filter({ has: page.locator('time[datetime^="2028-02-29"]') });
  const deleteFebruary = february.getByRole('button', { name: /Delete Monthly stock review/ });
  await deleteFebruary.focus();
  await page.keyboard.press('Enter');
  let confirmation = page.getByRole('dialog', { name: 'Confirm' });
  await expect(confirmation).toContainText('Only this activity will be deleted');
  await page.keyboard.press('Escape');
  await expect(confirmation).toHaveCount(0);
  await expect(deleteFebruary).toBeFocused();
  await expect(rows).toHaveCount(3);
  await february.getByRole('button', { name: /Delete Monthly stock review/ }).click();
  confirmation = page.getByRole('dialog', { name: 'Confirm' });
  await confirmation.getByRole('button', { name: 'Confirm' }).click();
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole('tab', { name: 'List' })).toBeFocused();
  await expect(rows.locator('time[datetime^="2028-02-29"]')).toHaveCount(0);
  await page.reload();
  await expect(rows).toHaveCount(2);
  await expect(rows.locator('time[datetime^="2028-01-31"]')).toHaveCount(1);
  await expect(rows.locator('time[datetime^="2028-03-31"]')).toHaveCount(1);
  await assertNoConsoleErrors();
});
