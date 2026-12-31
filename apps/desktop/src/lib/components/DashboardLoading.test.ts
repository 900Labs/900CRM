// @vitest-environment jsdom

import { render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  createActivityMock,
  getDashboardStatsMock,
  listActivitiesMock,
  listContactsMock,
  listDealsMock,
  loadUpcomingMock,
  openModalMock,
} = vi.hoisted(() => ({
  createActivityMock: vi.fn(),
  getDashboardStatsMock: vi.fn(),
  listActivitiesMock: vi.fn(),
  listContactsMock: vi.fn(),
  listDealsMock: vi.fn(),
  loadUpcomingMock: vi.fn(),
  openModalMock: vi.fn(),
}));

vi.mock('$lib/i18n', () => ({
  t: (key: string) => key,
}));

vi.mock('$lib/api/dashboard', () => ({
  getDashboardStats: getDashboardStatsMock,
}));

vi.mock('$lib/api/activities', () => ({
  createActivity: createActivityMock,
  listAllActivities: listActivitiesMock,
}));

vi.mock('$lib/api/contacts', () => ({
  listAllContacts: listContactsMock,
  MAX_LIST_CONTACTS_PAGE_SIZE: 200,
}));

vi.mock('$lib/api/deals', () => ({
  listAllDeals: listDealsMock,
}));

vi.mock('$lib/stores/activities', () => ({
  activityStore: {
    isLoading: false,
    loadUpcoming: loadUpcomingMock,
    upcoming: [],
  },
}));

vi.mock('$lib/stores/ui', () => ({
  uiStore: {
    openModal: openModalMock,
  },
}));

vi.mock('$lib/stores/settings', () => ({
  settingsStore: {
    currency: 'USD',
    language: 'en',
  },
}));

import Dashboard from '../../routes/Dashboard.svelte';
import { localDayKey } from '$lib/utils/activityDue';

describe('Dashboard loading behavior', () => {
  beforeEach(() => {
    getDashboardStatsMock.mockReset();
    listActivitiesMock.mockReset();
    listActivitiesMock.mockResolvedValue([]);
    listContactsMock.mockReset();
    listContactsMock.mockResolvedValue([]);
    listDealsMock.mockReset();
    listDealsMock.mockResolvedValue([]);
    loadUpcomingMock.mockReset();
    openModalMock.mockReset();
  });

  afterEach(() => vi.useRealTimers());

  it('renders KPI stats even when upcoming activities are still pending', async () => {
    getDashboardStatsMock.mockResolvedValueOnce({
      activeDeals: 3,
      overdueActivities: 0,
      pipelineValue: 1200,
      pipelineValueByCurrency: [{ currency: 'USD', dealCount: 3, totalValue: 1200 }],
      totalContacts: 12,
      upcomingTasks: 4,
    });
    loadUpcomingMock.mockReturnValue(new Promise(() => {}));

    render(Dashboard);

    expect(await screen.findByText('12')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText('$1,200')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('dashboard.recentActivity')).toBeTruthy();
    expect(screen.getByText('dashboard.quickActions')).toBeTruthy();
  });

  it('shows an attention loading error when a later activity page cannot be loaded', async () => {
    getDashboardStatsMock.mockResolvedValueOnce({
      activeDeals: 1,
      overdueActivities: 0,
      pipelineValue: 20,
      pipelineValueByCurrency: [{ currency: 'USD', dealCount: 1, totalValue: 20 }],
      totalContacts: 4,
      upcomingTasks: 2,
    });
    listActivitiesMock.mockRejectedValueOnce(new Error('List returned overlapping pages'));
    loadUpcomingMock.mockResolvedValueOnce(undefined);

    render(Dashboard);

    expect(await screen.findByText('dashboard.attention.loadFailed')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('renders overdue and today attention without marking today as overdue', async () => {
    vi.setSystemTime(new Date(2026, 6, 8, 23, 45));
    getDashboardStatsMock.mockResolvedValueOnce({
      activeDeals: 1,
      overdueActivities: 0,
      pipelineValue: 900,
      pipelineValueByCurrency: [{ currency: 'USD', dealCount: 1, totalValue: 900 }],
      totalContacts: 4,
      upcomingTasks: 2,
    });
    loadUpcomingMock.mockResolvedValueOnce(undefined);
    listActivitiesMock.mockResolvedValueOnce([
      {
        id: 'overdue',
        type: 'task',
        subject: 'Past due follow-up',
        notes: null,
        dueDate: '2000-01-01',
        completedAt: null,
        status: 'pending',
        contactId: null,
        contactName: null,
        dealId: null,
        dealName: null,
        createdAt: '2000-01-01T00:00:00Z',
        updatedAt: '2000-01-01T00:00:00Z',
      },
      {
        id: 'today',
        type: 'call',
        subject: 'Today follow-up',
        notes: null,
        dueDate: localDayKey(new Date()),
        completedAt: null,
        status: 'pending',
        contactId: null,
        contactName: null,
        dealId: null,
        dealName: null,
        createdAt: '2000-01-01T00:00:00Z',
        updatedAt: '2000-01-01T00:00:00Z',
      },
    ]);

    render(Dashboard);

    expect(await screen.findByText('dashboard.attention.title')).toBeTruthy();
    expect(await screen.findByText('Past due follow-up')).toBeTruthy();
    expect(await screen.findByText('Today follow-up')).toBeTruthy();
    expect(screen.getByText('dashboard.attention.overdue')).toBeTruthy();
    expect(screen.getByText('dashboard.attention.today')).toBeTruthy();
  });

  it('points an empty workspace at import and backup', async () => {
    getDashboardStatsMock.mockResolvedValueOnce({
      activeDeals: 0,
      overdueActivities: 0,
      pipelineValue: 0,
      pipelineValueByCurrency: [],
      totalContacts: 0,
      upcomingTasks: 0,
    });
    loadUpcomingMock.mockResolvedValueOnce(undefined);

    render(Dashboard);

    expect(await screen.findByTestId('first-run-data')).toBeTruthy();
    expect(screen.getByText('dashboard.firstRun.dataTitle')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'dashboard.firstRun.importAction' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'dashboard.firstRun.backupAction' })).toBeTruthy();
  });
});
