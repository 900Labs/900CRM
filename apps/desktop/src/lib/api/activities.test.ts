import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}));

import {
  addActivityLink,
  createActivity,
  createActivitySeries,
  getActivityDayLabels,
  listActivities,
  listAllActivities,
  listActivitiesForDeals,
  listActivityLinks,
  listActivityLinksForActivities,
  listReminderActivities,
  logJustHappened,
  removeActivityLink,
  updateActivity,
} from './activities';
import { combineDueDateAndTime } from '../utils/activityDue';
import { activityStore } from '../stores/activities';

const backendActivity = {
  id: 'activity-1',
  activity_type: 'task',
  title: 'Follow up',
  description: 'Call this week',
  due_date: '2026-07-15',
  completed: false,
  contact_id: 'contact-1',
  deal_id: 'deal-1',
  created_at: '2026-06-24T08:00:00Z',
  updated_at: '2026-06-24T09:00:00Z',
};

const backendActivityLink = {
  id: 'activity-link-1',
  activity_id: 'activity-1',
  entity_type: 'organization' as const,
  entity_id: 'org-1',
  created_at: '2026-06-24T08:30:00Z',
  deleted_at: null,
  device_id: 'device-1',
};

describe('activity API', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates a series with raw local due date and maps each occurrence', async () => {
    invokeMock.mockResolvedValueOnce([backendActivity, { ...backendActivity, id: 'activity-2', due_date: '2026-07-22' }]);
    const result = await createActivitySeries({
      type: 'task', subject: 'Follow up', notes: null, dueDate: '2026-07-15T09:30',
      contactId: 'contact-1', dealId: 'deal-1', organizationId: 'org-1', frequency: 'weekly', count: 2,
    });
    expect(invokeMock).toHaveBeenCalledWith('create_activity_series', {
      activity_type: 'task', title: 'Follow up', description: '', due_date: '2026-07-15T09:30',
      contact_id: 'contact-1', deal_id: 'deal-1', organization_id: 'org-1', frequency: 'weekly', count: 2,
    });
    expect(result.map((activity) => activity.id)).toEqual(['activity-1', 'activity-2']);
  });

  it('refreshes retained activities and invalidates Day after a series is created', async () => {
    const release = activityStore.retainActivityList();
    const previousVersion = activityStore.activityRefreshVersion;
    const previousRelationships = activityStore.relationshipRefreshVersion;
    invokeMock.mockResolvedValueOnce([backendActivity, { ...backendActivity, id: 'activity-2' }]);
    try {
      await activityStore.createActivitySeries({
        type: 'task', subject: 'Follow up', notes: null, dueDate: '2026-07-15',
        contactId: null, dealId: null, frequency: 'weekly', count: 2,
      });
      expect(activityStore.activities.map((activity) => activity.id)).toEqual(['activity-1', 'activity-2']);
      expect(activityStore.activityRefreshVersion).toBe(previousVersion + 1);
      expect(activityStore.relationshipRefreshVersion).toBe(previousRelationships + 1);
    } finally {
      release();
    }
  });

  it('reads compact Day relationship labels with one request for the visible activity IDs', async () => {
    const organizations = [{ id: 'org-1', name: 'Warehouse' }];
    const deals = [{ id: 'deal-1', name: 'Renewal' }];
    invokeMock.mockResolvedValueOnce({
      contacts: [{ id: 'contact-1', first_name: 'Nina', last_name: 'Reyes', email: '' }],
      organizations,
      deals,
    });

    await expect(getActivityDayLabels([])).resolves.toEqual({ contacts: [], organizations: [], deals: [] });
    await expect(getActivityDayLabels(['activity-1', 'activity-2'])).resolves.toEqual({
      contacts: [{ id: 'contact-1', firstName: 'Nina', lastName: 'Reyes', email: null }],
      organizations,
      deals,
    });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('get_activity_day_labels', {
      activity_ids: ['activity-1', 'activity-2'],
    });
  });

  it('creates a scheduled activity with its organization in the same request', async () => {
    invokeMock.mockResolvedValueOnce({ ...backendActivity, completed: false });

    await expect(createActivity({
      type: 'task',
      subject: 'Follow up',
      notes: null,
      dueDate: '2026-07-15',
      contactId: 'contact-1',
      dealId: 'deal-1',
      organizationId: 'org-1',
    })).resolves.toMatchObject({ completedAt: null });

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('create_activity', {
      activity_type: 'task',
      title: 'Follow up',
      description: '',
      due_date: '2026-07-15',
      contact_id: 'contact-1',
      deal_id: 'deal-1',
      organization_id: 'org-1',
    });
  });

  it.each([
    { type: 'visit', contactId: 'contact-1', dealId: null, organizationId: null },
    { type: 'whatsapp', contactId: null, dealId: null, organizationId: 'org-1' },
    { type: 'sms', contactId: 'contact-1', dealId: 'deal-1', organizationId: null },
    { type: 'visit', contactId: null, dealId: null, organizationId: null },
  ] as const)('creates a completed $type quick log and its links in one request', async (input) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T15:00:00+02:00'));
    invokeMock.mockResolvedValueOnce({
      ...backendActivity,
      activity_type: input.type,
      due_date: '2026-07-08T13:00:00.000Z',
      updated_at: '2026-07-08T13:00:00.000Z',
      completed: true,
      contact_id: input.contactId,
      deal_id: input.dealId,
    });

    await expect(logJustHappened({ ...input, subject: 'Just happened' })).resolves.toMatchObject({
      type: input.type,
      status: 'completed',
      completedAt: '2026-07-08T13:00:00.000Z',
    });

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('create_activity', {
      activity_type: input.type,
      title: 'Just happened',
      description: '',
      due_date: '2026-07-08T13:00:00.000Z',
      contact_id: input.contactId,
      deal_id: input.dealId,
      organization_id: input.organizationId,
      completed: true,
    });
  });

  it('keeps date-only activities due today pending for the full local day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T18:30:00'));
    invokeMock.mockResolvedValueOnce([
      {
        ...backendActivity,
        id: 'today',
        due_date: '2026-07-08',
        completed: false,
      },
      {
        ...backendActivity,
        id: 'yesterday',
        due_date: '2026-07-07',
        completed: false,
      },
    ]);

    await expect(listActivities({ sortBy: 'dueDate', sortDir: 'asc' })).resolves.toMatchObject([
      { id: 'yesterday', status: 'overdue' },
      { id: 'today', status: 'pending' },
    ]);

    expect(invokeMock).toHaveBeenCalledWith('list_activities', {
      limit: 200,
      offset: 0,
    });
  });

  it('marks a timed due date overdue after that clock time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T16:30:00'));
    invokeMock.mockResolvedValueOnce([
      {
        ...backendActivity,
        id: 'afternoon',
        activity_type: 'visit',
        due_date: combineDueDateAndTime('2026-07-08', '15:00'),
        completed: false,
      },
    ]);

    await expect(listActivities()).resolves.toMatchObject([
      { id: 'afternoon', type: 'visit', status: 'overdue' },
    ]);
  });

  it('sends an empty description string for cleared notes', async () => {
    invokeMock
      .mockResolvedValueOnce({ ...backendActivity, description: 'Original' })
      .mockResolvedValueOnce({ ...backendActivity, description: '' })
      .mockResolvedValueOnce({ ...backendActivity, description: 'Replacement' });

    await expect(updateActivity('activity-1', {})).resolves.toMatchObject({ notes: 'Original' });
    await expect(updateActivity('activity-1', { notes: null })).resolves.toMatchObject({ notes: null });
    await expect(updateActivity('activity-1', { notes: 'Replacement' })).resolves.toMatchObject({ notes: 'Replacement' });

    expect(invokeMock.mock.calls.map(([, args]) => JSON.parse(JSON.stringify(args)))).toEqual([
      { id: 'activity-1' },
      { id: 'activity-1', description: '' },
      { id: 'activity-1', description: 'Replacement' },
    ]);
  });

  it('omits absent nullable update fields and sends explicit reset flags intentionally', async () => {
    invokeMock.mockResolvedValueOnce(backendActivity);

    await updateActivity('activity-1', { subject: 'Follow up' });

    let args = invokeMock.mock.calls[0][1] as Record<string, unknown>;
    expect(args).toMatchObject({
      id: 'activity-1',
      title: 'Follow up',
    });
    expect(args).not.toHaveProperty('due_date');
    expect(args).not.toHaveProperty('reset_due_date');
    expect(args).not.toHaveProperty('contact_id');
    expect(args).not.toHaveProperty('reset_contact_id');
    expect(args).not.toHaveProperty('deal_id');
    expect(args).not.toHaveProperty('reset_deal_id');

    invokeMock.mockReset();
    invokeMock.mockResolvedValueOnce({
      ...backendActivity,
      due_date: null,
      contact_id: null,
      deal_id: null,
    });

    await updateActivity('activity-1', {
      dueDate: null,
      contactId: null,
      dealId: null,
    });

    args = invokeMock.mock.calls[0][1] as Record<string, unknown>;
    expect(args).toMatchObject({
      id: 'activity-1',
      reset_due_date: true,
      reset_contact_id: true,
      reset_deal_id: true,
    });
    expect(args).not.toHaveProperty('due_date');
    expect(args).not.toHaveProperty('contact_id');
    expect(args).not.toHaveProperty('deal_id');

    invokeMock.mockReset();
    invokeMock.mockResolvedValueOnce({
      ...backendActivity,
      due_date: null,
      contact_id: null,
      deal_id: null,
    });

    await updateActivity('activity-1', {
      dueDate: '   ',
      contactId: '   ',
      dealId: '   ',
    });

    args = invokeMock.mock.calls[0][1] as Record<string, unknown>;
    expect(args).toMatchObject({
      id: 'activity-1',
      reset_due_date: true,
      reset_contact_id: true,
      reset_deal_id: true,
    });
  });

  it('maps nullable activity update field sets without reset flags', async () => {
    invokeMock.mockResolvedValueOnce(backendActivity);

    await updateActivity('activity-1', {
      dueDate: ' 2026-08-01 ',
      contactId: ' contact-2 ',
      dealId: ' deal-2 ',
    });

    const args = invokeMock.mock.calls[0][1] as Record<string, unknown>;
    expect(args).toMatchObject({
      id: 'activity-1',
      due_date: '2026-08-01',
      contact_id: 'contact-2',
      deal_id: 'deal-2',
    });
    expect(args).not.toHaveProperty('reset_due_date');
    expect(args).not.toHaveProperty('reset_contact_id');
    expect(args).not.toHaveProperty('reset_deal_id');
  });

  it('maps listActivitiesForDeals to the batch command', async () => {
    invokeMock.mockResolvedValueOnce([backendActivity]);

    await expect(listActivitiesForDeals([' deal-1 ', 'deal-1', ''])).resolves.toMatchObject([
      { id: 'activity-1', dealId: 'deal-1' },
    ]);
    expect(invokeMock).toHaveBeenCalledWith('list_activities_for_deals', {
      deal_ids: ['deal-1'],
      limit: 200,
      offset: 0,
    });

    invokeMock.mockReset();
    await expect(listActivitiesForDeals(['', '  '])).resolves.toEqual([]);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('maps listActivityLinksForActivities to the batch command', async () => {
    invokeMock.mockResolvedValueOnce([backendActivityLink]);

    await expect(
      listActivityLinksForActivities([' activity-1 ', 'activity-1', '']),
    ).resolves.toEqual([
      {
        id: 'activity-link-1',
        activityId: 'activity-1',
        entityType: 'organization',
        entityId: 'org-1',
        createdAt: '2026-06-24T08:30:00Z',
        deletedAt: null,
        deviceId: 'device-1',
      },
    ]);
    expect(invokeMock).toHaveBeenCalledWith('list_activity_links_for_activities', {
      activity_ids: ['activity-1'],
      limit: 200,
      offset: 0,
    });

    invokeMock.mockReset();
    await expect(listActivityLinksForActivities([])).resolves.toEqual([]);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('collects all activity pages before applying filters and sorting', async () => {
    const activities = Array.from({ length: 501 }, (_, index) => ({
      ...backendActivity,
      id: `activity-${index}`,
      activity_type: index >= 499 ? 'call' : 'task',
      title: index === 500 ? 'A follow-up' : 'Z follow-up',
    }));
    invokeMock.mockImplementation((_command, { limit, offset }) => Promise.resolve(activities.slice(offset, offset + limit)));

    const records = await listAllActivities({
      type: 'call', sortBy: 'subject', sortDir: 'asc',
      relatedEntity: { type: 'deal', id: 'deal-1' },
    });
    expect(records.map(({ id }) => id)).toEqual(['activity-500', 'activity-499']);
    expect(invokeMock.mock.calls).toEqual([0, 200, 400].map((offset) => [
      'list_activities', { limit: 200, offset, related_entity_type: 'deal', related_entity_id: 'deal-1' },
    ]));
  });

  it('stops collecting pages and releases full rows when the last activity list view leaves', async () => {
    const release = activityStore.retainActivityList();
    try {
      invokeMock.mockResolvedValueOnce([backendActivity]);
      await activityStore.loadActivities();
      expect(activityStore.activities).toHaveLength(1);

      let respond!: (rows: typeof backendActivity[]) => void;
      const latePage = new Promise<typeof backendActivity[]>((resolve) => { respond = resolve; });
      invokeMock.mockReturnValueOnce(latePage);
      const loading = activityStore.loadActivities();
      expect(activityStore.isLoading).toBe(true);

      release();
      const reopen = activityStore.retainActivityList();
      try {
        expect(activityStore.activities).toEqual([]);
        invokeMock.mockResolvedValueOnce([{ ...backendActivity, id: 'new-view' }]);
        await activityStore.loadActivities();
        respond(Array.from({ length: 200 }, (_, index) => ({ ...backendActivity, id: `late-${index}` })));
        await loading;
        expect(activityStore.activities.map(({ id }) => id)).toEqual(['new-view']);
        expect(activityStore.isLoading).toBe(false);
      } finally {
        reopen();
      }

      await activityStore.loadActivities();
      expect(activityStore.activities).toEqual([]);
      expect(invokeMock.mock.calls).toEqual(Array.from({ length: 3 }, () => [
        'list_activities', { limit: 200, offset: 0 },
      ]));
    } finally {
      release();
    }
  });

  it('restarts an owned list snapshot when an activity is written while it loads', async () => {
    const release = activityStore.retainActivityList();
    try {
      let respond!: (rows: typeof backendActivity[]) => void;
      const stale = new Promise<typeof backendActivity[]>((resolve) => { respond = resolve; });
      const completed = { ...backendActivity, completed: true };
      invokeMock.mockReturnValueOnce(stale).mockResolvedValueOnce(completed).mockResolvedValueOnce([completed]);

      const loading = activityStore.loadActivities();
      await activityStore.markComplete(backendActivity.id);
      respond([backendActivity]);
      await loading;

      expect(invokeMock.mock.calls.map(([command]) => command))
        .toEqual(['list_activities', 'mark_activity_complete', 'list_activities']);
      expect(activityStore.activities[0].status).toBe('completed');
    } finally {
      release();
    }
  });

  it('uses a fixed time window and pages reminders well beyond the old ten-row cap', async () => {
    const activities = Array.from({ length: 211 }, (_, index) => ({ ...backendActivity, id: `reminder-${index}` }));
    invokeMock.mockImplementation((_command, { limit, offset }) => Promise.resolve(activities.slice(offset, offset + limit)));
    const after = new Date('2026-07-14T08:00:00Z');
    const before = new Date('2026-07-14T08:30:00Z');
    await expect(listReminderActivities(after, before)).resolves.toHaveLength(211);
    expect(invokeMock.mock.calls).toEqual([0, 200].map((offset) => [
      'list_reminder_activities', { after: after.toISOString(), before: before.toISOString(), limit: 200, offset },
    ]));
  });

  it('chunks deal IDs, pages each chunk, and deduplicates activities linked to multiple chunks', async () => {
    const activities = Array.from({ length: 201 }, (_, index) => ({ ...backendActivity, id: `activity-${index}` }));
    const dealIds = Array.from({ length: 501 }, (_, index) => `deal-${index}`);
    invokeMock
      .mockResolvedValueOnce(activities.slice(0, 200))
      .mockResolvedValueOnce(activities.slice(200))
      .mockResolvedValueOnce([activities[200]])
      .mockResolvedValueOnce([]);
    await expect(listActivitiesForDeals(dealIds)).resolves.toHaveLength(201);
    expect(invokeMock.mock.calls.map(([, { deal_ids, limit, offset }]) => [deal_ids.length, limit, offset]))
      .toEqual([[200, 200, 0], [200, 200, 200], [200, 200, 0], [101, 200, 0]]);
  });

  it('maps activity link wrappers to Tauri commands', async () => {
    invokeMock.mockResolvedValueOnce([backendActivityLink]);

    await expect(listActivityLinks(' activity-1 ')).resolves.toEqual([
      {
        id: 'activity-link-1',
        activityId: 'activity-1',
        entityType: 'organization',
        entityId: 'org-1',
        createdAt: '2026-06-24T08:30:00Z',
        deletedAt: null,
        deviceId: 'device-1',
      },
    ]);
    expect(invokeMock).toHaveBeenCalledWith('list_activity_links', {
      activity_id: 'activity-1',
    });

    invokeMock.mockReset();
    invokeMock.mockResolvedValueOnce(backendActivityLink);

    await expect(addActivityLink(' activity-1 ', 'organization', ' org-1 ')).resolves.toMatchObject({
      id: 'activity-link-1',
      entityType: 'organization',
      entityId: 'org-1',
    });
    expect(invokeMock).toHaveBeenCalledWith('add_activity_link', {
      activity_id: 'activity-1',
      entity_type: 'organization',
      entity_id: 'org-1',
    });

    invokeMock.mockReset();
    invokeMock.mockResolvedValueOnce({ ...backendActivityLink, deleted_at: '2026-06-24T10:00:00Z' });

    await expect(removeActivityLink('activity-1', 'organization', 'org-1')).resolves.toMatchObject({
      id: 'activity-link-1',
      deletedAt: '2026-06-24T10:00:00Z',
    });
    expect(invokeMock).toHaveBeenCalledWith('remove_activity_link', {
      activity_id: 'activity-1',
      entity_type: 'organization',
      entity_id: 'org-1',
    });
  });
});
