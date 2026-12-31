import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
import { pickLocalFile } from './localFile';

describe('local file picker', () => {
  beforeEach(() => invokeMock.mockReset());

  it('passes the picker purpose and returns the opaque grant separately from its label', async () => {
    invokeMock.mockResolvedValue({ grant_id: 'opaque-grant', display_path: '/chosen/report.csv' });
    await expect(pickLocalFile('export', { suggested_name: 'report.csv' })).resolves.toEqual({
      grant_id: 'opaque-grant', display_path: '/chosen/report.csv',
    });
    expect(invokeMock).toHaveBeenCalledWith('pick_local_file', {
      operation: 'export', suggested_name: 'report.csv',
    });
  });

  it('preserves cancellation without issuing another command', async () => {
    invokeMock.mockResolvedValue(null);
    await expect(pickLocalFile('backup_restore')).resolves.toBeNull();
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });
});
