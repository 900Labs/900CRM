import { expect, loadHashRoute, test } from './tauri-shim';

test.use({ timezoneId: 'America/Los_Angeles' });

test('keeps a 3 pm visit and a completed WhatsApp ping on the same contact history', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.clock.setFixedTime(new Date('2030-01-15T18:00:00Z'));
  await loadHashRoute(page, '/activities/list');
  const { id: contactId } = await page.evaluate(async () =>
    window.__TAURI_INTERNALS__!.invoke('create_contact', {
      first_name: 'Nina', last_name: 'Reyes',
    }) as Promise<{ id: string }>);
  await loadHashRoute(page, '/activities/list');

  const visit = 'Visit at the test depot';
  const meeting = 'All-day stock review';
  const expand = page.locator('.page-header').getByRole('button', { name: 'Add Activity', exact: true });
  const form = page.getByRole('form', { name: 'Add Activity' });
  for (const activity of [
    { type: 'visit', subject: visit, time: '15:00' },
    { type: 'meeting', subject: meeting, time: '' },
  ]) {
    await expand.click();
    await form.getByLabel('Type', { exact: true }).selectOption(activity.type);
    await form.getByLabel('Subject').fill(activity.subject);
    await form.getByLabel('Due Date').fill('2030-01-15');
    await form.getByLabel('Due time').fill(activity.time);
    await form.getByLabel('Contact', { exact: true }).selectOption(contactId);
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(form).toBeHidden();
  }

  for (const view of ['Week', 'Month']) {
    await page.getByRole('tab', { name: view }).click();
    const today = page.getByTestId(`activity-${view.toLowerCase()}`).locator('.week-day--today');
    const visitCard = today.getByRole('article').filter({ hasText: visit });
    const visitTime = visitCard.locator('time');
    await expect(visitTime).toBeVisible();
    await expect(visitTime).toHaveAttribute('datetime', '2030-01-15T23:00:00.000Z');
    const meetingCard = today.getByRole('article').filter({ hasText: meeting });
    await expect(meetingCard).toBeVisible();
    await expect(meetingCard.locator('time')).toHaveCount(0);
  }

  await page.clock.setFixedTime(new Date('2030-01-15T23:05:00Z'));
  const scheduledVisit = page.getByRole('article').filter({ hasText: visit });
  await scheduledVisit.getByRole('button', { name: 'Mark Complete' }).click();
  await expect(scheduledVisit.getByRole('button', { name: 'Mark Incomplete' })).toBeVisible();
  await page.getByRole('group', { name: 'Due Focus' }).getByRole('button', { name: 'Completed' }).click();
  for (const view of ['Week', 'Month']) {
    await page.getByRole('tab', { name: view }).click();
    await expect(scheduledVisit).toBeVisible();
    await expect(page.getByRole('article').filter({ hasText: meeting })).toHaveCount(0);
  }

  const contactRoute = `/contacts/${contactId}`;
  await loadHashRoute(page, contactRoute);
  await expect(page.getByRole('heading', { name: 'Nina Reyes' })).toBeVisible();
  const timeline = page.getByRole('region', { name: 'Activity history' });
  const visitRow = timeline.getByRole('listitem').filter({ hasText: visit });
  await expect(visitRow.getByRole('button', { name: 'Open Contact Nina Reyes' })).toBeVisible();

  await timeline.getByTestId('log-just-happened').getByRole('button', { name: 'WhatsApp' }).click();
  const whatsapp = timeline.getByRole('listitem').filter({ hasText: 'WhatsApp' });
  await expect(whatsapp.getByText('Completed', { exact: true })).toBeVisible();

  await loadHashRoute(page, contactRoute);
  await expect(visitRow.locator('time')).toContainText(/3:00\s*PM/i);
  await expect(visitRow.getByText('Completed', { exact: true })).toBeVisible();
  await expect(timeline.getByRole('listitem').filter({ hasText: meeting }).locator('time')).toHaveText('Jan 15, 2030');
  await expect(whatsapp.getByText('Completed', { exact: true })).toBeVisible();
  await expect(whatsapp.getByRole('button', { name: 'Open Contact Nina Reyes' })).toBeVisible();
  await assertNoConsoleErrors();
});

