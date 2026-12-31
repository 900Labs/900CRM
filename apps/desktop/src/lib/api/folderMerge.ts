import { invoke } from '@tauri-apps/api/core';

export type FolderMergeChoice = 'local' | 'incoming';

export interface FolderMergeFile {
  file_name: string;
  modified_at: string | null;
}

export interface FolderMergeExport {
  file_name: string;
  exported_at: string;
  record_count: number;
}

export interface FolderMergeConflict {
  id: string;
  kind: string;
  label: string;
  fields: Array<{ name: string; local: string | null; incoming: string | null }>;
}

export interface FolderMergePreview {
  file_name: string;
  preview_token: string;
  exported_at: string;
  new_count: number;
  unchanged_count: number;
  skipped_count: number;
  conflicts: FolderMergeConflict[];
}

export interface FolderMergeResolution {
  id: string;
  choice: FolderMergeChoice;
}

export interface FolderMergeResult {
  inserted_count: number;
  updated_count: number;
  kept_local_count: number;
  unchanged_count: number;
  skipped_count: number;
}

export function exportFolderMerge(grantId: string, allowUnencrypted: true): Promise<FolderMergeExport> {
  return invoke('folder_merge_export', { grant_id: grantId, allow_unencrypted: allowUnencrypted });
}

export function listFolderMergeFiles(grantId: string): Promise<FolderMergeFile[]> {
  return invoke('folder_merge_list', { grant_id: grantId });
}

export function previewFolderMerge(grantId: string, fileName: string): Promise<FolderMergePreview> {
  return invoke('folder_merge_preview', { grant_id: grantId, file_name: fileName });
}

export function applyFolderMerge(
  grantId: string,
  preview: FolderMergePreview,
  resolutions: FolderMergeResolution[],
): Promise<FolderMergeResult> {
  return invoke('folder_merge_apply', {
    grant_id: grantId,
    file_name: preview.file_name,
    preview_token: preview.preview_token,
    resolutions,
  });
}
