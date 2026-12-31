import { expect, loadHashRoute, test } from './tauri-shim';

test.use({ timezoneId: 'Europe/Stockholm' });

test('an empty day offers the sample workspace, import and backup through Dashboard', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/activities');
  await expect(page.getByRole('tab', { name: 'Day', selected: true })).toBeVisible();
  await page.getByRole('link', { name: 'Open Dashboard' }).click();
  await expect(page).toHaveURL(/#\/$/);
  for (const name of ['Load sample workspace', 'Import data', 'Make a backup']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await assertNoConsoleErrors();
});

test('completes, reopens, reschedules and logs linked work without leaving Day', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.clock.setFixedTime(new Date('2027-01-31T12:00:00Z'));
  await loadHashRoute(page, '/');
  const contactId = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    const contact = await invoke('create_contact', { first_name: 'Nina', last_name: 'Reyes' }) as { id: string };
    for (const [title, due_date] of [
      ['Stock count', '2027-01-31'],
      ['Call depot', '2027-01-31T09:00:00Z'],
      ['Site visit', '2027-01-31T14:00:00Z'],
      ['Quarterly review', '2027-04-01'],
      ['Send terms', null],
    ]) {
      await invoke('create_activity', { activity_type: 'task', title, due_date, contact_id: contact.id });
    }
    return contact.id;
  });
  await loadHashRoute(page, '/activities');
  const day = page.getByRole('tabpanel', { name: 'Day' });
  const group = (name: string) => day.getByRole('region', { name, exact: true });
  const row = (name: string, subject: string) => group(name).getByRole('listitem').filter({ hasText: subject });
  const complete = 'Recently completed';
  await expect(group('Today').locator('.activity-subject')).toHaveText(['Site visit', 'Stock count']);
  await expect(row('Today', 'Site visit').locator('time')).toContainText(/3:00\s*PM/i);
  await expect(row('Overdue', 'Call depot').getByRole('link', { name: 'Open Contact Nina Reyes' })).toBeVisible();

  await row('Overdue', 'Call depot').getByRole('button', { name: 'Reschedule' }).click();
  const editor = day.getByRole('form', { name: 'Reschedule' });
  await expect(editor.getByLabel('Due time')).toHaveValue('10:00');
  await editor.getByRole('button', { name: 'Tomorrow' }).click();
  await expect(editor.getByLabel('Due Date')).toHaveValue('2027-02-01');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(group('Overdue').getByRole('listitem')).toHaveCount(0);
  await expect(group('Up next').locator('.activity-subject')).toHaveText(['Call depot', 'Quarterly review']);
  await expect(row('Up next', 'Call depot').locator('time')).toHaveAttribute('datetime', '2027-02-01T09:00:00.000Z');

  await row('Unscheduled', 'Send terms').getByRole('button', { name: 'Reschedule' }).click();
  await editor.getByLabel('Due Date').fill('2027-01-31');
  await editor.getByLabel('Due time').fill('13:30');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(group('Today').locator('.activity-subject')).toHaveText(['Send terms', 'Site visit', 'Stock count']);
  await row('Today', 'Stock count').getByRole('button', { name: 'Mark Complete' }).click();
  await row(complete, 'Stock count').getByRole('button', { name: 'Mark Incomplete' }).click();
  await expect(row('Today', 'Stock count')).toBeVisible();
  await row('Today', 'Send terms').getByRole('button', { name: 'Mark Complete' }).click();
  await expect(row(complete, 'Send terms').locator('time')).toHaveAttribute('datetime', '2027-01-31T12:00:00.000Z');

  await page.clock.setFixedTime(new Date('2027-01-31T12:01:00Z'));
  const log = page.getByTestId('log-just-happened');
  await log.getByRole('button', { name: 'Log to (Activities only)' }).click();
  await log.getByRole('combobox', { name: 'Log to' }).selectOption('contact:' + contactId);
  await log.getByRole('button', { name: 'WhatsApp' }).click();
  await expect(row(complete, 'WhatsApp')).toContainText('Nina Reyes');
  await expect(page).toHaveURL(/#\/activities$/);
  await page.reload();
  await expect(group(complete).locator('.activity-subject')).toHaveText(['WhatsApp', 'Send terms']);
  await expect(row('Up next', 'Call depot').locator('time')).toHaveAttribute('datetime', '2027-02-01T09:00:00.000Z');
  await row(complete, 'WhatsApp').getByRole('link', { name: 'Open Contact Nina Reyes' }).click();
  await expect(page.getByRole('heading', { name: 'Nina Reyes', exact: true })).toBeVisible();
  await assertNoConsoleErrors();
});

