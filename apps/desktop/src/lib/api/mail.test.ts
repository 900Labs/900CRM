import { beforeEach, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
import { previewInbox, sendMail } from './mail';

beforeEach(() => invokeMock.mockReset());

it('passes only the one-shot credentials and saved endpoint intent to the inbox command', async () => {
  const headers = [{ from: 'Ada', subject: 'Hello', date: 'Today' }];
  invokeMock.mockResolvedValueOnce(headers);
  const request = { login: 'user', app_password: 'secret', expected_host: 'imap.example.com', expected_port: 993 };
  expect(await previewInbox(request)).toEqual(headers);
  expect(invokeMock).toHaveBeenCalledWith('preview_imap_inbox', request);
});

it('passes the reviewed sender, endpoint and single message to SMTP', async () => {
  invokeMock.mockResolvedValueOnce(undefined);
  const request = { login: 'user', app_password: 'secret', expected_host: 'smtp.example.com', expected_port: 465,
    expected_from: 'me@example.com', recipient: 'ada@example.com', subject: 'Hello', body: 'Plain text' };
  await sendMail(request);
  expect(invokeMock).toHaveBeenCalledWith('send_smtp_message', request);
});
