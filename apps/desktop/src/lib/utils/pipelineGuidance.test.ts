import { describe, expect, it } from 'vitest';
import type { Activity } from '$lib/api/activities';
import type { Deal } from '$lib/api/deals';
import {
  dealStageAgeDays,
  derivePipelineGuidance,
  isActivityOverdue,
  nextDealActivity,
  sortDealsByNextActivity,
  weightedForecastValue,
} from '$lib/utils/pipelineGuidance';

const NOW = new Date('2026-07-08T12:00:00Z');

function deal(overrides: Partial<Deal>): Deal {
  return {
    id: 'deal-1',
    name: 'Solar rollout',
    value: 10000,
    currency: 'USD',
    stage: 'proposal',
    probability: 50,
    expectedCloseDate: '2026-08-01',
    contactId: null,
    organizationId: null,
    contactName: null,
    description: null,
    tags: [],
    createdAt: '2026-06-01T08:00:00Z',
    updatedAt: '2026-07-01T08:00:00Z',
    ...overrides,
  };
}

function activity(overrides: Partial<Activity>): Activity {
  return {
    id: 'activity-1',
    type: 'task',
    subject: 'Follow up',
    notes: null,
    dueDate: null,
    completedAt: null,
    status: 'pending',
    contactId: null,
    contactName: null,
    dealId: 'deal-1',
    dealName: null,
    createdAt: '2026-07-01T08:00:00Z',
    updatedAt: '2026-07-01T08:00:00Z',
    ...overrides,
  };
}