test('shows a new log from the last history page and keeps list filters separate', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.clock.setFixedTime(new Date('2027-01-31T10:00:00Z'));
  await loadHashRoute(page, '/');
  await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    await invoke('create_activity', { title: 'Call depot', activity_type: 'call', due_date: '2027-01-31' });
    for (let index = 0; index < 5; index++) {
      await invoke('create_activity', { title: 'Prior log ' + index, activity_type: 'sms', completed: true });
    }
  });
  await page.clock.setFixedTime(new Date('2027-01-31T10:05:00Z'));
  await loadHashRoute(page, '/activities/list');
  const type = page.getByRole('group', { name: 'Type', exact: true }).getByRole('button', { name: 'SMS' });
  await type.click();
  await expect(page.locator('.activity-subject')).toHaveCount(5);
  await page.getByRole('tab', { name: 'Day' }).click();
  const day = page.getByTestId('activity-day');
  await expect(day.getByText('Call depot')).toBeVisible();
  const recent = day.getByRole('region', { name: 'Recently completed' });
  await recent.getByRole('button', { name: 'Next' }).click();
  await expect(recent.getByRole('listitem')).toHaveCount(2);
  await page.getByTestId('log-just-happened').getByRole('button', { name: 'Visit' }).click();
  await expect(recent.locator('.activity-subject').first()).toHaveText('Visit');
  await recent.getByRole('button', { name: 'Next' }).click();
  await expect(recent.getByRole('listitem')).toHaveCount(3);
  await expect(recent.getByText('Visit')).toHaveCount(0);
  await page.getByRole('tab', { name: 'List' }).click();
  await expect(type).toHaveClass(/active/);
  await expect(page.locator('.activity-subject')).toHaveCount(5);
  await assertNoConsoleErrors();
});

test('completing another task keeps an in-progress Day reschedule open', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.clock.setFixedTime(new Date('2027-01-31T12:00:00Z'));
  await loadHashRoute(page, '/');
  await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    await invoke('create_activity', { title: 'Measure floor', activity_type: 'task', due_date: '2027-01-31' });
    await invoke('create_activity', { title: 'Count boxes', activity_type: 'task', due_date: '2027-01-31' });
  });
  await loadHashRoute(page, '/activities');
  const day = page.getByTestId('activity-day');
  const today = day.getByRole('region', { name: 'Today' });
  const measure = today.getByRole('listitem').filter({ hasText: 'Measure floor' });
  const count = today.getByRole('listitem').filter({ hasText: 'Count boxes' });
  await measure.getByRole('button', { name: 'Reschedule' }).click();
  const editor = measure.getByRole('form', { name: 'Reschedule' });
  await editor.getByLabel('Due Date').fill('2027-02-02');
  await count.getByRole('button', { name: 'Mark Complete' }).click();
  await expect(day.getByRole('region', { name: 'Recently completed' })).toContainText('Count boxes');
  await expect(editor.getByLabel('Due Date')).toHaveValue('2027-02-02');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(day.getByRole('region', { name: 'Up next' })).toContainText('Measure floor');
  await assertNoConsoleErrors();
});

test('paging away from a Day reschedule keeps workspace shortcuts paused until cancel', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.clock.setFixedTime(new Date('2027-01-31T12:00:00Z'));
  await loadHashRoute(page, '/');
  await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    for (const title of ['Measure floor', 'Count boxes', 'Check shelves', 'Sweep aisle']) {
      await invoke('create_activity', { title, activity_type: 'task', due_date: '2027-01-31' });
    }
  });
  await loadHashRoute(page, '/activities');
  const today = page.getByTestId('activity-day').getByRole('region', { name: 'Today' });
  await today.getByRole('button', { name: 'Reschedule' }).first().click();
  const editor = today.getByRole('form', { name: 'Reschedule' });
  await editor.getByLabel('Due Date').fill('2027-02-02');
  await today.getByRole('button', { name: 'Next' }).click();
  await expect(editor).toHaveCount(0);
  const previous = today.getByRole('button', { name: 'Previous' });
  await previous.press('1');
  await expect(page).toHaveURL(/#\/activities$/);
  await previous.click();
  await expect(editor.getByLabel('Due Date')).toHaveValue('2027-02-02');
  await editor.getByLabel('Due Date').press('Escape');
  await expect(editor).toHaveCount(0);
  await page.keyboard.press('1');
  await expect(page).toHaveURL(/#\/$/);
  await assertNoConsoleErrors();
});
