// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  listCaldavPublishCandidates, publishActivityToCaldav, type CaldavPublishResult,
} from '$lib/api/caldav';
import CaldavPublish from './CaldavPublish.svelte';

vi.mock('$lib/api/caldav', () => ({
  listCaldavPublishCandidates: vi.fn(),
  publishActivityToCaldav: vi.fn(),
}));

const activity = { id: 'a1', title: 'Follow up', due_date: '2027-01-31' };
const calendarUrl = 'https://calendar.example.test/followups/';
const appPassword = 'synthetic-app-secret';

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listCaldavPublishCandidates).mockResolvedValue([activity]);
});

function button(name: string) {
  return screen.getByRole('button', { name }) as HTMLButtonElement;
}

async function enterDraft(url = calendarUrl) {
  await fireEvent.click(button('Choose an activity'));
  const picker = await screen.findByRole('combobox', { name: 'Pending activity' });
  await fireEvent.change(picker, { target: { value: activity.id } });
  await fireEvent.input(screen.getByLabelText('Calendar collection URL'), { target: { value: url } });
  await fireEvent.input(screen.getByLabelText('Calendar username'), { target: { value: 'owner' } });
}

it('reads local options on demand and publishes once only after the user reviews and confirms', async () => {
  render(CaldavPublish);
  expect(listCaldavPublishCandidates).not.toHaveBeenCalled();
  await enterDraft();
  await fireEvent.click(button('Review publication'));
  const heading = screen.getByRole('heading', { name: 'Review publication' });
  expect(document.activeElement).toBe(heading);
  expect(screen.getByText('Follow up')).toBeTruthy();
  expect(screen.getByText(/all day/)).toBeTruthy();
  expect(screen.getByText(calendarUrl)).toBeTruthy();
  expect(publishActivityToCaldav).not.toHaveBeenCalled();

  let respond!: (result: CaldavPublishResult) => void;
  vi.mocked(publishActivityToCaldav).mockReturnValueOnce(new Promise((resolve) => { respond = resolve; }));
  const password = screen.getByLabelText('App password') as HTMLInputElement;
  expect(button('Publish activity').disabled).toBe(true);
  await fireEvent.input(password, { target: { value: appPassword } });
  await fireEvent.click(button('Publish activity'));
  expect(password.value).toBe('');
  expect(button('Publishing activity…').disabled).toBe(true);
  await fireEvent.click(button('Publishing activity…'));
  expect(publishActivityToCaldav).toHaveBeenCalledOnce();
  expect(publishActivityToCaldav).toHaveBeenCalledWith({ activity, collectionUrl: calendarUrl, username: 'owner', password: appPassword });
  await act(() => respond({ status: 'published' }));
  expect(screen.getByRole('status').textContent).toBe('Activity published to the calendar.');
  expect(screen.queryByLabelText('App password')).toBeNull();
});

it.each([
  'http://calendar.example.test/followups/',
  'https://calendar.example.test:8443/followups/',
  'https://owner:secret@calendar.example.test/followups/',
  'https://calendar.example.test/followups/?token=secret',
])('rejects a collection URL outside the publication form’s accepted shape', async (url) => {
  render(CaldavPublish);
  await enterDraft(url);
  await fireEvent.click(button('Review publication'));
  expect(screen.getByRole('alert').textContent).toContain('HTTPS collection URL on port 443');
  expect(screen.queryByLabelText('App password')).toBeNull();
  expect(publishActivityToCaldav).not.toHaveBeenCalled();
});

it('clears the app password on a failure, never displays the raw error and distinguishes an existing entry', async () => {
  render(CaldavPublish);
  await enterDraft();
  await fireEvent.click(button('Review publication'));
  const password = screen.getByLabelText('App password') as HTMLInputElement;
  vi.mocked(publishActivityToCaldav).mockRejectedValueOnce(new Error(appPassword));
  await fireEvent.input(password, { target: { value: appPassword } });
  await fireEvent.click(button('Publish activity'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Could not confirm publication'));
  expect(document.body.textContent).not.toContain(appPassword);
  expect(password.value).toBe('');
  expect(button('Publish activity').disabled).toBe(true);

  vi.mocked(publishActivityToCaldav).mockResolvedValueOnce({ status: 'already_exists' });
  await fireEvent.input(password, { target: { value: appPassword } });
  await fireEvent.click(button('Publish activity'));
  expect((await screen.findByRole('status')).textContent).toBe('The target calendar entry already exists.');
});

it('clears entered credentials when leaving review or closing the panel without publishing', async () => {
  render(CaldavPublish);
  await enterDraft();
  await fireEvent.click(button('Review publication'));
  await fireEvent.input(screen.getByLabelText('App password'), { target: { value: appPassword } });
  await fireEvent.click(button('Back'));
  expect(document.activeElement).toBe(button('Review publication'));
  await fireEvent.click(button('Review publication'));
  expect((screen.getByLabelText('App password') as HTMLInputElement).value).toBe('');
  await fireEvent.input(screen.getByLabelText('App password'), { target: { value: appPassword } });
  await fireEvent.click(button('Close calendar publication'));
  await fireEvent.click(button('Choose an activity'));
  expect((await screen.findByLabelText('Calendar username') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('Calendar collection URL') as HTMLInputElement).value).toBe('');
  expect(screen.queryByLabelText('App password')).toBeNull();
  expect(publishActivityToCaldav).not.toHaveBeenCalled();
});
