import { invoke } from '@tauri-apps/api/core';
import { pickLocalFile } from './localFile';

export type PocketContact = { id: string; name: string; phone: string };
export interface PocketSnapshot {
  format: '900crm-pocket-v1';
  workspaceId: string;
  contacts: PocketContact[];
  activities: { contactId: string; title: string; dueDate: string | null }[];
}

interface PocketLogs {
  format: '900crm-pocket-logs-v1';
  workspaceId: string;
  logs: {
    id: string; contactId: string; type: 'call' | 'visit' | 'sms' | 'whatsapp';
    title: string; notes: string; at: string;
  }[];
}
export type PocketReview = { packet: PocketLogs; contacts: PocketContact[] };
export const packetLimit = 256 * 1024;

export function getPocketSnapshot(contact_ids: string[]) {
  return invoke<PocketSnapshot>('get_pocket_snapshot', { contact_ids });
}

export async function savePocketPage(stillOpen: () => boolean) {
  const grant = await pickLocalFile('pocket_page', { suggested_name: '900crm-pocket.html' });
  if (!grant || !stillOpen()) return false;
  await invoke('save_pocket_page', { grant_id: grant.grant_id });
  return true;
}

export async function savePocketSnapshot(snapshot: PocketSnapshot, stillOpen: () => boolean) {
  const contents = JSON.stringify(snapshot);
  if (new TextEncoder().encode(contents).length > packetLimit) throw new Error('Invalid snapshot');
  const grant = await pickLocalFile('pocket_data', { suggested_name: '900crm-pocket.json' });
  if (!grant || !stillOpen()) return false;
  if (!/\.json$/i.test(grant.display_path)) throw new Error('Expected JSON file');
  await invoke('save_pocket_snapshot', {
    grant_id: grant.grant_id, contact_ids: snapshot.contacts.map((c) => c.id), expected: snapshot,
  });
  return true;
}

export async function openPocketLogs(stillOpen: () => boolean) {
  const grant = await pickLocalFile('pocket_return', { suggested_name: '900crm-pocket-logs.json' });
  if (!grant || !stillOpen()) return null;
  return invoke<string>('read_pocket_logs', { grant_id: grant.grant_id });
}

export async function reviewPocketLogs(text: string): Promise<PocketReview> {
  if (text.length > packetLimit || new TextEncoder().encode(text).length > packetLimit) {
    throw new Error('Packet too large');
  }
  const packet = JSON.parse(text);
  if (packet?.format !== '900crm-pocket-logs-v1' || !Array.isArray(packet.logs)
    || packet.logs.length < 1 || packet.logs.length > 50) throw new Error('Invalid logs');
  // Rust validates every field and resolves current contact names without importing anything.
  const contacts = await invoke<PocketContact[]>('preview_pocket_logs', { packet });
  return { packet, contacts };
}

export function importPocketLogs({ packet }: PocketReview) {
  return invoke<{ created: number; skipped: number }>('import_pocket_logs', { packet });
}
