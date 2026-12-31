// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('$lib/i18n', () => ({ t: (key: string) => key }));
vi.mock('$lib/api/mail', () => ({ previewInbox: vi.fn(), sendMail: vi.fn() }));
import { previewInbox, sendMail } from '$lib/api/mail';
import { settingsStore } from '$lib/stores/settings';
import MailActions from './MailActions.svelte';

beforeEach(() => {
  vi.resetAllMocks();
  settingsStore.emailIntegrationEnabled = true;
  settingsStore.imapHost = 'imap.example.com';
  settingsStore.imapPort = 993;
  settingsStore.smtpHost = 'smtp.example.com';
  settingsStore.smtpPort = 465;
  settingsStore.smtpFrom = 'sender@example.com';
});

it('loads headers only on request, clears credentials and suppresses raw errors', async () => {
  let received: unknown;
  vi.mocked(previewInbox).mockImplementationOnce(async (request) => { received = { ...request }; return [{ from: 'Ada', subject: 'Hello', date: 'Today' }]; });
  render(MailActions);
  expect(previewInbox).not.toHaveBeenCalled();
  const inbox = screen.getByRole('region', { name: 'mailActions.inbox' });
  const login = within(inbox).getByLabelText('mailActions.login');
  const password = within(inbox).getByLabelText('mailActions.appPassword') as HTMLInputElement;
  expect(password.type).toBe('password');
  await fireEvent.input(login, { target: { value: 'ada' } });
  await fireEvent.input(password, { target: { value: 'secret' } });
  await fireEvent.click(within(inbox).getByRole('button', { name: 'mailActions.loadInbox' }));
  expect(password.value).toBe('');
  expect((login as HTMLInputElement).value).toBe('');
  expect(await within(inbox).findByText(/Hello/)).toBeTruthy();
  expect(received).toEqual({ login: 'ada', app_password: 'secret', expected_host: 'imap.example.com', expected_port: 993 });
  vi.mocked(previewInbox).mockRejectedValueOnce('secret detail');
  await fireEvent.input(login, { target: { value: 'ada' } });
  await fireEvent.input(password, { target: { value: 'secret' } });
  await fireEvent.click(within(inbox).getByRole('button', { name: 'mailActions.loadInbox' }));
  expect((await within(inbox).findByRole('alert')).textContent).toContain('mailActions.inboxError');
  expect(within(inbox).queryByText(/secret detail/)).toBeNull();
  expect(password.value).toBe('');
});

it('reviews the exact snapshot and sends only on confirmation; cancel clears the password', async () => {
  let sent: unknown;
  vi.mocked(sendMail).mockImplementationOnce(async (request) => { sent = { ...request }; });
  render(MailActions);
  const section = screen.getByRole('region', { name: 'mailActions.send' });
  const password = within(section).getByLabelText('mailActions.appPassword') as HTMLInputElement;
  await fireEvent.input(within(section).getByLabelText('mailActions.login'), { target: { value: 'sender-login' } });
  await fireEvent.input(password, { target: { value: 'secret' } });
  await fireEvent.input(within(section).getByLabelText('mailActions.recipient'), { target: { value: 'ada@example.com' } });
  await fireEvent.input(within(section).getByLabelText('mailActions.subject'), { target: { value: 'Hello' } });
  await fireEvent.input(within(section).getByLabelText('mailActions.message'), { target: { value: 'First line\nSecond line' } });
  await fireEvent.click(within(section).getByRole('button', { name: 'mailActions.review' }));
  expect(password.value).toBe('');
  expect((within(section).getByLabelText('mailActions.login') as HTMLInputElement).value).toBe('');
  let dialog = screen.getByRole('dialog', { name: 'mailActions.confirmTitle' });
  expect(dialog.textContent).toContain('smtp.example.com:465');
  expect(dialog.textContent).toContain('sender@example.com');
  expect(dialog.textContent).toContain('ada@example.com');
  expect(dialog.textContent).toContain('First line\nSecond line');
  expect(sendMail).not.toHaveBeenCalled();
  await fireEvent.click(within(dialog).getByRole('button', { name: 'common.cancel' }));
  expect(sendMail).not.toHaveBeenCalled();
  expect(password.value).toBe('');
  await fireEvent.input(within(section).getByLabelText('mailActions.login'), { target: { value: 'sender-login' } });
  await fireEvent.input(password, { target: { value: 'new-secret' } });
  await fireEvent.click(within(section).getByRole('button', { name: 'mailActions.review' }));
  dialog = screen.getByRole('dialog', { name: 'mailActions.confirmTitle' });
  await fireEvent.click(within(dialog).getByRole('button', { name: 'mailActions.confirmSend' }));
  await waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
  expect(sent).toEqual({ login: 'sender-login', app_password: 'new-secret', expected_host: 'smtp.example.com', expected_port: 465, expected_from: 'sender@example.com', recipient: 'ada@example.com', subject: 'Hello', body: 'First line\nSecond line' });
  expect((await within(section).findByRole('status')).textContent).toContain('mailActions.sendAccepted');
  expect(password.value).toBe('');
});

it('disables mismatched ports and reports an uncertain outcome without exposing the error', async () => {
  settingsStore.smtpPort = 587;
  const view = render(MailActions);
  const section = screen.getByRole('region', { name: 'mailActions.send' });
  expect((within(section).getByLabelText('mailActions.login') as HTMLInputElement).disabled).toBe(true);
  await act(() => { settingsStore.smtpPort = 465; });
  vi.mocked(sendMail).mockRejectedValueOnce('smtp_delivery_uncertain');
  for (const [label, value] of [['mailActions.login', 'user'], ['mailActions.appPassword', 'secret'], ['mailActions.recipient', 'ada@example.com'], ['mailActions.subject', 'Hi'], ['mailActions.message', 'Hello']]) {
    await fireEvent.input(within(section).getByLabelText(label), { target: { value } });
  }
  await fireEvent.click(within(section).getByRole('button', { name: 'mailActions.review' }));
  await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'mailActions.confirmSend' }));
  expect((await within(section).findByRole('status')).textContent).toContain('mailActions.sendUncertain');
  expect((within(section).getByLabelText('mailActions.appPassword') as HTMLInputElement).value).toBe('');
  view.unmount();
});
