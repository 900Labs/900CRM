import { invoke } from '@tauri-apps/api/core';

export type LocalFileOperation = 'import' | 'export' | 'export_text' | 'pocket_page' | 'pocket_data' | 'pocket_return' | 'backup_create' | 'backup_restore' | 'folder_merge';

export interface LocalFileGrant {
  grant_id: string;
  display_path: string;
}

export function pickLocalFile(
  operation: LocalFileOperation,
  options: { title?: string; suggested_name?: string } = {},
): Promise<LocalFileGrant | null> {
  return invoke<LocalFileGrant | null>('pick_local_file', { operation, ...options });
}
