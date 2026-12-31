import { expect, loadHashRoute, test } from './tauri-shim';

test.use({ timezoneId: 'UTC' });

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
  const rows = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    const list = await invoke('list_activities', { limit: 200, offset: 0 }) as Array<{ id: string; title: string; due_date: string }>;
    return list.filter((row) => row.title === 'Monthly stock review');
  });
  expect(rows).toHaveLength(3);
  expect(rows.map((row) => row.due_date.slice(0, 10)).sort()).toEqual(['2028-01-31', '2028-02-29', '2028-03-31']);
  await page.evaluate(async (id) => { await window.__TAURI_INTERNALS__!.invoke('delete_activity', { id }); }, rows[0].id);
  const remaining = await page.evaluate(async () => {
    const list = await window.__TAURI_INTERNALS__!.invoke('list_activities', { limit: 200, offset: 0 }) as Array<{ title: string }>;
    return list.filter((row) => row.title === 'Monthly stock review').length;
  });
  expect(remaining).toBe(2);
  await assertNoConsoleErrors();
});
