// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  getActivityDayLabels, getActivityDayRows, listActivityDaySchedule,
  type Activity, type ActivityDayScheduleRow, type ActivityRelationshipRecords,
} from '$lib/api/activities';
import { activityStore } from '$lib/stores/activities';
import { uiStore } from '$lib/stores/ui';
import ActivityDay from './ActivityDay.svelte';

vi.mock('$lib/api/activities', async (importOriginal) => ({
  ...await importOriginal<typeof import('$lib/api/activities')>(),
  listActivityDaySchedule: vi.fn(),
  getActivityDayRows: vi.fn(),
  getActivityDayLabels: vi.fn(),
}));

const props = {
  calendarLocale: 'en',
  now: new Date('2027-01-31T12:00:00'),
  linkIndex: {},
  watchActivityLinks: () => undefined,
  revealActivityId: null,
  deleteOneActivity: vi.fn(async () => {}),
  deletingActivity: false,
};
const emptyLabels: ActivityRelationshipRecords = { contacts: [], organizations: [], deals: [] };

function task(id: string, dueDate: string): Activity {
  return {
    id, subject: id, dueDate, type: 'task', status: 'pending', notes: null,
    contactId: null, contactName: null, dealId: null, dealName: null,
    completedAt: null, createdAt: '2027-01-01T10:00:00Z', updatedAt: '2027-01-01T10:00:00Z',
  };
}

function scheduleRow(activity: Activity): ActivityDayScheduleRow {
  return {
    id: activity.id, due_date: activity.dueDate, completed: activity.status === 'completed',
    created_at: activity.createdAt, updated_at: activity.updatedAt,
  };
}

function workspace(initial: Activity[]) {
  const records = new Map(initial.map((row) => [row.id, row]));
  vi.mocked(listActivityDaySchedule).mockImplementation(async () => [...records.values()].map(scheduleRow));
  vi.mocked(getActivityDayRows).mockImplementation(async (ids) =>
    ids.map((id) => records.get(id)!).reverse());
  return records;
}

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.mocked(getActivityDayLabels).mockResolvedValue(emptyLabels);
});

it('loads full rows and relationships only for visible Day pages, even with 10,000 later tasks', async () => {
  workspace([
    task('Today task', '2027-01-31'),
    ...Array.from({ length: 10_000 }, (_, i) => task('Later ' + i, '2027-02-20')),
  ]);
  const cancel = vi.fn();
  const watchActivityLinks = vi.fn(() => cancel);
  const view = render(ActivityDay, { ...props, watchActivityLinks });
  const next = within(await screen.findByRole('region', { name: 'Up next' }));
  expect((await next.findAllByRole('listitem')).map((row) => row.querySelector('bdi')?.textContent))
    .toEqual(['Later 0', 'Later 1', 'Later 2']);
  expect(next.getByText('10,000')).toBeTruthy();
  const firstPage = ['Today task', 'Later 0', 'Later 1', 'Later 2'];
  expect(watchActivityLinks.mock.calls).toEqual([[firstPage]]);
  expect(getActivityDayRows).toHaveBeenCalledOnce();
  expect(getActivityDayRows).toHaveBeenCalledWith(firstPage);
  expect(getActivityDayLabels).toHaveBeenCalledOnce();
  expect(getActivityDayLabels).toHaveBeenCalledWith(firstPage);
  await fireEvent.click(next.getByRole('button', { name: 'Next' }));
  expect(cancel).toHaveBeenCalledTimes(1);
  const secondPage = ['Today task', 'Later 3', 'Later 4', 'Later 5'];
  expect(await next.findByText('Later 5')).toBeTruthy();
  expect(watchActivityLinks).toHaveBeenLastCalledWith(secondPage);
  expect(getActivityDayRows).toHaveBeenLastCalledWith(secondPage);
  expect(getActivityDayLabels).toHaveBeenLastCalledWith(secondPage);
  expect(listActivityDaySchedule).toHaveBeenCalledOnce();
  await act(() => activityStore.notifyActivitiesChanged());
  expect(listActivityDaySchedule).toHaveBeenCalledTimes(2);
  expect(getActivityDayLabels).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(cancel).toHaveBeenCalledTimes(2);
});

