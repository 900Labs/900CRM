import type { ActivityDayScheduleRow } from '$lib/api/activities';
import { localDayKey, parseActivityDue, type ParsedActivityDue } from './activityDue';
import { addLocalDays } from './activityWorkbench';

type OrderedRow = { id: string; updated: number };
type ScheduledRow = OrderedRow & { due: ParsedActivityDue };

function activityUpdatedTime(row: ActivityDayScheduleRow): number {
  const updated = Date.parse(row.updated_at);
  if (Number.isFinite(updated)) return updated;
  const created = Date.parse(row.created_at);
  return Number.isFinite(created) ? created : 0;
}

/** Parse and order the schedule once. A clock tick only changes group membership. */
export function prepareActivityDaySchedule(rows: ActivityDayScheduleRow[]) {
  const scheduled: ScheduledRow[] = [];
  const unscheduled: OrderedRow[] = [];
  const completed: Array<OrderedRow & { dueTime: number }> = [];
  // Storage orders by deadline. Tasks sharing a date can reuse the parsed
  // value without a second index or a cache that outlives the schedule.
  let previous: string | null = null;
  let due: ParsedActivityDue | null = null;
  for (const row of rows) {
    if (row.due_date !== previous) {
      previous = row.due_date;
      due = parseActivityDue(previous);
    }
    const ordered = { id: row.id, updated: activityUpdatedTime(row) };
    if (row.completed) completed.push({ ...ordered, dueTime: due?.at ?? 0 });
    else if (due) scheduled.push({ ...ordered, due });
    else unscheduled.push(ordered);
  }

  // Ties retain the stable order supplied by storage. Completed rows previously
  // used the list's due-time order as a tie break for matching update times.
  scheduled.sort((left, right) => left.due.at - right.due.at || right.updated - left.updated);
  unscheduled.sort((left, right) => right.updated - left.updated);
  completed.sort((left, right) => right.updated - left.updated || left.dueTime - right.dueTime);
  return {
    scheduled: scheduled.map(({ id, due }) => ({ id, due })),
    unscheduled: unscheduled.map(({ id }) => id),
    completed: completed.map(({ id }) => id),
  };
}

/**
 * Day covers the whole workspace independently of List and Calendar filters.
 */
export function buildActivityDay(schedule: ReturnType<typeof prepareActivityDaySchedule>, now: Date) {
  const overdue: string[] = [];
  const timed: string[] = [];
  const allDay: string[] = [];
  const thisWeek: string[] = [];
  const later: string[] = [];
  const today = localDayKey(now);
  const dayEight = addLocalDays(now, 8);
  const nowTime = now.getTime();
  for (const { id, due } of schedule.scheduled) {
    if (due.kind === 'datetime' ? due.at < nowTime : due.dateKey < today) overdue.push(id);
    else if (due.dateKey === today) (due.kind === 'datetime' ? timed : allDay).push(id);
    else (due.dateKey < dayEight ? thisWeek : later).push(id);
  }

  return [
    { key: 'overdue', title: 'activities.buckets.overdue', rows: overdue },
    { key: 'today', title: 'activities.buckets.today', rows: [...timed, ...allDay] },
    { key: 'next', title: 'activities.dayNext', rows: [...thisWeek, ...later] },
    { key: 'completed', title: 'activities.dayCompleted', rows: schedule.completed },
    { key: 'unscheduled', title: 'activities.buckets.unscheduled', rows: schedule.unscheduled },
  ] as const;
}