test('keeps organization, deal, and Activities quick logs on their intended records', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/activities/list');
  const ids = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__!.invoke;
    const organization = await invoke('create_organization', { name: 'Test Depot' }) as { id: string };
    const deal = await invoke('create_deal', { title: 'Loading bay refit' }) as { id: string };
    const contact = await invoke('create_contact', {
      first_name: 'Omar', last_name: 'Lee',
    }) as { id: string };
    return { organization: organization.id, deal: deal.id, contact: contact.id };
  });

  const organizationRoute = `/organizations/${ids.organization}`;
  const dealRoute = `/deals/${ids.deal}`;
  const organizationHistory = page.getByRole('region', { name: 'Account Activity' });
  const dealHistory = page.getByRole('region', { name: 'Linked Activities' });
  const sms = organizationHistory.getByRole('listitem').filter({ hasText: 'SMS' });
  const visit = dealHistory.getByRole('listitem').filter({ hasText: 'Visit' });

  await loadHashRoute(page, organizationRoute);
  await organizationHistory.getByTestId('log-just-happened').getByRole('button', { name: 'SMS' }).click();
  await expect(sms.getByText('Completed', { exact: true })).toBeVisible();

  await loadHashRoute(page, dealRoute);
  await dealHistory.getByTestId('log-just-happened').getByRole('button', { name: 'Visit' }).click();
  await expect(visit.getByText('Completed', { exact: true })).toBeVisible();

  await loadHashRoute(page, '/activities/list');
  const globalLog = page.getByTestId('log-just-happened');
  const logWhatsapp = globalLog.getByRole('button', { name: 'WhatsApp' });
  await expect(logWhatsapp).toBeEnabled();
  await expect(globalLog.locator('#log-target')).toHaveValue('');
  await globalLog.locator('#log-target').selectOption(`contact:${ids.contact}`);
  await logWhatsapp.click();
  await expect(globalLog.locator('#log-target')).toHaveValue('');
  const completed = page.getByRole('region', { name: 'Completed' });
  await expect(completed.getByRole('listitem').filter({ hasText: 'WhatsApp' })).toContainText('Omar Lee');

  await globalLog.getByRole('button', { name: 'SMS' }).click();
  await expect(completed.getByRole('listitem')).toHaveCount(4);

  await loadHashRoute(page, `/contacts/${ids.contact}`);
  const contactHistory = page.getByRole('region', { name: 'Activity history' });
  await expect(contactHistory.getByRole('listitem')).toHaveCount(1);
  const whatsapp = contactHistory.getByRole('listitem').filter({ hasText: 'WhatsApp' });
  await expect(whatsapp.getByText('Completed', { exact: true })).toBeVisible();

  await loadHashRoute(page, organizationRoute);
  await expect(sms.getByRole('button', { name: 'Open Organization Test Depot' })).toBeVisible();
  await expect(organizationHistory.getByRole('listitem')).toHaveCount(1);

  await loadHashRoute(page, dealRoute);
  await expect(visit.getByText('Loading bay refit', { exact: true })).toBeVisible();
  await expect(dealHistory.getByRole('listitem')).toHaveCount(1);

  const savedLogs = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__!.invoke;
    const activities = await invoke('list_activities') as Array<{ id: string; completed: boolean }>;
    return Promise.all(activities.map(async (activity) => {
      const links = await invoke('list_activity_links', { activity_id: activity.id }) as Array<{
        entity_type: string; entity_id: string;
      }>;
      return {
        completed: activity.completed,
        targets: links.map((link) => `${link.entity_type}:${link.entity_id}`),
      };
    }));
  });
  expect(savedLogs).toHaveLength(4);
  expect(savedLogs).toEqual(expect.arrayContaining([
    { completed: true, targets: [] },
    { completed: true, targets: [`organization:${ids.organization}`] },
    { completed: true, targets: [`deal:${ids.deal}`] },
    { completed: true, targets: [`contact:${ids.contact}`] },
  ]));
  await assertNoConsoleErrors();
});

test('keeps quick logs on the current record after a delayed response and reveals the saved page', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/activities/list');
  const currentId = await page.evaluate(async () => {
    const api = window.__TAURI_INTERNALS__!;
    const original = api.invoke;
    const first = await original('create_organization', { name: 'Old branch' }) as { id: string };
    const current = await original('create_organization', { name: 'Current branch' }) as { id: string };
    for (let index = 0; index < 10; index++) {
      await original('create_activity', {
        activity_type: 'visit', title: `Prior visit ${index}`, due_date: '2020-01-01',
        completed: true, organization_id: current.id,
      });
    }
    api.invoke = async (command, args) => {
      if (command === 'get_organization' && args?.id === first.id) {
        const response = await original(command, args);
        await new Promise<void>((resolve) => {
          window.addEventListener('release-first', () => resolve(), { once: true });
          location.hash = `/organizations/${current.id}`;
        });
        return response;
      }
      return original(command, args);
    };
    location.hash = `/organizations/${first.id}`;
    return current.id;
  });
  const heading = page.getByRole('heading', { name: 'Current branch', exact: true });
  await expect(heading).toBeVisible();
  const history = page.getByRole('region', { name: 'Account Activity' });
  await expect(history.getByRole('listitem')).toHaveCount(10);
  await page.evaluate(() => window.dispatchEvent(new Event('release-first')));
  await history.getByTestId('log-just-happened').getByRole('button', { name: 'SMS' }).click();
  await expect(heading).toBeVisible();
  const sms = history.getByRole('listitem').filter({ hasText: 'SMS' });
  await expect(sms.getByRole('button', { name: 'Open Organization Current branch' })).toBeVisible();
  await history.getByRole('button', { name: 'Previous' }).click();
  await expect(history.getByRole('listitem')).toHaveCount(10);
  await expect(sms).toHaveCount(0);
  await history.getByRole('button', { name: 'Next' }).click();
  await expect(sms).toBeVisible();
  await loadHashRoute(page, `/organizations/${currentId}`);
  await history.getByRole('button', { name: 'Next' }).click();
  await expect(sms).toBeVisible();
  await assertNoConsoleErrors();
});
