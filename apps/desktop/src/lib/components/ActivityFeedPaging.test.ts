// @vitest-environment jsdom

import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { expect, it } from 'vitest';
import type { Activity } from '$lib/api/activities';
import { setLocale } from '$lib/i18n';
import ActivityFeed from './ActivityFeed.svelte';

function activity(id: string, subject: string, overrides: Partial<Activity> = {}): Activity {
  return {
    id,
    type: 'call',
    subject,
    notes: null,
    dueDate: null,
    completedAt: null,
    status: 'pending',
    contactId: null,
    contactName: null,
    dealId: null,
    dealName: null,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

it('lets the reader reach the final activity and resets the page for a different record', async () => {
  const activities = Array.from({ length: 11 }, (_, index) =>
    activity(`activity-${index}`, `Follow-up ${index + 1}`)
  );
  const { rerender } = render(ActivityFeed, { activities, pageable: true, paginationKey: 'first' });
  expect(screen.queryByText('Follow-up 11')).toBeNull();
  await fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  expect(screen.getByText('Follow-up 11')).toBeTruthy();
  expect(screen.queryByText('Follow-up 1')).toBeNull();
  await rerender({ paginationKey: 'second' });
  expect(screen.getByText('Follow-up 1')).toBeTruthy();
});

it('reveals a saved log when its page arrives and then lets the reader page normally', async () => {
  const activities = Array.from({ length: 10 }, (_, index) =>
    activity(`activity-${index}`, `Follow-up ${index + 1}`)
  );
  const loggedVisit = activity('visit', 'Log visit', { type: 'visit', status: 'completed' });
  const { rerender } = render(ActivityFeed, { activities, pageable: true });

  await rerender({ revealActivityId: loggedVisit.id, loading: true });
  await rerender({ activities: [...activities, loggedVisit], loading: false });
  expect(screen.getByText('Log visit')).toBeTruthy();
  expect(screen.getByText('2 / 2')).toBeTruthy();

  await fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
  await rerender({ activities: [...activities, loggedVisit, activity('other', 'Another follow-up')] });
  expect(screen.getByText('1 / 2')).toBeTruthy();
  expect(screen.getByText('Follow-up 1')).toBeTruthy();
  expect(screen.queryByText('Log visit')).toBeNull();
});

it('shows log types and statuses with their local date and optional time', async () => {
  const afternoon = new Date('2026-07-08T15:00:00').toISOString();
  const midnight = new Date('2026-07-08T00:00:00').toISOString();
  render(ActivityFeed, { activities: [
    activity('visit', 'Visit with Noor', { type: 'visit', dueDate: afternoon, status: 'completed' }),
    activity('whatsapp', 'Pinged Noor', { type: 'whatsapp', dueDate: '2026-07-08', status: 'completed' }),
    activity('sms', 'Midnight message', { type: 'sms', dueDate: midnight, status: 'completed' }),
    activity('task', 'Open task', { type: 'task' }),
    activity('call', 'Call Noor', { type: 'call', status: 'overdue' }),
    activity('meeting', 'Review next steps', { type: 'meeting' }),
    activity('email', 'Email summary', { type: 'email' }),
  ] });

  const rows = screen.getAllByRole('listitem').map((row) => within(row));
  const [visit, whatsapp, sms, task, call, meeting, email] = rows;
  expect(await visit.findByText('Visit')).toBeTruthy();
  expect(visit.getByText('Completed')).toBeTruthy();
  expect(visit.getByText(/Jul 8, 2026.*3:00\s*PM/).getAttribute('datetime')).toBe(afternoon);
  expect(whatsapp.getByText('WhatsApp')).toBeTruthy();
  expect(whatsapp.getByText('Jul 8, 2026', { exact: true }).getAttribute('datetime')).toBe('2026-07-08');
  expect(sms.getByText('SMS')).toBeTruthy();
  expect(sms.getByText(/Jul 8, 2026.*12:00\s*AM/).getAttribute('datetime')).toBe(midnight);
  expect(task.getByText('Task')).toBeTruthy();
  expect(task.getByText('Pending')).toBeTruthy();
  expect(call.getByText('Call')).toBeTruthy();
  expect(call.getByText('Overdue')).toBeTruthy();
  expect(meeting.getByText('Meeting')).toBeTruthy();
  expect(email.getByText('Email')).toBeTruthy();

  setLocale('fr');
  try {
    expect(await visit.findByText(/8 juil\. 2026.*15:00/)).toBeTruthy();
    expect(await sms.findByText(/8 juil\. 2026.*\b0?0:00/)).toBeTruthy();
  } finally {
    setLocale('en');
    await visit.findByText(/Jul 8, 2026.*3:00\s*PM/);
  }
});
