import { beforeEach, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

import { contactStore } from './contacts';
import { uiStore } from './ui';

beforeEach(() => {
  contactStore.beginList();
  invokeMock.mockReset();
});

it('shares a pending filter read and rereads the same filters on explicit refresh', async () => {
  const response = { contacts: [], total: 0, page: 1, per_page: 50 };
  let finish!: (result: typeof response) => void;
  invokeMock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));

  const first = contactStore.setFilters({ search: 'Ada', sortBy: 'name', sortDir: 'asc' });
  const repeated = contactStore.setFilters({ search: 'Ada' });
  expect(repeated).toBe(first);
  expect(invokeMock).toHaveBeenCalledOnce();

  finish(response);
  await repeated;
  invokeMock.mockResolvedValueOnce(response);
  await contactStore.loadContacts();
  expect(invokeMock).toHaveBeenCalledTimes(2);
});

it.each(['sort', 'refresh'])('ignores a late response after a newer %s', async (action) => {
  let finishFirst!: (result: unknown) => void;
  invokeMock.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }));
  invokeMock.mockResolvedValueOnce({ contacts: [], total: 0, page: 1, per_page: 50 });

  const previous = contactStore.setFilters({ sortBy: 'name', sortDir: 'asc' });
  if (action === 'sort') {
    await contactStore.setFilters({ sortBy: 'organization', sortDir: 'asc' });
  } else {
    await contactStore.loadContacts();
  }
  finishFirst({ contacts: [], total: 51, page: 2, per_page: 50 });
  await previous;

  expect(contactStore.filters.sortBy).toBe(action === 'sort' ? 'organization' : 'name');
  expect(contactStore.page).toBe(1);
  expect(contactStore.total).toBe(0);
  expect(contactStore.isLoading).toBe(false);
});

it('keeps the previous page and sort when a replacement request fails', async () => {
  const toast = vi.spyOn(uiStore, 'toastError').mockImplementation(() => '');
  try {
    invokeMock.mockResolvedValueOnce({ contacts: [], total: 51, page: 1, per_page: 50 });
    await contactStore.setFilters({ sortBy: 'name', sortDir: 'asc', lifecycle: 'lead', owner: 'Jo' });
    invokeMock.mockResolvedValueOnce({ contacts: [], total: 51, page: 2, per_page: 50 });
    await contactStore.nextPage();

    invokeMock.mockRejectedValueOnce(new Error('list unavailable'));
    const failed = contactStore.setFilters({
      sortBy: 'organization', sortDir: 'desc', lifecycle: 'customer', owner: 'Lee',
      customFieldDefId: 'type', customFieldQuery: 'trial',
    });
    const pageChange = contactStore.prevPage();
    await expect(failed).rejects.toThrow('list unavailable');
    await pageChange;

    expect(toast).toHaveBeenCalledOnce();
    expect(contactStore.filters).toMatchObject({
      page: 2, sortBy: 'name', sortDir: 'asc', lifecycle: 'lead', owner: 'Jo',
    });
    expect(contactStore.filters.customFieldQuery).toBeUndefined();
    expect(contactStore.filters.customFieldDefId).toBeUndefined();
    expect(contactStore.page).toBe(2);
    expect(contactStore.isLoading).toBe(false);
  } finally {
    toast.mockRestore();
  }
});
