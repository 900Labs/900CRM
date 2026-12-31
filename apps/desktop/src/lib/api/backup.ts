/**
 * src/lib/api/backup.ts — Tauri IPC wrappers for local backup and restore.
 */

import { invoke } from '@tauri-apps/api/core';

export interface LocalBackupMetadata {
  backup_format_version: number;
  created_at: string;
  app_version: string;
  schema_version: number;
  device_id: string;
  database_file: string;
  encrypted: boolean;
}

export interface LocalBackup {
  backup_dir: string;
  database_path: string;
  metadata_path: string;
  metadata: LocalBackupMetadata;
}

export interface LocalBackupValidation {
  backup_dir: string;
  database_path: string;
  metadata_path: string;
  metadata: LocalBackupMetadata;
}

export interface LocalRestoreResult {
  restored_at: string;
  database_path: string;
  metadata: LocalBackupMetadata;
}

export async function createLocalBackup(grantId: string, passphrase?: string): Promise<LocalBackup> {
  return invoke<LocalBackup>('create_local_backup', {
    grant_id: grantId,
    ...(passphrase ? { passphrase } : {}),
  });
}

export async function validateLocalBackup(grantId: string, passphrase?: string): Promise<LocalBackupValidation> {
  return invoke<LocalBackupValidation>('validate_local_backup', {
    grant_id: grantId,
    ...(passphrase ? { passphrase } : {}),
  });
}

export async function restoreLocalBackupToAppData(
  grantId: string,
  confirmDestructiveRestore: true,
  passphrase?: string,
): Promise<LocalRestoreResult> {
  if (confirmDestructiveRestore !== true) {
    throw new Error('Local restore requires explicit destructive confirmation.');
  }

  return invoke<LocalRestoreResult>('restore_local_backup_to_app_data', {
    grant_id: grantId,
    confirm_destructive_restore: true,
    ...(passphrase ? { passphrase } : {}),
  });
}

export function isBackupPassphraseError(error: unknown): boolean {
  const reason = error instanceof Error ? error.message : error;
  return reason === 'backup_passphrase_required' || reason === 'backup_passphrase_rejected';
}
