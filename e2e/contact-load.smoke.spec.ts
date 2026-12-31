import { expect, loadAppRoot, test } from './tauri-shim';
import { applyCpuProfile, recordSample } from './low-resource';

for (const unrelated of [0, 10_000]) {
  test(`Contacts reads only the visible page with ${unrelated} unrelated activities`, async ({
    page, assertNoConsoleErrors,
  }) => {
    await applyCpuProfile(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadAppRoot(page, '/?contacts-seed=1#/reports');
    await page.evaluate((count) => {
      const stamp = '2025-01-03T08:00:00Z';
      const contacts = Array.from({ length: 51 }, (_, i) => ({
        id: 'c' + i, contact_type: 'person', first_name: 'Test' + String(i).padStart(3, '0'),
        last_name: 'User', org_name: '', email: '', phone: '', address: '', city: '', country: '',
        org_id: null, organization_id: null, notes: '', lifecycle: 'customer', owner: null,
        created_at: stamp, updated_at: stamp, deleted_at: null,
      }));
      const activities = Array.from({ length: count + 2 }, (_, i) => ({
        id: 'a' + i, activity_type: 'task', title: i === 0 ? 'Direct visit' : i === 1 ? 'Linked call' : 'Other',
        description: '', due_date: i === 1 ? '2001-01-01' : '2099-01-03',
        completed: i > 1, contact_id: i === 0 ? 'c0' : null,
        deal_id: null, created_at: stamp, updated_at: stamp,
      }));
      const activityLinks = [{
        id: 'link', activity_id: 'a1', entity_type: 'contact', entity_id: 'c50',
        created_at: stamp, deleted_at: null, device_id: 'fixture',
      }];
      const deals = [{
        id: 'deal', title: 'Active', value: 100, currency: 'USD', stage: 'Lead', probability: 25,
        expected_close: null, contact_id: 'c1', organization_id: null, notes: '', owner: null,
        created_at: stamp, updated_at: stamp,
      }];
      localStorage.setItem('900crm.browser-smoke.state', JSON.stringify({
        nextId: 1, contacts, activities, activityLinks, deals, organizations: [],
      }));
    }, unrelated);

    // Exclude synthetic storage and app startup from workspace timing.
    await loadAppRoot(page, '/?contacts-run=1#/reports');
    // Reports loads lazily and reads its own deal and activity history.
    // Finish those reads before clearing the call log for Contacts.
    await expect(page.locator('.reports-page').getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
    const requests: string[][] = [];
    await page.exposeFunction('captureInsightPage', (ids: string[]) => requests.push(ids));
    await page.evaluate(() => {
      const bridge = window.__TAURI_INTERNALS__!;
      const invoke = bridge.invoke;
      bridge.invoke = async (command, args) => {
        if (command === 'list_contact_insights') {
          await Reflect.get(window, 'captureInsightPage')(args?.contact_ids);
        }
        return invoke(command, args);
      };
      window.__crmSmokeCalls.length = 0;
    });
    const table = page.locator('.contacts-table');
    const rows = table.locator('tbody tr');
    const start = performance.now();
    await page.evaluate(() => { window.location.hash = '#/contacts'; });
    await expect(rows).toHaveCount(50);
    await expect(rows.first()).toContainText('Test000 User');
    const rowsMs = performance.now() - start;
    await expect(rows.first().locator('.next-follow-up')).toContainText('Direct visit');
    const renderMs = performance.now() - start;
    await expect(rows.first().locator('.health-badge')).toHaveText('On Track');
    await expect(rows.nth(1).locator('.health-badge')).toHaveText('Needs Follow-Up');
    await expect(rows.nth(2).locator('.health-badge')).toHaveText('Nurture');
    expect(requests).toEqual([Array.from({ length: 50 }, (_, i) => 'c' + i)]);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('.next-follow-up')).toContainText('Linked call');
    await expect(rows.first().locator('.health-badge')).toHaveText('Overdue');
    expect(requests[1]).toEqual(['c50']);

    const search = page.getByPlaceholder('Search contacts…');
    const filterStart = performance.now();
    await search.fill('Test000');
    await expect(rows.first().locator('.next-follow-up')).toContainText('Direct visit');
    const filterMs = performance.now() - filterStart;
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Test000 User');
    await expect(rows.first().locator('.health-badge')).toHaveText('On Track');
    expect(requests.slice(1)).toEqual([['c50'], ['c0']]);
    const calls = await page.evaluate(() => window.__crmSmokeCalls);
    expect(calls.filter((name) => ['list_activities', 'list_deals', 'list_activity_links_for_activities'].includes(name))).toEqual([]);
    const insightCalls = requests.length;
    await search.clear();
    await expect(rows).toHaveCount(50);
    await expect(rows.first().locator('.next-follow-up')).toContainText('Direct visit');
    // Busy frames can delay delivery of the next key. Keep both timings on the same query.
    const firstKey = performance.now();
    await search.pressSequentially('Test00');
    const lastKey = performance.now();
    await search.press('1');
    // Sample on each animation frame. A retry interval can dwarf the actual update.
    await page.waitForFunction(() => {
      const results = document.querySelectorAll('.contacts-table tbody tr');
      return results.length === 1 && !results[0].closest('[inert], [aria-busy="true"]')
        && results[0].textContent?.includes('Test001 User')
        && results[0].querySelector('.health-badge')?.textContent?.trim() === 'Needs Follow-Up'
        && results[0].lastElementChild?.textContent?.trim() === 'None scheduled';
    });
    const resultReady = performance.now();
    const typedFilterMs = resultReady - lastKey;
    const wholeQueryMs = resultReady - firstKey;
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Test001 User');
    await expect(rows.first().locator('.health-badge')).toHaveText('Needs Follow-Up');
    await expect(rows.first().locator('td').last()).toHaveText('None scheduled');
    await recordSample(page, `contacts-${unrelated}`, { rowsMs, renderMs, filterMs, typedFilterMs, wholeQueryMs, insightCalls });
    await assertNoConsoleErrors();
  });
}
