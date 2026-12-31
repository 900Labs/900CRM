// @vitest-environment jsdom

import { invoke } from '@tauri-apps/api/core';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { settingsStore } from '$lib/stores/settings';
import { resetActivityReminderHistory, startActivityReminderService } from './activityReminders';

vi.mock('$lib/i18n', () => ({ t: (key: string) => key }));
vi.mock('$lib/stores/settings', () => ({
  settingsStore: { notificationsEnabled: true, reminderLeadMinutes: 5 },
}));

const minute = 60_000;
const midnight = new Date(2026, 6, 14);
const midnightIso = midnight.toISOString();
const beforeMidnight = new Date(midnight.getTime() - 5 * minute);

function reminderRow(id: string, dueDate: string | null, completed = false) {
  return {
    id,
    activity_type: 'visit',
    title: id,
    description: '',
    due_date: dueDate,
    completed,
    contact_id: null,
    deal_id: null,
    created_at: beforeMidnight.toISOString(),
    updated_at: beforeMidnight.toISOString(),
  };
}

describe('desktop activity reminders', () => {
  const loadReminders = vi.fn();
  const notify = vi.fn();
  const checkPermission = vi.fn();
  let stop: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(beforeMidnight);
    loadReminders.mockReset();
    loadReminders.mockResolvedValue([]);
    notify.mockReset();
    checkPermission.mockClear();
    settingsStore.notificationsEnabled = true;
    settingsStore.reminderLeadMinutes = 5;

    // The Rust notification plugin installs this constructor in the webview.
    vi.stubGlobal('Notification', class {
      static permission: NotificationPermission = 'default';
      static requestPermission = vi.fn().mockResolvedValue('denied');

      constructor(title: string, options: NotificationOptions) {
        void invoke('plugin:notification|notify', { options: { ...options, title } });
      }
    });
    mockIPC((command, args) => {
      switch (command) {
        case 'plugin:notification|is_permission_granted':
          checkPermission();
          return true;
        case 'list_reminder_activities':
          return loadReminders(args);
        case 'plugin:notification|notify':
          return notify(args);
        default:
          throw new Error(`Unexpected Tauri command: ${command}`);
      }
    });
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    clearMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('sends an explicit local midnight reminder once and recognizes an actual reschedule', async () => {
    loadReminders.mockResolvedValueOnce([
      reminderRow('Midnight visit', midnightIso),
      reminderRow('All-day activity', '2026-07-14'),
      reminderRow('Completed activity', midnightIso, true),
      reminderRow('Already due', beforeMidnight.toISOString()),
      reminderRow('Beyond the lead time', new Date(midnight.getTime() + 1).toISOString()),
      reminderRow('No due date', null),
    ]);
    stop = startActivityReminderService();
    await vi.advanceTimersByTimeAsync(0);

    expect(loadReminders).toHaveBeenLastCalledWith({
      after: beforeMidnight.toISOString(), before: midnightIso, limit: 200, offset: 0,
    });
    expect(notify.mock.calls).toEqual([[{
      options: { title: 'activities.upcoming', body: 'Midnight visit • activities.dueDate: 5m' },
    }]]);

    loadReminders.mockResolvedValueOnce([reminderRow('Midnight visit', midnightIso.replace('Z', '+00:00'))]);
    await vi.advanceTimersByTimeAsync(minute);
    expect(notify).toHaveBeenCalledTimes(1);

    const rescheduled = new Date(midnight.getTime() + 2 * minute);
    loadReminders.mockResolvedValue([reminderRow('Midnight visit', rescheduled.toISOString())]);
    await vi.advanceTimersByTimeAsync(minute);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenLastCalledWith({
      options: { title: 'activities.upcoming', body: 'Midnight visit • activities.dueDate: 5m' },
    });

    await vi.advanceTimersByTimeAsync(4 * minute);
    expect(Date.now()).toBe(midnight.getTime() + minute);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('counts down at send time and skips activities that expire during the request', async () => {
    vi.setSystemTime(new Date(midnight.getTime() - 90_000));
    const expiresDuringRequest = new Date(midnight.getTime() - minute);
    loadReminders.mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => resolve([
        reminderRow('Expired activity', expiresDuringRequest.toISOString()),
        reminderRow('Midnight meeting', midnightIso),
      ]), 31_000);
    }));
    stop = startActivityReminderService();
    await vi.advanceTimersByTimeAsync(31_000);

    expect(notify.mock.calls).toEqual([[{
      options: { title: 'activities.upcoming', body: 'Midnight meeting • activities.dueDate: 1m' },
    }]]);
  });

  it('honors disabling reminders while a request is in flight', async () => {
    loadReminders.mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => resolve([reminderRow('Midnight follow-up', midnightIso)]), 1_000);
    }));
    stop = startActivityReminderService();
    await vi.advanceTimersByTimeAsync(0);
    expect(loadReminders).toHaveBeenCalledOnce();

    settingsStore.notificationsEnabled = false;
    await vi.advanceTimersByTimeAsync(minute);

    expect(notify).not.toHaveBeenCalled();
    expect(checkPermission).toHaveBeenCalledOnce();
    expect(loadReminders).toHaveBeenCalledOnce();
  });

  it('uses the shorter lead time when the request returns', async () => {
    const candidate = reminderRow('Midnight callback', midnightIso);
    loadReminders.mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => resolve([candidate]), 1_000);
    }));
    stop = startActivityReminderService();
    await vi.advanceTimersByTimeAsync(0);
    expect(loadReminders).toHaveBeenCalledOnce();

    settingsStore.reminderLeadMinutes = 2;
    await vi.advanceTimersByTimeAsync(2 * minute);
    expect(notify).not.toHaveBeenCalled();

    loadReminders.mockResolvedValueOnce([candidate]);
    await vi.advanceTimersByTimeAsync(minute);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith({
      options: { title: 'activities.upcoming', body: 'Midnight callback • activities.dueDate: 2m' },
    });
  });

  it('recognizes permission granted in OS settings after an earlier denial', async () => {
    Object.defineProperty(Notification, 'permission', { value: 'denied', configurable: true });
    loadReminders.mockResolvedValue([reminderRow('Permission restored', midnightIso)]);
    stop = startActivityReminderService();
    await vi.advanceTimersByTimeAsync(0);
    expect(notify).not.toHaveBeenCalled();
    expect(Notification.requestPermission).toHaveBeenCalledOnce();
    Object.defineProperty(Notification, 'permission', { value: 'granted', configurable: true });
    await vi.advanceTimersByTimeAsync(minute);
    expect(notify).toHaveBeenCalledOnce();
  });

  it('invalidates an in-flight read when workspace data is replaced', async () => {
    loadReminders.mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => resolve([reminderRow('Old workspace', midnightIso)]), 1_000);
    }));
    stop = startActivityReminderService();
    await vi.advanceTimersByTimeAsync(0);
    resetActivityReminderHistory();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(notify).not.toHaveBeenCalled();
    loadReminders.mockResolvedValue([reminderRow('Old workspace', midnightIso)]);
    await vi.advanceTimersByTimeAsync(minute);
    expect(notify).toHaveBeenCalledOnce();
    resetActivityReminderHistory();
    await vi.advanceTimersByTimeAsync(minute);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('keeps polling for remaining owners and clears history after the last owner leaves', async () => {
    loadReminders.mockResolvedValue([reminderRow('Shared', midnightIso)]);
    const first = startActivityReminderService();
    const second = startActivityReminderService();
    await vi.advanceTimersByTimeAsync(0);
    expect(notify).toHaveBeenCalledTimes(1);
    first();
    first();
    await vi.advanceTimersByTimeAsync(minute);
    expect(loadReminders).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledTimes(1);
    second();
    stop = startActivityReminderService();
    await vi.advanceTimersByTimeAsync(0);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('discards the old response and keeps the restarted poll in flight', async () => {
    loadReminders
      .mockImplementationOnce(() => new Promise((resolve) => {
        setTimeout(() => resolve([reminderRow('Disposed activity', midnightIso)]), 20_000);
      }))
      .mockImplementationOnce(() => new Promise((resolve) => {
        setTimeout(() => resolve([reminderRow('Active activity', midnightIso)]), 70_000);
      }));
    const stopOldService = startActivityReminderService();
    await vi.advanceTimersByTimeAsync(0);
    expect(loadReminders).toHaveBeenCalledOnce();

    stopOldService();
    stop = startActivityReminderService();
    stopOldService();
    await vi.advanceTimersByTimeAsync(minute);
    expect(loadReminders).toHaveBeenCalledTimes(2);
    expect(notify).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith({
      options: { title: 'activities.upcoming', body: 'Active activity • activities.dueDate: 4m' },
    });

    await vi.advanceTimersByTimeAsync(50_000);
    expect(loadReminders).toHaveBeenCalledTimes(3);
  });
});
