import type { Activity, ActivityStatus } from '$lib/api/activities';
import { activityDueTimestamp, localDayKey, parseActivityDue } from './activityDue';

export { localDayKey } from './activityDue';

export type ActivityDueBucket =
  | 'overdue'
  | 'today'
  | 'thisWeek'
  | 'later'
  | 'unscheduled'
  | 'completed';

export interface ActivityBucket {
  bucket: ActivityDueBucket;
  activities: Activity[];
}

export interface ActivityWorkbenchSummary {
  overdue: number;
  today: number;
  thisWeek: number;
  later: number;
  unscheduled: number;
  completed: number;
  open: number;
}

export interface ActivityWorkbench {
  buckets: ActivityBucket[];
  summary: ActivityWorkbenchSummary;
}

export const ACTIVITY_DUE_BUCKETS: ActivityDueBucket[] = [
  'overdue',
  'today',
  'thisWeek',
  'later',
  'unscheduled',
  'completed',
];

function activityUpdatedTime(activity: Pick<Activity, 'updatedAt' | 'createdAt'>): number {
  const updated = Date.parse(activity.updatedAt);
  if (Number.isFinite(updated)) {
    return updated;
  }

  const created = Date.parse(activity.createdAt);
  return Number.isFinite(created) ? created : 0;
}

export function addLocalDays(now: Date, days: number): string {
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return localDayKey(target);
}

export function bucketActivityByDueDate(
  activity: Pick<Activity, 'dueDate' | 'status'>,
  now: Date = new Date(),
): ActivityDueBucket {
  if (activity.status === 'completed') {
    return 'completed';
  }

  const due = parseActivityDue(activity.dueDate);
  if (!due) {
    return 'unscheduled';
  }

  const today = localDayKey(now);
  if (due.kind === 'datetime' ? due.at < now.getTime() : due.dateKey < today) {
    return 'overdue';
  }

  if (due.dateKey === today) {
    return 'today';
  }

  if (due.dateKey < addLocalDays(now, 8)) {
    return 'thisWeek';
  }

  return 'later';
}

export function sortActivitiesForWorkbench(activities: Activity[]): Activity[] {
  return [...activities].sort((left, right) => {
    const leftDue = activityDueTimestamp(left.dueDate) ?? Infinity;
    const rightDue = activityDueTimestamp(right.dueDate) ?? Infinity;
    if (leftDue !== rightDue) return leftDue - rightDue;
    return activityUpdatedTime(right) - activityUpdatedTime(left);
  });
}

export function buildActivityWorkbench(
  activities: Activity[],
  now: Date = new Date(),
): ActivityWorkbench {
  const grouped: Record<ActivityDueBucket, Activity[]> = {
    overdue: [],
    today: [],
    thisWeek: [],
    later: [],
    unscheduled: [],
    completed: [],
  };

  for (const activity of activities) {
    grouped[bucketActivityByDueDate(activity, now)].push(activity);
  }

  const buckets = ACTIVITY_DUE_BUCKETS.map((bucket) => ({
    bucket,
    activities: bucket === 'completed'
      ? grouped.completed.sort((left, right) => activityUpdatedTime(right) - activityUpdatedTime(left))
      : sortActivitiesForWorkbench(grouped[bucket]),
  }));

  return {
    buckets,
    summary: {
      overdue: grouped.overdue.length,
      today: grouped.today.length,
      thisWeek: grouped.thisWeek.length,
      later: grouped.later.length,
      unscheduled: grouped.unscheduled.length,
      completed: grouped.completed.length,
      open: activities.filter((activity) => activity.status !== 'completed').length,
    },
  };
}

export function statusForDueBucket(bucket: ActivityDueBucket): ActivityStatus | '' {
  if (bucket === 'overdue' || bucket === 'completed') {
    return bucket;
  }

  return '';
}
