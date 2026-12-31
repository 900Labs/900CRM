import { expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

import { settingsStore } from './settings';

it('reports failed settings reads to the workspace refresh without applying startup defaults', async () => {
  const revision = settingsStore.loadRevision;
  invokeMock.mockRejectedValueOnce(new Error('settings unavailable'));
  await expect(settingsStore.loadSettings({ requireFresh: true })).rejects.toThrow('settings unavailable');
  expect(settingsStore.loadRevision).toBe(revision);
  invokeMock.mockReset();
});

it('loads nonsecret mail settings without exposing or rewriting legacy passwords', async () => {
  invokeMock.mockResolvedValue({
    smtp_host: 'smtp.example.invalid',
    imap_host: 'imap.example.invalid',
    smtp_password: 'synthetic-legacy-smtp',
    imap_password: 'synthetic-legacy-imap',
  });

  await settingsStore.loadSettings();

  expect(settingsStore.smtpHost).toBe('smtp.example.invalid');
  expect(settingsStore.imapHost).toBe('imap.example.invalid');
  expect(settingsStore).not.toHaveProperty('smtpPassword');
  expect(settingsStore).not.toHaveProperty('imapPassword');
  expect(invokeMock.mock.calls).toEqual([['get_settings']]);
});
