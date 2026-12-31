import { describe, expect, it } from 'vitest';
import { lastRecurrenceDate } from './recurrence';

describe('recurrence preview', () => {
  it('uses the original day when clamping month ends', () => {
    expect(lastRecurrenceDate('2028-01-31', 'monthly', 2)).toBe('2028-02-29');
    expect(lastRecurrenceDate('2028-01-31', 'monthly', 3)).toBe('2028-03-31');
    expect(lastRecurrenceDate('2027-01-31', 'monthly', 2)).toBe('2027-02-28');
  });
  it('adds calendar days across month and daylight saving boundaries', () => {
    expect(lastRecurrenceDate('2026-03-07', 'daily', 3)).toBe('2026-03-09');
    expect(lastRecurrenceDate('2026-12-28', 'weekly', 2)).toBe('2027-01-04');
  });
  it('rejects invalid dates and counts', () => {
    expect(lastRecurrenceDate('2026-02-30', 'daily', 2)).toBeNull();
    expect(lastRecurrenceDate('2026-02-01', 'daily', 1)).toBeNull();
    expect(lastRecurrenceDate('2026-02-01', 'daily', 53)).toBeNull();
    expect(lastRecurrenceDate('2026-02-01', 'daily', 2.5)).toBeNull();
  });
});
