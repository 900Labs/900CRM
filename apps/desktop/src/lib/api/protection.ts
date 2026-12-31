import { invoke } from '@tauri-apps/api/core';

export interface ProtectionStatus {
  workspace_encrypted: boolean;
  app_lock_enabled: boolean;
  locked: boolean;
}

export interface UnlockCredentials {
  app_lock_code?: string;
  passphrase?: string;
}

async function requestProtectionStatus(
  command: string,
  args?: Record<string, string>,
): Promise<ProtectionStatus> {
  const status = await invoke<ProtectionStatus | null>(command, args);
  if (
    typeof status?.workspace_encrypted !== 'boolean'
    || typeof status.app_lock_enabled !== 'boolean'
    || typeof status.locked !== 'boolean'
    || (status.locked && !status.workspace_encrypted && !status.app_lock_enabled)
  ) {
    throw new Error('Invalid workspace protection status');
  }
  return status;
}

export function getProtectionStatus(): Promise<ProtectionStatus> {
  return requestProtectionStatus('get_protection_status');
}

export function unlockWorkspace({ app_lock_code, passphrase }: UnlockCredentials): Promise<ProtectionStatus> {
  return requestProtectionStatus('unlock_workspace', {
    ...(app_lock_code ? { app_lock_code } : {}),
    ...(passphrase ? { passphrase } : {}),
  });
}

export function enableWorkspaceEncryption(passphrase: string): Promise<ProtectionStatus> {
  return requestProtectionStatus('enable_workspace_encryption', { passphrase });
}

export function enableAppLock(app_lock_code: string): Promise<ProtectionStatus> {
  return requestProtectionStatus('enable_app_lock', { app_lock_code });
}

export function disableAppLock(app_lock_code: string): Promise<ProtectionStatus> {
  return requestProtectionStatus('disable_app_lock', { app_lock_code });
}

export function lockWorkspace(): Promise<ProtectionStatus> {
  return requestProtectionStatus('lock_workspace');
}

export function protectionErrorMessage(error: unknown): string | undefined {
  switch (error instanceof Error ? error.message : error) {
    case 'keychain_unavailable':
      return 'protection.keychainUnavailable';
    case 'app_lock_retry_later':
      return 'protection.appLockRetryLater';
  }
}
