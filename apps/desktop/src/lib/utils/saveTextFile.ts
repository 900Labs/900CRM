import { invoke, isTauri } from '@tauri-apps/api/core';
import { pickLocalFile } from '$lib/api/localFile';

export type SaveTextFileResult = 'saved' | 'downloaded' | 'cancelled';

export function downloadTextFile(filename: string, contents: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([contents], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function saveTextFile(
  filename: string,
  contents: string,
  mime = 'text/csv;charset=utf-8',
): Promise<SaveTextFileResult> {
  if (!isTauri()) {
    downloadTextFile(filename, contents, mime);
    return 'downloaded';
  }

  const selected = await pickLocalFile('export_text', { suggested_name: filename });
  if (!selected) return 'cancelled';

  await invoke('write_export_text', { grant_id: selected.grant_id, contents });
  return 'saved';
}
