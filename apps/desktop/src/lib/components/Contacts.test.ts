// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(),
  invoke: invokeMock,
}));
vi.mock('$lib/i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('$lib/i18n')>(),
  t: (key: string) => key,
}));

import Contacts from '../../routes/Contacts.svelte';
import { contactStore } from '$lib/stores/contacts';

function page(...names: string[]) {
  return {
    contacts: names.map((name) => ({
      id: name, contact_type: 'person', first_name: name, last_name: '',
      lifecycle: 'lead', created_at: '2025-01-01', updated_at: '2025-01-01', deleted_at: null,
    })),
    total: names.length, page: 1, per_page: 50,
  };
}

function insight(contact: string, title: string, cursor: string | null = null) {
  return {
    open_deal_contact_ids: [],
    pending: [{ contact_id: contact, activity_id: 'a', title, due_date: null, created_at: '2025-01-01' }],
    next_cursor: cursor,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => { resolve = finish; });
  return { promise, resolve };
}

function commands() {
  return invokeMock.mock.calls.map(([command]) => command);
}

beforeEach(() => {
  invokeMock.mockReset();
});

it('prioritizes the filtered page and cancels the previous insight cursor while the list is pending', async () => {
  const originalInsights = deferred<ReturnType<typeof insight>>();
  const filteredList = deferred<ReturnType<typeof page>>();
  invokeMock.mockImplementation(async (command, args) => {
    switch (command) {
      case 'list_contacts': return args.params.search_query ? filteredList.promise : page('Ada', 'Ben');
      case 'list_contact_insights':
        return args.contact_ids.length === 2 ? originalInsights.promise : insight('Ada', 'Current follow-up');
      case 'list_contact_duplicate_page': return { candidates: [], total: 0 };
      case 'list_saved_views':
      case 'list_custom_field_defs': return [];
      default: throw new Error(`Unexpected command ${command}`);
    }
  });

  render(Contacts);
  const table = within(screen.getByRole('table', { name: 'contacts.title' }));
  await table.findByText('Ada');
  expect(table.getByText('Ben')).toBeTruthy();
  expect(commands().slice(0, 2)).toEqual(['list_contacts', 'list_contact_insights']);
  expect(commands()).toContain('list_custom_field_defs');
  expect(commands()).toContain('list_saved_views');
  expect(commands()).not.toContain('list_contact_duplicate_page');

  const search = screen.getByRole('searchbox', { name: 'contacts.search' });
  const nameButton = table.getByRole<HTMLButtonElement>('button', { name: 'Ada' });
  const currentRow = nameButton.closest('tr');
  expect(nameButton.disabled).toBe(false);
  await fireEvent.input(search, { target: { value: 'Ada' } });
  expect(currentRow?.closest('tbody')?.inert).toBe(true);
  expect(nameButton.disabled).toBe(true);
  expect(currentRow?.closest('table')?.getAttribute('aria-busy')).toBe('true');
  await act(() => originalInsights.resolve(insight('Ada', 'Obsolete follow-up', 'discarded-cursor')));
  expect(commands().slice(4)).toEqual(['list_contacts']);

  await act(() => filteredList.resolve(page('Ada')));
  expect(await table.findByText('contacts.workspace.healthOnTrack')).toBeTruthy();
  expect(table.getByText('Ada').closest('tr')).toBe(currentRow);
  expect(currentRow?.closest('tbody')?.inert).toBe(false);
  expect(nameButton.disabled).toBe(false);
  expect(currentRow?.closest('table')?.getAttribute('aria-busy')).toBe('false');
  expect(table.getByText('Current follow-up')).toBeTruthy();
  expect(table.queryByText('Ben')).toBeNull();
  expect(table.queryByText('Obsolete follow-up')).toBeNull();
  await waitFor(() => expect(commands()).toContain('list_contact_duplicate_page'));
  expect(commands().filter((command) => command === 'list_contacts' || command === 'list_contact_insights')).toEqual([
    'list_contacts', 'list_contact_insights', 'list_contacts', 'list_contact_insights',
  ]);
});

it('coalesces a rapid Leads query and refreshes the same IDs with fresh insights', async () => {
  let title = 'First follow-up';
  invokeMock.mockImplementation(async (command) => {
    switch (command) {
      case 'list_contacts': return page('Ada');
      case 'list_contact_insights': return insight('Ada', title);
      case 'list_saved_views':
      case 'list_custom_field_defs': return [];
      default: throw new Error(`Unexpected command ${command}`);
    }
  });

  render(Contacts, { mode: 'leads' });
  const table = within(await screen.findByRole('table', { name: 'leads.title' }));
  expect(await table.findByText(title)).toBeTruthy();

  const search = screen.getByRole('searchbox', { name: 'leads.search' });
  const listRequests = () => invokeMock.mock.calls.filter(([command]) => command === 'list_contacts');
  await act(() => {
    for (const value of ['A', 'Ad', 'Ada', 'Ada ']) {
      (search as HTMLInputElement).value = value;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  expect(listRequests()).toHaveLength(1);
  await waitFor(() => expect(listRequests()).toHaveLength(2));
  expect(listRequests()[1][1].params).toMatchObject({ search_query: 'Ada', filter_lifecycle: 'lead', page: 1 });
  await waitFor(() => expect(commands().filter((command) => command === 'list_contact_insights')).toHaveLength(2));

  title = 'Refreshed follow-up';
  await act(() => contactStore.loadContacts());
  expect(await table.findByText(title)).toBeTruthy();
  expect(table.queryByText('First follow-up')).toBeNull();
  expect(listRequests()).toHaveLength(3);
  expect(commands().filter((command) => command === 'list_contact_insights')).toHaveLength(3);
  expect(commands()).not.toContain('list_contact_duplicate_page');
});
