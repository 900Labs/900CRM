import { expect, loadHashRoute, test } from './tauri-shim';

test.use({ timezoneId: 'UTC' });

test('reviews a pending activity before one CalDAV publication and clears cancelled credentials', async ({
  page, assertNoConsoleErrors,
}) => {
  const date = '2027-01-31T14:30:00Z';
  const collectionUrl = 'https://calendar.example.test/team/';
  await loadHashRoute(page, '/activities');
  const activityId = await page.evaluate(async (dueDate) => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    const activity = await invoke('create_activity', {
      title: 'Follow up with depot', activity_type: 'task', due_date: dueDate, description: 'Private CRM notes',
    }) as { id: string };
    await invoke('create_activity', { title: 'Stock count', activity_type: 'task', due_date: '2027-02-01' });
    await invoke('create_activity', { title: 'Completed', activity_type: 'task', due_date: dueDate, completed: true });
    await invoke('create_activity', { title: 'Unscheduled', activity_type: 'task' });
    return activity.id;
  }, date);
  await loadHashRoute(page, '/settings/integrations');

  const attempts: unknown[] = [];
  await page.exposeFunction('captureCalendarPublication', (args: unknown) => { attempts.push(args); });
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'publish_activity_to_caldav') {
        await Reflect.get(window, 'captureCalendarPublication')(args);
        return { status: 'published' };
      }
      return invoke(command, args);
    };
  });
  const section = page.getByRole('region', { name: 'CalDAV calendar' });
  await expect(section.getByRole('heading', { name: 'CalDAV calendar' })).toBeVisible();
  expect(await page.evaluate(() => window.__crmSmokeCalls)).not.toContain('list_caldav_publish_candidates');
  await section.getByRole('button', { name: 'Choose an activity' }).press('Enter');
  const picker = section.getByRole('combobox', { name: 'Pending activity' });
  await expect(picker.locator('option')).toHaveCount(3);
  await expect(picker.getByRole('option', { name: /Stock count.*all day/ })).toHaveCount(1);
  await section.getByRole('searchbox', { name: 'Search pending activities' }).fill('depot');
  await section.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(picker.locator('option')).toHaveCount(2);
  await picker.selectOption(activityId);

  await section.getByLabel('Calendar collection URL').fill('http://calendar.example.test/team/');
  await section.getByLabel('Calendar username').fill('calendar-owner');
  await section.getByRole('button', { name: 'Review publication' }).click();
  await expect(section.getByRole('alert')).toContainText('HTTPS collection URL on port 443');
  await section.getByLabel('Calendar collection URL').fill(collectionUrl);
  const review = section.getByRole('button', { name: 'Review publication' });
  await review.press('Enter');
  await expect(section.getByRole('heading', { name: 'Review publication' })).toBeFocused();
  await expect(section.getByText('Follow up with depot', { exact: true })).toBeVisible();
  await expect(section.getByText(collectionUrl, { exact: true })).toBeVisible();
  await expect(section.locator('time')).toHaveAttribute('datetime', date);
  await expect(section.getByText('Private CRM notes')).toHaveCount(0);

  const password = section.getByLabel('App password', { exact: true });
  await password.fill('discarded-synthetic-password');
  await section.getByRole('button', { name: 'Back' }).click();
  await expect(review).toBeFocused();
  expect(attempts).toHaveLength(0);
  await review.press('Enter');
  await expect(password).toHaveValue('');
  await expect(section.getByRole('button', { name: 'Publish activity' })).toBeDisabled();
  await password.fill('test-one-use-synthetic-password');
  await section.getByRole('button', { name: 'Publish activity' }).press('Enter');
  await expect(section.getByRole('status')).toHaveText('Activity published to the calendar.');
  expect(attempts).toEqual([{
    activity_id: activityId,
    collection_url: collectionUrl,
    username: 'calendar-owner',
    password: 'test-one-use-synthetic-password',
    expected_title: 'Follow up with depot',
    expected_due_date: date,
    confirmed: true,
  }]);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])))
    .not.toMatch(/synthetic-password|calendar-owner|calendar\.example\.test/);
  await assertNoConsoleErrors();
});