describe('pipeline guidance', () => {
  it('calculates weighted forecast value from deal value and probability', () => {
    expect(weightedForecastValue(deal({ value: 42000, probability: 75 }))).toBe(31500);
    expect(weightedForecastValue(deal({ value: 42000, probability: 150 }))).toBe(42000);
    expect(weightedForecastValue(deal({ value: 42000, probability: -10 }))).toBe(0);
  });

  it('reports days since the deal was last updated as stage-age proxy', () => {
    expect(dealStageAgeDays(deal({ updatedAt: '2026-07-01T23:00:00Z' }), NOW)).toBe(7);
  });

  it('uses the earliest pending due activity as the next deal activity', () => {
    const later = activity({
      id: 'later',
      subject: 'Later call',
      dueDate: '2026-07-15',
    });
    const completed = activity({
      id: 'completed',
      subject: 'Completed call',
      dueDate: '2026-07-05',
      status: 'completed',
      completedAt: '2026-07-05T12:00:00Z',
    });
    const earlier = activity({
      id: 'earlier',
      subject: 'Earlier call',
      dueDate: '2026-07-09',
    });

    expect(nextDealActivity([later, completed, earlier], NOW)?.id).toBe('earlier');
  });

  it('keeps stable due-time ties and falls back to the most recently updated unscheduled activity', () => {
    const dated = activity({ id: 'first-dated', dueDate: '2026-07-10T09:00:00Z' });
    const sameDue = activity({ id: 'same-due', dueDate: '2026-07-10T09:00:00Z', updatedAt: '2026-07-08T10:00:00Z' });
    const newerUnscheduled = activity({ id: 'newer', updatedAt: '2026-07-07T10:00:00Z' });
    const olderUnscheduled = activity({ id: 'older', updatedAt: 'invalid', createdAt: '2026-07-06T10:00:00Z' });
    expect(nextDealActivity([newerUnscheduled, dated, sameDue], NOW)?.id).toBe('first-dated');
    expect(nextDealActivity([olderUnscheduled, newerUnscheduled], NOW)?.id).toBe('newer');
  });

  it('surfaces a missed call even when the same deal has an all-day task today', () => {
    const now = new Date(2026, 6, 8, 10);
    const allDay = activity({ id: 'all-day', dueDate: '2026-07-08' });
    const call = activity({ id: 'call', type: 'call', dueDate: new Date(2026, 6, 8, 9).toISOString() });
    expect(derivePipelineGuidance({ deal: deal({}), activities: [allDay, call], now }))
      .toMatchObject({ state: 'overdue', nextActivity: { id: 'call' } });
    expect(nextDealActivity([{ ...call, status: 'completed' }, allDay], now)).toBe(allDay);
  });

  // Spring and fall clock changes in New York and Stockholm.
  it.each(['2026-03-08', '2026-11-01', '2026-03-29', '2026-10-25'])(
    'ranks the all-day task between a late appointment and the next local midnight on %s',
    (date) => {
      const late = new Date(date + 'T23:59:00');
      const midnight = new Date(late.getFullYear(), late.getMonth(), late.getDate() + 1);
      const rows = [
        activity({ id: 'tomorrow', dueDate: midnight.toISOString() }),
        activity({ id: 'all-day', dueDate: date }),
        activity({ id: 'tonight', dueDate: late.toISOString() }),
      ];
      expect(nextDealActivity(rows)?.id).toBe('tonight');
      expect(nextDealActivity(rows.slice(0, 2))?.id).toBe('all-day');
      const stage = rows.map(({ id }) => deal({ id }));
      const guidance = Object.fromEntries(stage.map((record, index) => [
        record.id,
        derivePipelineGuidance({ deal: record, activities: [rows[index]], now: late }),
      ]));
      expect(sortDealsByNextActivity(stage, guidance).map(({ id }) => id))
        .toEqual(['tonight', 'all-day', 'tomorrow']);
    },
  );

  it('orders pending follow-ups across local midnight and leaves the original stage untouched', () => {
    const beforeMidnight = new Date(2026, 6, 7, 23, 45).toISOString();
    const afterMidnight = new Date(2026, 6, 8, 0, 15).toISOString();
    const byId: Record<string, Activity[]> = {
      completed: [activity({ status: 'completed', dueDate: '2000-01-01' })],
      later: [activity({ dueDate: afterMidnight })],
      noActivity: [],
      undated: [activity({})],
      dateOnly: [activity({ dueDate: '2026-07-08' })],
      invalid: [activity({ dueDate: 'not-a-date' })],
      earliest: [activity({ dueDate: afterMidnight }), activity({ dueDate: beforeMidnight })],
      tied: [activity({ dueDate: afterMidnight })],
    };
    const stage = Object.keys(byId).map((id) => deal({ id }));
    const guidance = Object.fromEntries(stage.map((record) => [
      record.id,
      derivePipelineGuidance({ deal: record, activities: byId[record.id], now: NOW }),
    ]));
    const ordered = sortDealsByNextActivity(stage, guidance);
    expect(ordered.map((item) => item.id)).toEqual([
      'earliest', 'later', 'tied', 'dateOnly', 'undated', 'invalid', 'completed', 'noActivity',
    ]);
    expect(stage.map((item) => item.id)).toEqual(Object.keys(byId));
  });

  it('uses the local date for all-day follow-ups and the actual time for timed follow-ups', () => {
    const now = new Date(2026, 6, 8, 23, 30);
    const elapsedTime = new Date(2026, 6, 8, 22, 30).toISOString();
    const futureTime = new Date(2026, 6, 8, 23, 59).toISOString();
    expect(isActivityOverdue(activity({ dueDate: '2026-07-08' }), now)).toBe(false);
    expect(isActivityOverdue(activity({ dueDate: elapsedTime }), now)).toBe(true);
    expect(isActivityOverdue(activity({ dueDate: futureTime }), now)).toBe(false);
    expect(isActivityOverdue(activity({ dueDate: elapsedTime, status: 'completed' }), now)).toBe(false);
  });

  it('flags open deals without activity as needing follow-up', () => {
    expect(
      derivePipelineGuidance({
        deal: deal({ updatedAt: '2026-07-07T08:00:00Z' }),
        activities: [],
        now: NOW,
      }),
    ).toMatchObject({
      state: 'needsFollowUp',
      tone: 'warning',
      stageAgeDays: 1,
      nextActivity: null,
      weightedForecastValue: 5000,
    });
  });

  it('flags overdue next activity before stale guidance', () => {
    expect(
      derivePipelineGuidance({
        deal: deal({ updatedAt: '2026-06-01T08:00:00Z' }),
        activities: [
          activity({
            id: 'overdue',
            subject: 'Overdue call',
            dueDate: '2026-07-01',
            status: 'pending',
          }),
        ],
        now: NOW,
      }),
    ).toMatchObject({
      state: 'overdue',
      tone: 'danger',
    });
  });

  it('flags stale deals with a future next activity when the deal has not changed recently', () => {
    expect(
      derivePipelineGuidance({
        deal: deal({ updatedAt: '2026-06-01T08:00:00Z' }),
        activities: [
          activity({
            id: 'future',
            subject: 'Future call',
            dueDate: '2026-07-20',
          }),
        ],
        now: NOW,
        staleDays: 14,
      }),
    ).toMatchObject({
      state: 'stale',
      tone: 'warning',
      stageAgeDays: 37,
    });
  });

  it('flags open deals with current follow-up as on track', () => {
    expect(
      derivePipelineGuidance({
        deal: deal({ updatedAt: '2026-07-06T08:00:00Z' }),
        activities: [
          activity({
            id: 'future',
            subject: 'Future call',
            dueDate: '2026-07-20',
          }),
        ],
        now: NOW,
      }),
    ).toMatchObject({
      state: 'onTrack',
      tone: 'success',
      stageAgeDays: 2,
    });
  });

  it('does not show next-step warnings for closed deals', () => {
    expect(
      derivePipelineGuidance({
        deal: deal({ stage: 'closedWon' }),
        activities: [],
        now: NOW,
      }).state,
    ).toBe('closedWon');

    expect(
      derivePipelineGuidance({
        deal: deal({ stage: 'closedLost' }),
        activities: [
          activity({
            id: 'overdue',
            dueDate: '2026-07-01',
            status: 'overdue',
          }),
        ],
        now: NOW,
      }).state,
    ).toBe('closedLost');
  });
});