it('keeps unsaved schedule changes on failure and reveals the moved task on its new page', async () => {
  const visit = task('Site visit', new Date('2027-01-31T15:00:00').toISOString());
  const records = workspace([visit, ...[1, 2, 3].map((n) => task('Next ' + n, '2027-02-01'))]);
  const update = vi.spyOn(activityStore, 'updateActivity').mockRejectedValueOnce(new Error('Save failed'))
    .mockImplementationOnce(async (id, patch) => {
      const updated = { ...visit, ...patch };
      records.set(id, updated);
      activityStore.notifyActivitiesChanged();
      return updated;
    });

  render(ActivityDay, props);
  const today = within(await screen.findByRole('region', { name: 'Today' }));
  const next = within(screen.getByRole('region', { name: 'Up next' }));
  await fireEvent.click(await today.findByRole('button', { name: 'Reschedule' }));
  const date = screen.getByLabelText('Due Date') as HTMLInputElement;
  expect(date).toBe(document.activeElement);
  await fireEvent.input(date, { target: { value: '2027-02-05' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(update).toHaveBeenCalledWith(visit.id, { dueDate: new Date('2027-02-05T15:00:00').toISOString() });
  expect(date.value).toBe('2027-02-05');
  expect(today.getByText('Site visit')).toBeTruthy();

  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await next.findByText('Site visit')).toBeTruthy();
  expect(next.getByText('2 / 2')).toBeTruthy();
  expect(today.queryByText('Site visit')).toBeNull();
  expect(screen.queryByRole('form')).toBeNull();
});

it('cancels keyboard edits without writing and returns focus to the row', async () => {
  workspace([task('Arrange visit', '2027-01-31')]);
  const update = vi.spyOn(activityStore, 'updateActivity');
  render(ActivityDay, props);
  const button = await screen.findByRole('button', { name: 'Reschedule' });
  await fireEvent.click(button);
  const time = screen.getByLabelText('Due time');
  await fireEvent.input(time, { target: { value: '14:00' } });
  await fireEvent.keyDown(time, { key: 'Escape' });
  expect(screen.queryByRole('form')).toBeNull();
  expect(document.activeElement).toBe(button);
  expect(update).not.toHaveBeenCalled();
});

it('ignores a previous page response when another page has loaded', async () => {
  const records = workspace(Array.from({ length: 7 }, (_, index) => task('Later ' + index, '2027-02-20')));
  render(ActivityDay, props);
  const next = within(await screen.findByRole('region', { name: 'Up next' }));
  expect(await next.findByText('Later 0')).toBeTruthy();

  let respond!: (rows: Activity[]) => void;
  const oldPage = new Promise<Activity[]>((resolve) => { respond = resolve; });
  vi.mocked(getActivityDayRows).mockReturnValueOnce(oldPage);
  await fireEvent.click(next.getByRole('button', { name: 'Next' }));
  expect(getActivityDayRows).toHaveBeenLastCalledWith(['Later 3', 'Later 4', 'Later 5']);
  await fireEvent.click(next.getByRole('button', { name: 'Next' }));
  expect(await next.findByText('Later 6')).toBeTruthy();
  respond(['Later 3', 'Later 4', 'Later 5'].map((id) => records.get(id)!));
  await oldPage;
  expect(next.getByText('Later 6')).toBeTruthy();
  expect(next.getAllByRole('listitem')).toHaveLength(1);
});

it('keeps current relationship names when a previous page lookup finishes late', async () => {
  const rows = Array.from({ length: 4 }, (_, index) => task('Later ' + index, '2027-02-20'));
  rows[0].contactId = rows[3].contactId = 'c0';
  rows[3].dealId = 'missing-deal';
  workspace(rows);
  const contact = { id: 'c0', firstName: 'Current', lastName: 'Name', email: null };
  let respond!: (labels: ActivityRelationshipRecords) => void;
  const oldLabels = new Promise<ActivityRelationshipRecords>((resolve) => { respond = resolve; });
  vi.mocked(getActivityDayLabels).mockReturnValueOnce(oldLabels)
    .mockResolvedValueOnce({ ...emptyLabels, contacts: [contact] });
  render(ActivityDay, props);
  const next = within(await screen.findByRole('region', { name: 'Up next' }));
  await waitFor(() => expect(getActivityDayLabels).toHaveBeenCalledOnce());
  await fireEvent.click(next.getByRole('button', { name: 'Next' }));
  const currentLabel = { name: 'Open Contact Current Name' };
  expect(await next.findByRole('link', currentLabel)).toBeTruthy();
  expect(next.getByRole('link', { name: 'Open Deal missing-deal' })).toBeTruthy();

  await act(() => respond({ ...emptyLabels, contacts: [{ ...contact, firstName: 'Previous' }] }));
  expect(next.getByRole('link', currentLabel)).toBeTruthy();
});

it('keeps linked IDs and row controls when the relationship labels fail to load', async () => {
  const row = { ...task('Follow up', '2027-01-31'), contactId: 'legacy-contact' };
  workspace([row]);
  const toast = vi.spyOn(uiStore, 'toastError');
  vi.mocked(getActivityDayLabels).mockRejectedValueOnce(new Error('Labels unavailable'));
  render(ActivityDay, props);

  expect(await screen.findByRole('link', { name: 'Open Contact legacy-contact' })).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Mark Complete' }) as HTMLButtonElement).disabled).toBe(false);
  expect(toast).toHaveBeenCalledOnce();
});

it('offers a schedule refresh when rows disappear between the two native reads', async () => {
  const records = workspace([task('Still active', '2027-01-31'), task('Removed', '2027-01-31')]);
  vi.mocked(getActivityDayRows).mockImplementationOnce(async () => {
    records.delete('Removed');
    return [records.get('Still active')!];
  });
  render(ActivityDay, props);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  await fireEvent.click(retry);
  await waitFor(() => expect(listActivityDaySchedule).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('Still active')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(within(screen.getByRole('region', { name: 'Today' })).getByText('1')).toBeTruthy();
});

it('keeps a draft while refusing to show older details in a refreshed schedule', async () => {
  const original = task('Arrange visit', '2027-01-31');
  const records = workspace([original]);
  render(ActivityDay, props);
  const edit = await screen.findByRole('button', { name: 'Reschedule' });
  await fireEvent.click(edit);
  await fireEvent.input(screen.getByLabelText('Due Date'), { target: { value: '2027-02-05' } });

  const updated = { ...original, subject: 'Confirm visit', dueDate: '2027-02-02' };
  records.set(original.id, updated);
  vi.mocked(getActivityDayRows).mockRejectedValueOnce(new Error('Details unavailable'));
  activityStore.notifyActivitiesChanged();

  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.queryByText(original.subject)).toBeNull();
  expect(screen.getByTestId('activity-day').getAttribute('data-workspace-draft')).toBe('true');
  await fireEvent.click(retry);
  const next = within(screen.getByRole('region', { name: 'Up next' }));
  expect(await next.findByText(updated.subject)).toBeTruthy();
  expect((next.getByLabelText('Due Date') as HTMLInputElement).value).toBe('2027-02-05');
});

it('refreshes when a separate writer moves a selected row between the two reads', async () => {
  const original = task('Arrange visit', '2027-01-31');
  const records = workspace([original]);
  vi.mocked(getActivityDayRows).mockImplementationOnce(async () => {
    const updated = { ...original, status: 'completed' } as const;
    records.set(original.id, updated);
    return [updated];
  });
  render(ActivityDay, props);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.queryByText(original.subject)).toBeNull();
  await fireEvent.click(retry);
  const completed = within(screen.getByRole('region', { name: 'Recently completed' }));
  expect(await completed.findByText(original.subject)).toBeTruthy();
  expect(completed.getByRole('button', { name: 'Mark Incomplete' })).toBeTruthy();
});

it('drops the old Day snapshot and draft immediately after a workspace replacement', async () => {
  const original = task('Before restore', '2027-01-31');
  const restored = task('From backup', '2027-01-31');
  const records = workspace([original]);
  render(ActivityDay, props);
  expect(await screen.findByText(original.subject)).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Reschedule' }));
  expect(screen.getByRole('form')).toBeTruthy();

  let respond!: (rows: ActivityDayScheduleRow[]) => void;
  const restore = new Promise<ActivityDayScheduleRow[]>((resolve) => { respond = resolve; });
  vi.mocked(listActivityDaySchedule).mockReturnValueOnce(restore);
  records.clear();
  records.set(restored.id, restored);
  activityStore.resetAfterDataReplace();

  await waitFor(() => expect(screen.queryByText(original.subject)).toBeNull());
  expect(screen.queryByRole('form')).toBeNull();
  expect(screen.queryByTestId('activity-day')).toBeNull();
  respond([scheduleRow(restored)]);
  expect(await screen.findByText(restored.subject)).toBeTruthy();
  expect(screen.queryByRole('form')).toBeNull();
});

it('offers deletion for the specific Day row and refreshes the remaining rows', async () => {
  const records = workspace([task('First', '2027-01-31'), task('Second', '2027-01-31')]);
  const deleteOneActivity = vi.fn(async (activity: Activity) => {
    records.delete(activity.id);
    activityStore.notifyActivitiesChanged();
  });
  render(ActivityDay, { ...props, deleteOneActivity });
  const first = (await screen.findByText('First')).closest('li')!;
  const button = within(first).getByRole('button', { name: /Delete First/ });
  await fireEvent.click(button);
  expect(deleteOneActivity).toHaveBeenCalledOnce();
  expect(deleteOneActivity.mock.calls[0][0].id).toBe('First');
  await waitFor(() => expect(screen.queryByText('First')).toBeNull());
  expect(screen.getByText('Second')).toBeTruthy();
});
