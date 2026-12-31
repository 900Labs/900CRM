import { expect, loadHashRoute, test } from './tauri-shim';

test('email actions are explicit, review the saved endpoint, and clear credentials', async ({ page, assertNoConsoleErrors }) => {
  // Synthetic bridge only: the test never contacts a mail server.
  await page.addInitScript(() => {
    const api = window.__TAURI_INTERNALS__!;
    const original = api.invoke;
    const calls: Array<{ command: string; args: unknown }> = [];
    Object.assign(window, { mailActionCalls: calls });
    api.invoke = async (command, args) => {
      if (command === 'get_settings') {
        const settings = await original(command, args) as Record<string, string>;
        return { ...settings, email_integration_enabled: 'true', smtp_host: 'smtp.example.invalid', smtp_port: '465',
          smtp_from: 'sender@example.invalid', imap_host: 'imap.example.invalid', imap_port: '993' };
      }
      if (command === 'preview_imap_inbox') {
        calls.push({ command, args: { ...args } });
        return [{ from: 'Ada <ada@example.invalid>', subject: 'Hello', date: 'Today' }];
      }
      if (command === 'send_smtp_message') {
        calls.push({ command, args: { ...args } });
        throw 'smtp_delivery_uncertain';
      }
      return original(command, args);
    };
  });
  await loadHashRoute(page, '/settings/integrations');
  const inbox = page.getByRole('region', { name: 'Recent inbox headers' });
  const send = page.getByRole('region', { name: 'Send one email' });
  const calls = () => page.evaluate(() => Reflect.get(window, 'mailActionCalls'));
  expect(await calls()).toEqual([]);
  await inbox.getByLabel('Login').fill('reader');
  const inboxPassword = inbox.getByLabel('App password');
  await expect(inboxPassword).toHaveAttribute('type', 'password');
  await inboxPassword.fill('synthetic-imap-secret');
  await inbox.getByRole('button', { name: 'Load recent headers' }).click();
  await expect(inboxPassword).toBeEmpty();
  await expect(inbox.getByLabel('Login')).toBeEmpty();
  await expect(inbox.getByText(/Ada.*Hello.*Today/)).toBeVisible();
  expect(await calls()).toEqual([{ command: 'preview_imap_inbox', args: {
    login: 'reader', app_password: 'synthetic-imap-secret', expected_host: 'imap.example.invalid', expected_port: 993,
  } }]);

  await send.getByLabel('Login').fill('sender-login');
  const smtpPassword = send.getByLabel('App password');
  await expect(smtpPassword).toHaveAttribute('type', 'password');
  await smtpPassword.fill('synthetic-smtp-secret');
  await send.getByLabel('Recipient').fill('ada@example.invalid');
  await send.getByLabel('Subject').fill('One message');
  await send.getByLabel('Message').fill('Hello Ada');
  await send.getByLabel('Subject').press('Enter');
  expect((await calls()).length).toBe(1);
  await send.getByRole('button', { name: 'Review message' }).click();
  await expect(smtpPassword).toBeEmpty();
  await expect(send.getByLabel('Login')).toBeEmpty();
  let dialog = page.getByRole('dialog', { name: 'Confirm email' });
  await expect(dialog).toContainText('smtp.example.invalid:465');
  await expect(dialog).toContainText('sender@example.invalid');
  await expect(dialog).toContainText('ada@example.invalid');
  await expect(dialog).toContainText('One message');
  await expect(dialog).toContainText('Hello Ada');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect((await calls()).length).toBe(1);
  await expect(smtpPassword).toBeEmpty();
  await send.getByLabel('Login').fill('sender-login');
  await smtpPassword.fill('synthetic-smtp-secret');
  await send.getByRole('button', { name: 'Review message' }).click();
  dialog = page.getByRole('dialog', { name: 'Confirm email' });
  await dialog.getByRole('button', { name: 'Send email' }).click();
  await expect(send.getByRole('status')).toContainText('might have accepted');
  await expect(smtpPassword).toBeEmpty();
  expect(await calls()).toEqual([
    { command: 'preview_imap_inbox', args: { login: 'reader', app_password: 'synthetic-imap-secret', expected_host: 'imap.example.invalid', expected_port: 993 } },
    { command: 'send_smtp_message', args: { login: 'sender-login', app_password: 'synthetic-smtp-secret', expected_host: 'smtp.example.invalid', expected_port: 465,
      expected_from: 'sender@example.invalid', recipient: 'ada@example.invalid', subject: 'One message', body: 'Hello Ada' } },
  ]);
  await page.locator('#settings-tab-appearance').click();
  await page.locator('#settings-tab-integrations').click();
  await expect(page.getByText('The mail server might have accepted this message. Check with your mail provider before sending again.')).toHaveCount(0);
  expect((await calls()).length).toBe(2);
  await assertNoConsoleErrors();
});
