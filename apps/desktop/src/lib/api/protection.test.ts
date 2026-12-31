import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

import {
  disableAppLock,
  enableAppLock,
  enableWorkspaceEncryption,
  getProtectionStatus,
  lockWorkspace,
  protectionErrorMessage,
  unlockWorkspace,
} from './protection';

const status = { workspace_encrypted: true, app_lock_enabled: true, locked: false };

describe('workspace protection API', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(status);
  });

  it('only accepts an explicit, boolean workspace status', async () => {
    await expect(getProtectionStatus()).resolves.toEqual(status);
    expect(invokeMock).toHaveBeenCalledWith('get_protection_status', undefined);
    invokeMock.mockResolvedValueOnce({ ...status, locked: 'false' });
    await expect(getProtectionStatus()).rejects.toThrow('Invalid workspace protection status');
    invokeMock.mockResolvedValueOnce({ locked: false });
    await expect(getProtectionStatus()).rejects.toThrow('Invalid workspace protection status');
    invokeMock.mockResolvedValueOnce(null);
    await expect(getProtectionStatus()).rejects.toThrow('Invalid workspace protection status');
    invokeMock.mockResolvedValueOnce({ locked: true, workspace_encrypted: false, app_lock_enabled: false });
    await expect(getProtectionStatus()).rejects.toThrow('Invalid workspace protection status');
  });

  it('forwards credentials only to their corresponding commands without altering whitespace', async () => {
    const passphrase = '  workspace passphrase  ';
    const app_lock_code = '  app lock code  ';

    await enableWorkspaceEncryption(passphrase);
    await enableAppLock(app_lock_code);
    await lockWorkspace();
    await unlockWorkspace({ passphrase, app_lock_code });
    await unlockWorkspace({ passphrase: undefined, app_lock_code });
    await disableAppLock(app_lock_code);

    expect(invokeMock.mock.calls).toEqual([
      ['enable_workspace_encryption', { passphrase }],
      ['enable_app_lock', { app_lock_code }],
      ['lock_workspace', undefined],
      ['unlock_workspace', { passphrase, app_lock_code }],
      ['unlock_workspace', { app_lock_code }],
      ['disable_app_lock', { app_lock_code }],
    ]);
  });

  it('maps recovery and retry errors to localized messages', () => {
    expect(protectionErrorMessage('keychain_unavailable')).toBe('protection.keychainUnavailable');
    expect(protectionErrorMessage(new Error('keychain_unavailable'))).toBe('protection.keychainUnavailable');
    expect(protectionErrorMessage('app_lock_retry_later')).toBe('protection.appLockRetryLater');
    expect(protectionErrorMessage(new Error('app_lock_retry_later'))).toBe('protection.appLockRetryLater');
    expect(protectionErrorMessage('app_lock_code_rejected')).toBeUndefined();
  });
});
