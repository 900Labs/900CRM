import { expect, loadHashRoute, test } from './tauri-shim';

test.use({ timezoneId: 'Europe/Stockholm' });

test('reclassifies timed and date-only work at local midnight without reloading', async ({
  page, assertNoConsoleErrors,
}) => {
  // 23:59:30 on Sunday, the last day of the month in Stockholm.
  await page.clock.install({ time: new Date('2027-01-31T22:59:30Z') });
  await loadHashRoute(page, '/reports');
  await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    for (const [activity_type, title, due_date] of [
      ['task', 'Sunday only', '2027-01-31'],
      ['call', 'Midnight call', '2027-01-31T23:00:00Z'],
      ['meeting', 'Monday only', '2027-02-01'],
      ['visit', 'Morning visit', '2027-02-01T08:00:00Z'],
      ['whatsapp', 'Evening ping', '2027-02-01T17:00:00Z'],
      ['sms', 'Afternoon text', '2027-02-01T14:00:00Z'],
    ]) {
      await invoke('create_activity', { activity_type, title, due_date });
    }
  });
  await loadHashRoute(page, '/activities/list');
  const bucket = (name: string) => page.getByRole('region', { name, exact: true }).locator('.activity-subject');
  await expect(bucket('Today')).toHaveText(['Sunday only']);
  await expect(bucket('This Week')).toHaveCount(5);
  await page.clock.fastForward(65_000);
  await expect(bucket('Today')).toHaveText(['Monday only', 'Morning visit', 'Afternoon text', 'Evening ping']);
  await expect(bucket('Overdue')).toHaveText(['Sunday only', 'Midnight call']);
  const status = page.getByRole('group', { name: 'Status', exact: true });
  await status.getByRole('button', { name: 'Pending' }).click();
  await expect(page.locator('.activity-subject')).toHaveCount(4);
  await page.getByRole('group', { name: 'Type', exact: true }).getByRole('button', { name: 'SMS' }).click();
  await expect(page.locator('.activity-subject')).toHaveText(['Afternoon text']);
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contacts' }).click();
  await expect(page.getByRole('heading', { name: 'Contacts', exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Activities' }).click();
  await page.getByRole('tab', { name: 'List' }).click();
  await expect(page.locator('.activity-subject')).toHaveCount(6);
  await assertNoConsoleErrors();
});

test('the optional email test reports only TCP reachability and clears stale results', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/settings/integrations');
  const pane = page.locator('.email-probe-pane');
  await expect(pane).toContainText('does not sign in, check an inbox, or send messages');
  const toggle = pane.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(pane.getByRole('textbox')).toHaveCount(0);

  // The shim handles all settings and connection test calls without a network request.
  await page.evaluate(() => {
    const api = window.__TAURI_INTERNALS__!;
    const original = api.invoke;
    api.invoke = async (command, args) => {
      if (command === 'update_setting') return args;
      if (command !== 'test_email_server_connection') return original(command, args);
      const request = args?.request as { protocol: string; host: string; port: number };
      if (request.host === 'slow.example.invalid') {
        await new Promise<void>((resolve) => window.addEventListener('finish-test', () => resolve(), { once: true }));
      }
      return { ...request, success: request.protocol === 'smtp', latency_ms: 12, details: '', banner: null };
    };
  });
  await toggle.click();
  const host = pane.locator('#smtp-host');
  const buttons = pane.getByRole('button', { name: 'Test TCP reachability' });
  await expect(buttons).toHaveCount(2);
  await expect(pane.locator('#smtp-user, #imap-user')).toHaveCount(0);
  await expect(pane.locator('#smtp-from')).toBeVisible();
  await expect(pane.locator('input[type="password"]')).toHaveCount(2);
  await expect(pane.locator('#mail-smtp-password')).toBeDisabled();
  await expect(pane.locator('#mail-imap-password')).toBeDisabled();
  await host.fill('smtp.example.invalid');
  const port = pane.locator('#smtp-port');
  await port.fill('1234');
  await buttons.first().click();
  await expect(pane.getByRole('status').filter({ hasText: 'Choose one of the listed ports' })).toContainText('587');
  await expect(port).toHaveValue('1234');
  await port.fill('587');
  await buttons.first().click();
  const result = pane.getByText('TCP connection reached the host and port (12ms)');
  await expect(result).toBeVisible();
  await host.fill('slow.example.invalid');
  await expect(result).toHaveCount(0);
  await buttons.first().click();
  await expect(buttons).toHaveCount(1);
  await host.fill('changed.example.invalid');
  await page.evaluate(() => window.dispatchEvent(new Event('finish-test')));
  await expect(buttons).toHaveCount(2);
  await expect(result).toHaveCount(0);
  await pane.locator('#imap-host').fill('imap.example.invalid');
  await buttons.last().click();
  await expect(pane.getByText('TCP reachability test failed')).toBeVisible();
  await toggle.click();
  await toggle.click();
  await expect(buttons).toHaveCount(2);
  await expect(pane.getByText('TCP reachability test failed')).toHaveCount(0);
  await assertNoConsoleErrors();
});
