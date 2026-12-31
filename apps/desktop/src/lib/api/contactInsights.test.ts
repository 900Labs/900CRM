import { beforeEach, describe, expect, it, vi } from 'vitest';
const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
import { listContactInsights } from './contactInsights';

const row = (contact_id: string, activity_id: string, title: string, due_date: string | null, created_at = '2026-01-01') =>
  ({ contact_id, activity_id, title, due_date, created_at });

describe('visible contact insights', () => {
  beforeEach(() => invokeMock.mockReset());

  it('handles undated, overdue, open-deal and empty contacts', async () => {
    invokeMock.mockResolvedValue({ open_deal_contact_ids: ['b', 'c'], pending: [
      row('a', '1', 'Undated', null), row('b', '2', 'Past', '2000-01-01'),
    ], next_cursor: null });
    const result = await listContactInsights(['a', 'b', 'c', 'd']);
    expect(result.a).toEqual({ health: { state: 'onTrack', tone: 'success', subject: 'Undated' }, nextActivity: { subject: 'Undated', dueDate: null } });
    expect(result.b.health.state).toBe('overdue');
    expect(result.c.health.state).toBe('needsFollowUp');
    expect(result.d.health.state).toBe('nurture');
    expect(invokeMock).toHaveBeenCalledWith('list_contact_insights', { contact_ids: ['a', 'b', 'c', 'd'], cursor: null, limit: 500 });
  });

  it('continues even after an empty page and batches contacts', async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `c${i}`);
    invokeMock.mockResolvedValueOnce({ open_deal_contact_ids: [], pending: [], next_cursor: 'cursor-1' })
      .mockResolvedValueOnce({ open_deal_contact_ids: [], pending: [row('c0', 'last', 'First', '2000-01-01')], next_cursor: null })
      .mockResolvedValueOnce({ open_deal_contact_ids: ['c100'], pending: [], next_cursor: null });
    const result = await listContactInsights(ids);
    expect(result.c0.nextActivity?.subject).toBe('First');
    expect(result.c0.health.state).toBe('overdue');
    expect(result.c100.health.state).toBe('needsFollowUp');
    expect(invokeMock).toHaveBeenCalledTimes(3);
    expect(invokeMock.mock.calls[1][1].cursor).toBe('cursor-1');
    expect(invokeMock.mock.calls[2][1].contact_ids).toEqual(['c100']);
  });

  it('uses the previous SQL tie order regardless of cursor page order', async () => {
    invokeMock.mockResolvedValueOnce({ open_deal_contact_ids: [], pending: [
      row('a', 'z', 'Old creation', '2000-01-01', '2000-01-01'),
      row('b', 'z', 'Undated old', null, '2000-01-01'),
    ], next_cursor: 'next' }).mockResolvedValueOnce({ open_deal_contact_ids: [], pending: [
      row('a', 'z', 'New creation', '2000-01-01', '2001-01-01'),
      row('a', 'a', 'ID winner', '2000-01-01', '2001-01-01'),
      row('b', 'a', 'Undated newer', null, '2001-01-01'),
    ], next_cursor: null });
    const result = await listContactInsights(['a', 'b']);
    expect(result.a.nextActivity?.subject).toBe('ID winner');
    expect(result.a.health.subject).toBe('ID winner');
    expect(result.b.nextActivity?.subject).toBe('Undated newer');
  });

  it.each(['', undefined, 'same'])('rejects invalid or repeated cursor %s', async (cursor) => {
    invokeMock.mockResolvedValue({ open_deal_contact_ids: [], pending: [], next_cursor: cursor });
    await expect(listContactInsights(['c'])).rejects.toThrow('cursor');
    expect(invokeMock.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('stops paging when the view changes while a request is in flight', async () => {
    let finish!: (value: unknown) => void;
    invokeMock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    let active = true;
    const request = listContactInsights(['c0'], () => active);
    active = false;
    finish({ open_deal_contact_ids: [], pending: [], next_cursor: 'next' });
    await expect(request).rejects.toThrow('cancelled');
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });
});
