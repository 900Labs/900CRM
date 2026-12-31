import { beforeEach, expect, it, vi } from 'vitest';
import {
  importPocketLogs, openPocketLogs, packetLimit, reviewPocketLogs, savePocketPage, savePocketSnapshot,
  type PocketSnapshot,
} from './pocket';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
beforeEach(() => { invoke.mockReset(); });

const packet = {
  format: '900crm-pocket-logs-v1', workspaceId: 'desk',
  logs: [{ contactId: 'one', type: 'call', id: 'log', title: 'Call', notes: '', at: '2026-12-27T09:00:00Z' }],
};
const snapshot: PocketSnapshot = {
  format: '900crm-pocket-v1', workspaceId: 'desk', contacts: [{ id: 'one', name: 'A', phone: '' }], activities: [],
};

it('rejects malformed, oversized UTF-8 and unbounded files before preview', async () => {
  for (const raw of ['{', 'null', JSON.stringify({ ...packet, logs: [] }),
    JSON.stringify({ ...packet, logs: Array(51).fill(packet.logs[0]) }),
    JSON.stringify({ ...packet, workspaceId: '界'.repeat(Math.ceil(packetLimit / 3)) })]) {
    await expect(reviewPocketLogs(raw)).rejects.toThrow();
  }
  expect(invoke).not.toHaveBeenCalled();
});

it('previews without a write and sends only the reviewed packet on confirmation', async () => {
  invoke.mockResolvedValueOnce(snapshot.contacts);
  const review = await reviewPocketLogs(JSON.stringify(packet));
  expect(review.contacts).toEqual(snapshot.contacts);
  expect(invoke.mock.calls).toEqual([['preview_pocket_logs', { packet }]]);
  await importPocketLogs(review);
  expect(invoke).toHaveBeenLastCalledWith('import_pocket_logs', { packet });
});

it('stops cancelled or stale selections before any file I/O', async () => {
  for (const grant of [null, { grant_id: 'old', display_path: 'file.json' }]) {
    invoke.mockResolvedValue(grant);
    expect(await openPocketLogs(() => !grant)).toBeNull();
    expect(await savePocketPage(() => !grant)).toBe(false);
    expect(await savePocketSnapshot(snapshot, () => !grant)).toBe(false);
  }
  expect(invoke.mock.calls.every(([cmd]) => cmd === 'pick_local_file')).toBe(true);
});

it('uses a dedicated return grant and rejects a misleading export extension', async () => {
  invoke.mockResolvedValueOnce({ grant_id: 'log' }).mockResolvedValueOnce('packet');
  expect(await openPocketLogs(() => true)).toBe('packet');
  expect(invoke.mock.calls).toEqual([
    ['pick_local_file', { operation: 'pocket_return', suggested_name: '900crm-pocket-logs.json' }],
    ['read_pocket_logs', { grant_id: 'log' }],
  ]);
  invoke.mockResolvedValueOnce({ grant_id: 'file', display_path: 'list.json.csv' });
  await expect(savePocketSnapshot(snapshot, () => true)).rejects.toThrow();
  expect(invoke).toHaveBeenCalledTimes(3);
});

it('binds a phone data grant to the selected IDs and reviewed fields', async () => {
  invoke.mockResolvedValueOnce({ grant_id: 'chosen', display_path: 'contacts.json' });
  expect(await savePocketSnapshot(snapshot, () => true)).toBe(true);
  expect(invoke.mock.calls).toEqual([
    ['pick_local_file', { operation: 'pocket_data', suggested_name: '900crm-pocket.json' }],
    ['save_pocket_snapshot', { grant_id: 'chosen', contact_ids: ['one'], expected: snapshot }],
  ]);
});
