import { expect, loadAppRoot, test } from './tauri-shim';

test.use({ timezoneId: 'America/New_York' });

test('Pipeline sorts every stage by next local activity across pages and filters', async ({ page, assertNoConsoleErrors }) => {
  await loadAppRoot(page, '/?pipeline-next-seed=1');
  await page.evaluate(() => {
    const stamp = '2015-07-01T10:00:00Z';
    const deals = Array.from({ length: 501 }, (_, i) => ({
      id: String(i), title: 'Sale ' + i, value: 10, currency: 'USD',
      stage: i === 3 || i === 4 ? 'Qualified' : 'Lead', probability: 25,
      expected_close: null, contact_id: null, organization_id: null, notes: '',
      owner: i < 6 || i === 500 ? 'Field' : 'Office', created_at: stamp, updated_at: stamp,
    }));
    const activity = (id: string, deal: string | null, due: string | null, completed = false) => ({
      id, title: id, activity_type: 'Task', description: '', due_date: due, completed,
      contact_id: null, deal_id: deal, created_at: stamp, updated_at: stamp,
    });
    const activities = [
      activity('Already done', '0', '2015-07-01', true),
      activity('All day', '1', '2015-07-14'),
      activity('Second all-day task', '2', '2015-07-14'),
      activity('After midnight', '2', '2015-07-14T04:30:00Z'),
      activity('Later', '3', '2015-07-15'),
      activity('Unscheduled', '5', null),
      activity('Before midnight', '4', '2015-07-14T03:30:00Z'),
    ];
    const activityLinks = [{
      id: 'shared', activity_id: 'Before midnight', entity_type: 'deal', entity_id: '500',
      created_at: stamp, deleted_at: null, device_id: 'test',
    }];
    localStorage.setItem('900crm.browser-smoke.state', JSON.stringify({
      nextId: 502, contacts: [], organizations: [], deals, activities, activityLinks,
    }));
  });

  await page.goto('/?pipeline-next-run=1#/pipeline');
  const order = page.getByRole('combobox', { name: 'Sort deals' });
  const lead = page.getByTestId('pipeline-column-lead');
  const qualified = page.getByTestId('pipeline-column-qualified');
  await expect(order).toBeEnabled();
  await expect(lead.locator('.deal-name').first()).toHaveText('Sale 0');
  await expect(lead.locator('.col-count')).toHaveText('499');
  await lead.getByTestId('virtual-list').press('End');
  await expect(lead.getByRole('button', { name: /Sale 500/ })).toBeFocused();
  await order.selectOption({ label: 'Next activity' });
  await expect(lead.locator('.deal-name').first()).toHaveText('Sale 500');
  await expect(lead.locator('.deal-next-activity').first()).toContainText('Before midnight');
  await expect(lead.locator('.deal-next-activity').first()).toContainText(/Jul 13, 2015.*11:30/);
  await expect(qualified.locator('.deal-name')).toHaveText(['Sale 4', 'Sale 3']);
  await expect(lead.locator('.col-total-value')).toHaveText('$4,990');

  await page.getByRole('searchbox', { name: 'Filter by owner' }).fill('Field');
  await expect(lead.locator('.deal-name')).toHaveText(['Sale 500', 'Sale 2', 'Sale 1', 'Sale 5', 'Sale 0']);
  await expect(lead.locator('.deal-next-activity').nth(1)).toContainText('After midnight');
  await expect(lead.locator('.deal-next-activity').nth(3)).toContainText('No due date');
  await expect(lead.locator('.deal-next-activity').last()).toContainText('None');
  await expect(lead.locator('.col-total-value')).toHaveText('$50');
  await order.selectOption({ label: 'Default order' });
  await expect(lead.locator('.deal-name')).toHaveText(['Sale 0', 'Sale 1', 'Sale 2', 'Sale 5', 'Sale 500']);
  await expect(qualified.locator('.deal-name')).toHaveText(['Sale 3', 'Sale 4']);
  await expect(lead.locator('.deal-next-activity')).toHaveCount(0);

  // Completing the shared activity moves its lead outside the mounted window.
  await page.getByRole('searchbox', { name: 'Filter by owner' }).fill('');
  await order.selectOption({ label: 'Next activity' });
  const list = lead.getByTestId('virtual-list');
  await list.press('Home');
  await expect(lead.getByRole('button', { name: /Sale 500/ })).toBeFocused();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Sale 500' });
  await drawer.getByTestId('next-step').getByRole('button', { name: 'Mark Complete' }).click();
  await expect(drawer.getByRole('heading', { name: 'Schedule a follow-up' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toBeFocused();
  await expect(lead.locator('.deal-name').first()).toHaveText('Sale 2');
  await expect(qualified.locator('.deal-name')).toHaveText(['Sale 3', 'Sale 4']);
  await assertNoConsoleErrors();
});

test('browser history opens and closes the Pipeline drawer with its deal route', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadAppRoot(page, '/#/pipeline');
  const { id } = await page.evaluate(async () =>
    await window.__TAURI_INTERNALS__!.invoke('create_deal', {
      title: 'Water filter installation', stage: 'Lead',
    }) as { id: string });
  await loadAppRoot(page, '/?history=1#/pipeline');
  const card = page.getByRole('button', { name: /Water filter installation/ });
  const drawer = page.getByRole('dialog', { name: 'Water filter installation' });
  await card.click();
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/pipeline/${id}$`));
  await page.goBack();
  await expect(page).toHaveURL(/#\/pipeline$/);
  await expect(drawer).toBeHidden();
  await expect(card).toBeFocused();
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`/pipeline/${id}$`));
  await expect(drawer).toBeVisible();
  await assertNoConsoleErrors();
});
