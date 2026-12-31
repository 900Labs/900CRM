import type { RecurrenceFrequency } from '$lib/api/activities';

/** Calendar arithmetic in UTC avoids local daylight-saving shifts in the preview. */
export function lastRecurrenceDate(start: string, frequency: RecurrenceFrequency, count: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start);
  if (!match || !Number.isInteger(count) || count < 2 || count > 52) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  if (frequency === 'monthly') {
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + count - 1);
    const end = new Date(date);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(day, end.getUTCDate()));
  } else {
    date.setUTCDate(date.getUTCDate() + (count - 1) * (frequency === 'weekly' ? 7 : 1));
  }
  const resultYear = date.getUTCFullYear();
  if (resultYear < 1 || resultYear > 9999) return null;
  return `${String(resultYear).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}
