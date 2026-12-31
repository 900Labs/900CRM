import { describe, expect, it } from 'vitest';
import type { ActivityDayScheduleRow } from '$lib/api/activities';
import { buildActivityDay, prepareActivityDaySchedule } from './activityDay';

function activity(id: string, dueDate: string | null, updatedAt?: string): ActivityDayScheduleRow {
  return {
    id,
    due_date: dueDate,
    completed: updatedAt !== undefined,
    updated_at: updatedAt ?? '2026-12-01T10:00:00Z',
    created_at: '2026-12-01T10:00:00Z',
  };
}

function sections(rows: ActivityDayScheduleRow[], now: Date) {
  return Object.fromEntries(buildActivityDay(prepareActivityDaySchedule(rows), now)
    .map(({ key, rows }) => [key, rows]));
}

describe('Activities Day', () => {
  it('pins clock appointments ahead of all-day work and merges future dates in order', () => {
    const rows = [
      activity('all-day', '2026-12-14'),
      activity('afternoon', '2026-12-14T16:30:00'),
      activity('later', '2027-01-21'),
      activity('expired', '2026-12-14T08:30:00'),
      activity('tomorrow', '2026-12-15'),
      activity('now', '2026-12-14T10:15:00'),
      activity('next week', '2026-12-21'),
      activity('unscheduled', null),
      activity('unknown', 'invalid'),
      activity('yesterday', '2026-12-13'),
    ];
    expect(sections(rows, new Date('2026-12-14T10:15:00'))).toEqual({
      overdue: ['yesterday', 'expired'],
      today: ['now', 'afternoon', 'all-day'],
      next: ['tomorrow', 'next week', 'later'],
      completed: [],
      unscheduled: ['unscheduled', 'unknown'],
    });
  });

  it('uses the update time for completed logs, including unscheduled and future work', () => {
    const rows = [
      activity('old log', null, '2026-12-12T10:00:00Z'),
      activity('done early', '2026-12-20', '2026-12-13T10:00:00Z'),
      activity('just done', '2026-12-08', '2026-12-14T09:00:00Z'),
    ];
    expect(sections(rows, new Date('2026-12-14T12:15:00'))).toEqual({
      overdue: [], today: [], next: [], unscheduled: [],
      completed: ['just done', 'done early', 'old log'],
    });
  });

  it('reclassifies timed rows without relying on the status from the last read', () => {
    const midnight = new Date(2027, 0, 1, 0);
    const rows = [
      activity('year end', '2026-12-31'),
      activity('new year', '2027-01-01'),
      activity('midnight', midnight.toISOString()),
    ];
    expect(sections(rows, new Date(midnight.getTime() - 1))).toMatchObject({
      overdue: [], today: ['year end'], next: ['new year', 'midnight'],
    });
    expect(sections(rows, midnight)).toMatchObject({
      overdue: ['year end'], today: ['midnight', 'new year'], next: [],
    });
    expect(sections(rows, new Date(midnight.getTime() + 1))).toMatchObject({
      overdue: ['year end', 'midnight'], today: ['new year'], next: [],
    });
  });

  it('orders offset timestamps by instant and uses creation time when an update time is invalid', () => {
    const sameUpdate = '2026-12-10T10:00:00Z';
    const rows = [
      activity('late offset', '2026-12-15T07:00:00-03:00', sameUpdate),
      activity('early offset', '2026-12-15T09:00:00+02:00', sameUpdate),
      { ...activity('legacy update', null, 'invalid'), created_at: '2026-12-11T00:00:00Z' },
      activity('no due date', null, sameUpdate),
    ];
    expect(sections(rows, new Date('2026-12-14T12:15:00')).completed)
      .toEqual(['legacy update', 'no due date', 'early offset', 'late offset']);
  });
});
