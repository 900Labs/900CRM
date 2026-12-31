import { expect, loadAppRoot, test } from './tauri-shim';
import { applyCpuProfile, recordSample } from './low-resource';

test.use({ timezoneId: 'UTC' });

test('Day opens 10,007 activities with full details only for the visible rows', async ({
  page, assertNoConsoleErrors,
}) => {
  await applyCpuProfile(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date('2027-01-31T12:00:00Z'));
  await loadAppRoot(page, '/?day-seed=1#/reports');
  await page.evaluate(() => {
    const stamp = '2026-01-01T10:00:00Z';
    const contacts = ['Probe', 'Second'].map((firstName, i) => ({
      id: 'c' + i, contact_type: 'person', first_name: firstName, last_name: 'Person', org_name: '',
      email: '', phone: '', address: '', city: '', country: '', org_id: null, organization_id: null,
      notes: '', lifecycle: 'customer', owner: null, created_at: stamp, updated_at: stamp, deleted_at: null,
    }));
    const deals = Array.from({ length: 601 }, (_, i) => ({
      id: 'd' + i, title: 'Deal ' + i, value: 10, currency: 'USD', stage: 'Lead', probability: 10,
      expected_close: null, contact_id: null, organization_id: null, notes: '', owner: null,
      created_at: stamp, updated_at: stamp,
    }));
    const activities = Array.from({ length: 10_007 }, (_, i) => ({
      id: 'a' + i, activity_type: 'task', title: i === 0 ? 'Probe visible follow-up' : 'Task ' + i,
      description: '', due_date: i < 7 ? '2027-01-31' : '2035-01-01', completed: i >= 7,
      contact_id: i === 1 ? 'c0' : null, deal_id: i === 0 ? 'd0' : null,
      created_at: stamp, updated_at: stamp,
    }));
    const activityLinks = [
      ['a0', 'contact', 'c0'],
      ['a0', 'organization', 'o0'],
      ['a3', 'contact', 'c1'],
    ].map(([activityId, entityType, entityId], i) => ({
      id: 'l' + i, activity_id: activityId, entity_type: entityType, entity_id: entityId,
      created_at: stamp, deleted_at: null, device_id: 'fixture',
    }));
    const organizations = [{ id: 'o0', name: 'Probe Depot', created_at: stamp, updated_at: stamp, deleted_at: null }];
    localStorage.setItem('900crm.browser-smoke.state', JSON.stringify({
      nextId: 1, contacts, activities, activityLinks, deals, organizations,
    }));
  });

  // Include shell startup, fake database parsing, the first usable row and its linked label.
  const start = performance.now();
  await page.goto('/?day-load=1#/activities');
  const day = page.getByTestId('activity-day');
  const today = day.locator('section.today');
  const row = today.getByRole('listitem').filter({ hasText: 'Probe visible follow-up' });
  await expect(row.getByRole('button', { name: 'Mark Complete' })).toBeEnabled();
  const rowsMs = performance.now() - start;
  const label = { name: 'Open Contact Probe Person' };
  await expect(row.getByRole('link', label)).toBeVisible();
  const renderMs = performance.now() - start;
  await expect(row.getByRole('link', { name: 'Open Organization Probe Depot' })).toBeVisible();
  await expect(row.getByRole('link', { name: 'Open Deal Deal 0' })).toBeVisible();
  await expect(today.getByRole('listitem').filter({ hasText: 'Task 1' }).getByRole('link', label)).toBeVisible();
  await expect(today.locator('.count')).toHaveText('7');
  await expect(day.locator('section.completed .count')).toHaveText('10,000');
  await expect(day.getByRole('listitem')).toHaveCount(6);
  const assertCalls = async (pages: number) => {
    const calls = await page.evaluate(() => window.__crmSmokeCalls);
    for (const command of [
      'list_activities', 'list_contacts', 'list_organizations', 'list_deals',
      'get_contact', 'get_organization', 'get_deal',
    ]) {
      expect(calls).not.toContain(command);
    }
    expect(calls.filter((cmd) => cmd === 'list_activity_day_schedule')).toHaveLength(1);
    for (const command of ['get_activity_day_rows', 'list_activity_links_for_activities', 'get_activity_day_labels']) {
      expect(calls.filter((cmd) => cmd === command)).toHaveLength(pages);
    }
  };
  await assertCalls(1);
  const batches: Array<{ command: string; ids: string[] }> = [];
  await page.exposeFunction('captureDayPage', (command: string, ids: string[]) => batches.push({ command, ids }));
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'get_activity_day_rows' || command === 'get_activity_day_labels') {
        await Reflect.get(window, 'captureDayPage')(command, args?.activity_ids);
      }
      return invoke(command, args);
    };
  });
  await today.getByRole('button', { name: 'Next', exact: true }).click();
  const secondLabel = { name: 'Open Contact Second Person' };
  await expect(today.getByRole('listitem').filter({ hasText: 'Task 3' }).getByRole('link', secondLabel)).toBeVisible();
  await expect(row).toHaveCount(0);
  const visibleIds = (await day.locator('.activity-subject').evaluateAll(
    (items) => items.map((item) => item.id.replace('day-subject-', '')),
  )).sort();
  for (const command of ['get_activity_day_rows', 'get_activity_day_labels']) {
    expect(batches.filter((batch) => batch.command === command).map(({ ids }) => ids.sort()))
      .toEqual([visibleIds]);
  }
  await assertCalls(2);
  await recordSample(page, 'day-10007', { rowsMs, renderMs });

  const log = page.getByTestId('log-just-happened');
  await expect(log.getByRole('button', { name: 'SMS' })).toBeEnabled();
  await expect(log.getByRole('combobox', { name: 'Log to' })).toHaveCount(0);
  await log.getByRole('button', { name: 'Log to (Activities only)' }).press('Enter');
  const target = log.getByRole('combobox', { name: 'Log to' });
  await expect(target).toBeFocused();
  await expect(target).toHaveValue('');
  await expect(target.locator('option[value="deal:d600"]')).toHaveText('Deal 600');
  await target.selectOption('contact:c1');
  await log.getByRole('button', { name: 'SMS' }).click();
  await expect(day.getByRole('listitem').filter({ hasText: 'SMS' }).getByRole('link', secondLabel)).toBeVisible();
  await expect(target).toHaveValue('');
  await assertNoConsoleErrors();
});
