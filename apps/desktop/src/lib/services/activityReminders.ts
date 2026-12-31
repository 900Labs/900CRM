/**
 * src/lib/services/activityReminders.ts — Lightweight desktop reminders for upcoming activities.
 *
 * Polls upcoming activities on a fixed interval and sends at-most-once reminders
 * per activity due timestamp while the app is running.
 */

import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';

import { listReminderActivities, type Activity } from '$lib/api/activities';
import { t } from '$lib/i18n';
import { settingsStore } from '$lib/stores/settings';
import { parseActivityDue } from '$lib/utils/activityDue';

const POLL_INTERVAL_MS = 60_000;
const REMINDER_MIN_MINUTES = 1;
const REMINDER_MAX_MINUTES = 1_440;
const NOTIFICATION_TTL_MS = 2 * 60 * 60 * 1000;

interface ReminderService {
  timer: ReturnType<typeof setInterval>;
  pollingInFlight: boolean;
  owners: number;
  generation: number;
  notifiedReminderKeys: Map<string, number>;
}

let activeService: ReminderService | null = null;
let permissionPermanentlyDenied = false;


function reminderWindowMs(): number {
  const minutes = settingsStore.reminderLeadMinutes;
  if (!Number.isFinite(minutes)) return 30 * 60_000;
  return Math.min(REMINDER_MAX_MINUTES, Math.max(REMINDER_MIN_MINUTES, Math.trunc(minutes))) * 60_000;
}

function canPoll(service: ReminderService): boolean {
  return activeService === service && settingsStore.notificationsEnabled;
}

function pruneExpiredNotifications(service: ReminderService, now: number): void {
  const { notifiedReminderKeys } = service;
  for (const [key, dueTs] of notifiedReminderKeys) {
    if (dueTs + NOTIFICATION_TTL_MS < now) {
      notifiedReminderKeys.delete(key);
    }
  }
}

async function ensureNotificationPermission(service: ReminderService): Promise<boolean> {
  try {
    const granted = await isPermissionGranted();
    if (granted) {
      permissionPermanentlyDenied = false;
      return true;
    }
    if (!canPoll(service) || permissionPermanentlyDenied) {
      return false;
    }

    const permission = await requestPermission();
    if (activeService !== service) {
      return false;
    }
    const allowed = permission === 'granted';
    permissionPermanentlyDenied = !allowed;
    return allowed;
  } catch (err) {
    console.error('[activityReminders] Notification permission check failed:', err);
    return false;
  }
}

function buildNotificationBody(activity: Activity, minutesUntilDue: number): string {
  return `${activity.subject} • ${t('activities.dueDate')}: ${minutesUntilDue}m`;
}

async function pollAndNotify(service: ReminderService): Promise<void> {
  if (service.pollingInFlight || !canPoll(service)) {
    return;
  }

  service.pollingInFlight = true;
  const generation = service.generation;

  try {
    const permissionGranted = await ensureNotificationPermission(service);
    if (!permissionGranted || !canPoll(service) || service.generation !== generation) {
      return;
    }

    const now = Date.now();
    const candidates = await listReminderActivities(new Date(now), new Date(now + reminderWindowMs()));
    if (!canPoll(service) || service.generation !== generation) {
      return;
    }

    const dispatchWindowMs = reminderWindowMs();
    for (const activity of candidates) {
      const due = parseActivityDue(activity.dueDate);
      if (activity.status !== 'pending' || due?.kind !== 'datetime') {
        continue;
      }

      // The database call can outlast the time left on a candidate reminder.
      const deltaMs = due.at - Date.now();
      if (deltaMs <= 0 || deltaMs > dispatchWindowMs) {
        continue;
      }

      const key = `${activity.id}:${due.at}`;
      if (service.notifiedReminderKeys.has(key)) {
        continue;
      }

      const minutesUntilDue = Math.ceil(deltaMs / 60_000);

      sendNotification({
        title: t('activities.upcoming'),
        body: buildNotificationBody(activity, minutesUntilDue),
      });

      service.notifiedReminderKeys.set(key, due.at);
    }

    pruneExpiredNotifications(service, Date.now());
  } catch (err) {
    console.error('[activityReminders] Polling failed:', err);
  } finally {
    service.pollingInFlight = false;
  }
}

/**
 * Starts the reminder polling loop.
 * Returns a disposer that stops polling.
 */
export function startActivityReminderService(): () => void {
  if (!activeService) {
    const service: ReminderService = {
      timer: setInterval(() => {
        void pollAndNotify(service);
      }, POLL_INTERVAL_MS),
      pollingInFlight: false,
      owners: 0,
      generation: 0,
      notifiedReminderKeys: new Map(),
    };
    activeService = service;
    void pollAndNotify(service);
  }
  const service = activeService;
  service.owners++;
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    service.owners--;
    if (activeService === service && service.owners === 0) {
      clearInterval(service.timer);
      activeService = null;
    }
  };
}

/** Invalidate reminder history and pending reads after replacing workspace data. */
export function resetActivityReminderHistory(): void {
  if (!activeService) return;
  activeService.generation++;
  activeService.notifiedReminderKeys.clear();
}
