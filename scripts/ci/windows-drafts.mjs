import { expect } from '@playwright/test';

// Uses the installed app's real Tauri bridge and only changes records created here.
export async function runDrafts(page) {
  const suffix = Date.now().toString();
  const dealTitle = `Draft deal ${suffix}`;
  const tasks = Array.from({ length: 5 }, (_, i) => `Draft task ${suffix} ${i}`);
  const seeded = await page.evaluate(async ({ dealTitle: title, tasks: names }) => {
    const invoke = globalThis.__TAURI_INTERNALS__?.invoke;
    if (!invoke) throw new Error('Native Tauri bridge unavailable');
    const deal = await invoke('create_deal', { title, value: 100, currency: 'USD' });
    for (let i = 0; i < names.length; i++) {
      await invoke('create_activity', {
        title: names[i], activity_type: 'task', due_date: `2020-01-0${i + 1}`,
      });
    }
    return deal;
  }, { dealTitle, tasks });
  if (!seeded?.id) throw new Error('Native create_deal returned no ID');

  await page.evaluate(() => { globalThis.location.hash = '/activities'; });
  await expect(page.getByRole('tab', { name: 'Day', selected: true })).toBeVisible();
  const search = page.getByRole('combobox', { name: 'Search', exact: true });
  await search.fill(dealTitle);
  await page.getByRole('option', { name: new RegExp(`^${dealTitle}\\b`) }).click();
  const fields = page.getByRole('region', { name: 'Edit deal' });
  const value = fields.getByLabel('Value', { exact: true });
  await expect(page.getByRole('heading', { name: dealTitle, exact: true })).toBeVisible();
  await value.fill('124.50');
  await fields.getByLabel('Stage', { exact: true }).selectOption('qualified');
  await expect(page.locator('.stage-badge')).toHaveText('Qualified');
  await expect(value).toHaveValue(/^124\.50?$/);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await page.evaluate(() => { globalThis.location.hash = '/activities'; });
  await expect(page.getByRole('tab', { name: 'Day', selected: true })).toBeVisible();
  await page.evaluate((id) => { globalThis.location.hash = `/deals/${id}`; }, seeded.id);
  await expect(page.getByRole('heading', { name: dealTitle, exact: true })).toBeVisible();
  await expect(fields.getByLabel('Value', { exact: true })).toHaveValue(/^124\.50?$/);
  await expect(page.locator('.stage-badge')).toHaveText('Qualified');

  await page.evaluate(() => { globalThis.location.hash = '/activities'; });
  const overdue = page.getByTestId('activity-day').getByRole('region', { name: 'Overdue', exact: true });
  const draftRow = overdue.getByRole('listitem').filter({ hasText: tasks[0] });
  const otherRow = overdue.getByRole('listitem').filter({ hasText: tasks[1] });
  await expect(draftRow).toBeVisible();
  await expect(otherRow).toBeVisible();
  await draftRow.getByRole('button', { name: 'Reschedule' }).click();
  const editor = draftRow.getByRole('form', { name: 'Reschedule' });
  await editor.getByLabel('Due Date').fill('2030-02-02');
  await overdue.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const previous = overdue.getByRole('button', { name: 'Previous', exact: true });
  await previous.press('1');
  await expect(page).toHaveURL(/#\/activities$/);
  await previous.click();
  await expect(editor.getByLabel('Due Date')).toHaveValue('2030-02-02');
  await otherRow.getByRole('button', { name: 'Mark Complete' }).click();
  await expect(page.getByTestId('activity-day').getByRole('region', { name: 'Recently completed' })).toContainText(tasks[1]);
  await expect(editor.getByLabel('Due Date')).toHaveValue('2030-02-02');
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await page.keyboard.press('1');
  await expect(page).toHaveURL(/#\/$/);
  return [
    'Native IPC seeded synthetic deal and tasks',
    'UI preserved the unsaved deal amount while changing stage and after saving and reopening',
    'UI preserved reschedule draft across paging, blocked shortcut, and completion of another synthetic task',
  ];
}
