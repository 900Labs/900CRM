import type { Activity } from '$lib/api/activities';
import type { Deal } from '$lib/api/deals';
import { isActivityOverdue as isDuePast, parseActivityDue } from './activityDue';

export type PipelineGuidanceState =
  | 'closedWon'
  | 'closedLost'
  | 'overdue'
  | 'needsFollowUp'
  | 'stale'
  | 'onTrack';

export type PipelineGuidanceTone = 'neutral' | 'success' | 'danger' | 'warning';

export interface PipelineGuidance {
  state: PipelineGuidanceState;
  tone: PipelineGuidanceTone;
  stageAgeDays: number | null;
  weightedForecastValue: number;
  nextActivity: Activity | null;
}

export const PIPELINE_STALE_DEAL_DAYS = 14;

function parseTime(value: string | null | undefined): number | null {
  const time = Date.parse(value ?? '');
  return Number.isFinite(time) ? time : null;
}

function startOfUtcDay(time: number): number {
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function daysBetween(startTime: number, endTime: number): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.max(0, Math.floor((startOfUtcDay(endTime) - startOfUtcDay(startTime)) / msPerDay));
}

export function weightedForecastValue(deal: Pick<Deal, 'value' | 'probability'>): number {
  const probability = Number.isFinite(deal.probability) ? Math.min(Math.max(deal.probability, 0), 100) : 0;
  const value = Number.isFinite(deal.value) ? deal.value : 0;
  return value * (probability / 100);
}

export function isDealClosed(deal: Pick<Deal, 'stage'>): boolean {
  return deal.stage === 'closedWon' || deal.stage === 'closedLost';
}

export function dealStageAgeDays(
  deal: Pick<Deal, 'updatedAt'>,
  now: Date = new Date(),
): number | null {
  const updatedTime = parseTime(deal.updatedAt);
  if (updatedTime === null) {
    return null;
  }

  return daysBetween(updatedTime, now.getTime());
}

function activityDeadline(value: Activity['dueDate'] | undefined): number | null {
  const due = parseActivityDue(value);
  if (!due) return null;
  if (due.kind === 'datetime') return due.at;
  // All-day work stays pending until the next local midnight, even on 23/25-hour days.
  return new Date(due.at).setHours(24, 0, 0, 0) - 1;
}

export function nextDealActivity(
  activities: Activity[],
  _now: Date = new Date(),
): Activity | null {
  let next: Activity | null = null;
  let earliestDue = Infinity;
  let latestUnscheduledUpdate = -Infinity;
  for (const activity of activities) {
    if (activity.status === 'completed') continue;

    const due = activityDeadline(activity.dueDate);
    if (due !== null) {
      if (due < earliestDue) {
        earliestDue = due;
        next = activity;
      }
    } else if (earliestDue === Infinity) {
      const updated = parseTime(activity.updatedAt) ?? parseTime(activity.createdAt) ?? 0;
      if (updated > latestUnscheduledUpdate) {
        latestUnscheduledUpdate = updated;
        next = activity;
      }
    }
  }
  return next;
}

/** Use the drawer's next activity and preserve board order for equal due times. */
export function sortDealsByNextActivity(
  deals: readonly Deal[],
  guidanceByDealId: Readonly<Record<string, PipelineGuidance>>,
): Deal[] {
  // Parse each due date just once, without reordering the store's stage array.
  return deals.map((deal) => {
    const activity = guidanceByDealId[deal.id]?.nextActivity;
    const due = activityDeadline(activity?.dueDate);
    // Scheduled, then undated pending, then no pending activity.
    const group = due !== null ? 0 : activity ? 1 : 2;
    return { deal, group, due: due ?? 0 };
  })
    .sort((a, b) => a.group - b.group || a.due - b.due)
    .map(({ deal }) => deal);
}

export function isActivityOverdue(
  activity: Pick<Activity, 'status' | 'dueDate'> | null,
  now: Date = new Date(),
): boolean {
  return activity !== null && isDuePast(activity.dueDate, activity.status === 'completed', now);
}

export function derivePipelineGuidance({
  deal,
  activities,
  now = new Date(),
  staleDays = PIPELINE_STALE_DEAL_DAYS,
}: {
  deal: Deal;
  activities: Activity[];
  now?: Date;
  staleDays?: number;
}): PipelineGuidance {
  const stageAgeDays = dealStageAgeDays(deal, now);
  const nextActivity = nextDealActivity(activities, now);
  const weightedForecast = weightedForecastValue(deal);

  if (deal.stage === 'closedWon') {
    return {
      state: 'closedWon',
      tone: 'success',
      stageAgeDays,
      weightedForecastValue: weightedForecast,
      nextActivity,
    };
  }

  if (deal.stage === 'closedLost') {
    return {
      state: 'closedLost',
      tone: 'neutral',
      stageAgeDays,
      weightedForecastValue: weightedForecast,
      nextActivity,
    };
  }

  if (isActivityOverdue(nextActivity, now)) {
    return {
      state: 'overdue',
      tone: 'danger',
      stageAgeDays,
      weightedForecastValue: weightedForecast,
      nextActivity,
    };
  }

  if (!nextActivity) {
    return {
      state: 'needsFollowUp',
      tone: 'warning',
      stageAgeDays,
      weightedForecastValue: weightedForecast,
      nextActivity,
    };
  }

  if (stageAgeDays !== null && stageAgeDays >= staleDays) {
    return {
      state: 'stale',
      tone: 'warning',
      stageAgeDays,
      weightedForecastValue: weightedForecast,
      nextActivity,
    };
  }

  return {
    state: 'onTrack',
    tone: 'success',
    stageAgeDays,
    weightedForecastValue: weightedForecast,
    nextActivity,
  };
}
