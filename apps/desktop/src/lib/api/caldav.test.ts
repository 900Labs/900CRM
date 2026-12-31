import { expect, it, vi } from 'vitest';
import { listCaldavPublishCandidates, publishActivityToCaldav } from './caldav';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

it('reads pending calendar choices through a local bounded command', async () => {
  invoke.mockClear();
  await listCaldavPublishCandidates('   ');
  await listCaldavPublishCandidates('  follow up  ');
  expect(invoke.mock.calls).toEqual([
    ['list_caldav_publish_candidates', { query: null }],
    ['list_caldav_publish_candidates', { query: 'follow up' }],
  ]);
});

it('publishes the reviewed snapshot through one command', async () => {
  invoke.mockClear();
  invoke.mockResolvedValueOnce({ status: 'published' });
  const activity = { id: 'a1', title: 'Follow up', due_date: '2027-01-31' };
  await expect(publishActivityToCaldav({
    activity, collectionUrl: 'https://calendar.example.test/team/', username: 'owner', password: 'test-synthetic-app-secret',
  })).resolves.toEqual({ status: 'published' });
  expect(invoke.mock.calls).toEqual([['publish_activity_to_caldav', {
    activity_id: activity.id,
    collection_url: 'https://calendar.example.test/team/',
    username: 'owner',
    password: 'test-synthetic-app-secret',
    expected_title: activity.title,
    expected_due_date: activity.due_date,
    confirmed: true,
  }]]);
});
