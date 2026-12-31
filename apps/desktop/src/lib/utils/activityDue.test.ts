import { describe, expect, it } from 'vitest';

import {
  combineDueDateAndTime,
  formatActivityDue,
  formatActivityDueTime,
  isActivityOverdue,
  localDayKey,
  moveActivityDueDate,
  parseActivityDue,
  splitDueDateAndTime,
} from './activityDue';
import { formatDate } from './formatters';

const AFTERNOON = new Date('2026-07-08T16:30:00');

describe('activity due time', () => {
  it('keeps a date-only due date pending for the full local day', () => {
    expect(isActivityOverdue('2026-07-08', false, AFTERNOON)).toBe(false);
    expect(isActivityOverdue('2026-07-07', false, AFTERNOON)).toBe(true);
    expect(parseActivityDue('2026-07-08')?.kind).toBe('date');
    expect(parseActivityDue('2026-02-31')).toBeNull();
  });

  it('marks a timed due date overdue after that clock time', () => {
    const due = combineDueDateAndTime('2026-07-08', '15:00');
    expect(due).toMatch(/T/);
    expect(isActivityOverdue(due, false, AFTERNOON)).toBe(true);
    expect(isActivityOverdue(due, false, new Date('2026-07-08T14:00:00'))).toBe(false);
    expect(isActivityOverdue(due, true, AFTERNOON)).toBe(false);
  });

  it('round-trips date and optional time without turning date-only rows into datetimes', () => {
    expect(splitDueDateAndTime('2026-07-08')).toEqual({ date: '2026-07-08', time: '' });
    expect(combineDueDateAndTime('2026-07-08', '')).toBe('2026-07-08');
    expect(combineDueDateAndTime('', '15:00')).toBeNull();
  });

  it('formats timed dues with a clock value', () => {
    const due = combineDueDateAndTime('2026-07-08', '15:00');
    expect(formatActivityDue(due, 'en-US')).toMatch(/Jul 8, 2026.*3:00\s*PM/);
    expect(formatActivityDueTime(due, 'fr-FR')).toBe('15:00');
    expect(formatActivityDue('2026-07-08', 'en-US')).toBe('Jul 8, 2026');
  });

  it('shows deliberate local midnight and keeps date-only rows free of a clock', () => {
    const date = '2026-07-08';
    const midnight = combineDueDateAndTime(date, '00:00');
    const justBefore = new Date('2026-07-07T23:59:59');
    const justAfter = new Date('2026-07-08T00:00:01');

    expect(splitDueDateAndTime(midnight)).toEqual({ date, time: '00:00' });
    expect(isActivityOverdue(midnight, false, justBefore)).toBe(false);
    expect(isActivityOverdue(midnight, false, justAfter)).toBe(true);
    expect(isActivityOverdue(date, false, justAfter)).toBe(false);
    expect(formatActivityDueTime(midnight, 'en-US')).toMatch(/^12:00\s*AM$/);
    expect(formatActivityDueTime(midnight, 'fr-FR')).toMatch(/^0?0:00$/);
    expect(formatActivityDueTime(date)).toBe('');
    expect(formatActivityDueTime(null)).toBe('');
    expect(formatActivityDueTime('invalid')).toBe('');
  });

  it('formats a calendar date directly even when the device skipped that local day', () => {
    // Pacific/Apia skipped 2011-12-30 when it moved across the date line.
    expect(formatActivityDue('2011-12-30')).toBe('Dec 30, 2011');
  });

  it('preserves local clock time when a timed activity moves across a DST boundary', () => {
    const original = new Date(2026, 2, 7, 23, 45, 37, 125).toISOString();
    const moved = new Date(2026, 2, 9, 23, 45, 37, 125).toISOString();
    expect(splitDueDateAndTime(original)).toEqual({ date: '2026-03-07', time: '23:45' });
    expect(moveActivityDueDate(original, '2026-03-09')).toBe(moved);
    expect(moveActivityDueDate(original, '2026-03-07')).toBe(original);
    expect(moveActivityDueDate(original, '')).toBeNull();
    expect(moveActivityDueDate('2026-03-07', '2026-03-09')).toBe('2026-03-09');
    expect(moveActivityDueDate(null, '2026-03-09')).toBe('2026-03-09');
  });

  it('formats date-only values as local days and still converts timed values', () => {
    expect(formatDate('2026-07-08')).toBe('2026-07-08');
    expect(formatDate('2026-07-08', 'DD/MM/YYYY')).toBe('08/07/2026');
    expect(formatDate('2026-07-08', 'MMM D, YYYY')).toBe('Jul 8, 2026');
    const timestamp = '2026-07-08T00:10:00Z';
    expect(formatDate(timestamp)).toBe(localDayKey(new Date(timestamp)));
  });
});
