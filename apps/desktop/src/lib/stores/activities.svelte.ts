/**
 * src/lib/stores/activities.svelte.ts — Activity state management for 900CRM.
 *
 * @module stores/activities
 */

import {
  listAllActivities,
  listUpcoming,
  createActivity,
  createActivitySeries,
  updateActivity,
  markComplete,
  markIncomplete,
  deleteActivity,
  logJustHappened,
} from '$lib/api/activities';
import { t } from '$lib/i18n';
import type {
  Activity,
  ActivityType,
  CreateActivityPayload,
  CreateActivitySeriesPayload,
  UpdateActivityPayload,
  ListActivitiesParams,
  QuickLogActivityInput,
} from '$lib/api/activities';
import { uiStore } from './ui';

// ─────────────────────────────────────────────────────────────────────────────
// ActivityStore
// ─────────────────────────────────────────────────────────────────────────────

class ActivityStore {
  // ── State ───────────────────────────────────────────────────────────────────

  /** All loaded activities. Replace on write to avoid a proxy for every historical row. */
  activities = $state.raw<Activity[]>([]);

  /** Upcoming (pending, not overdue) activities. */
  upcoming = $state.raw<Activity[]>([]);

  /** Overdue activities (for dashboard warning). */
  overdue = $derived(
    this.activities.filter((a) => a.status === 'overdue')
  );

  /** Active filters. */
  filters = $state<ListActivitiesParams>({
    sortBy: 'dueDate',
    sortDir: 'asc',
    pageSize: 200,
    page: 1,
  });

  /** Whether the list is loading. */
  isLoading = $state<boolean>(false);

  /** Whether a save is in progress. */
  isSaving = $state<boolean>(false);

  /** Monotonic signal for activity relationship writes outside this route. */
  relationshipRefreshVersion = $state(0);

  /** Changes that invalidate a Day schedule without loading the full list. */
  activityRefreshVersion = $state(0);

  /** Replacements invalidate the displayed snapshot and any workspace draft. */
  activityWorkspaceVersion = $state(0);

  private listOwner: { request?: AbortController } | undefined;

  // ── Actions ─────────────────────────────────────────────────────────────────

  /** Retain the full list while List or Calendar is mounted. */
  retainActivityList(): () => void {
    this.listOwner?.request?.abort();
    const owner: { request?: AbortController } = {};
    this.listOwner = owner;
    return () => {
      owner.request?.abort();
      if (this.listOwner !== owner) return;
      this.listOwner = undefined;
      this.activities = [];
      this.isLoading = false;
    };
  }

  /**
   * Load activities with the current filter state for the mounted full-list views.
   */
  async loadActivities(): Promise<void> {
    const owner = this.listOwner;
    if (!owner) return;
    owner.request?.abort();
    const request = new AbortController();
    owner.request = request;
    const { signal } = request;
    this.isLoading = true;
    try {
      // A write during pagination can shift offsets, so retry the snapshot.
      while (!signal.aborted) {
        const version = this.activityRefreshVersion;
        try {
          const activities = await listAllActivities(this.filters, signal);
          if (signal.aborted) return;
          if (version === this.activityRefreshVersion) {
            this.activities = activities;
            return;
          }
        } catch (error) {
          if (signal.aborted) return;
          if (version === this.activityRefreshVersion) throw error;
        }
      }
    } catch (err) {
      uiStore.toastError(t('errors.loadNamed', { name: t('entities.activity') }));
      throw err;
    } finally {
      if (this.listOwner === owner && owner.request === request) {
        owner.request = undefined;
        this.isLoading = false;
      }
    }
  }

  /**
   * Load upcoming activities (for dashboard).
   */
  async loadUpcoming({ requireFresh = false } = {}): Promise<void> {
    try {
      this.upcoming = await listUpcoming();
    } catch (err) {
      if (requireFresh) throw err;
      console.error('[activities] Failed to load upcoming:', err);
    }
  }

  /**
   * Create a new activity.
   *
   * @param data  Activity creation payload
   * @returns     The created Activity
   */
  async createActivity(data: CreateActivityPayload): Promise<Activity> {
    this.isSaving = true;
    try {
      const activity = await createActivity(data);
      if (this.listOwner) this.activities = [activity, ...this.activities];
      this.notifyActivitiesChanged();
      this.notifyRelationshipLinksChanged();
      uiStore.toastSuccess(t('toasts.created', { name: t('entities.activity') }));
      return activity;
    } catch (err) {
      uiStore.toastError(t('errors.createNamed', { name: t('entities.activity') }));
      throw err;
    } finally {
      this.isSaving = false;
    }
  }

  async createActivitySeries(data: CreateActivitySeriesPayload): Promise<Activity[]> {
    this.isSaving = true;
    try {
      const activities = await createActivitySeries(data);
      if (this.listOwner) this.activities = [...activities, ...this.activities];
      this.notifyActivitiesChanged();
      this.notifyRelationshipLinksChanged();
      uiStore.toastSuccess(t('toasts.created', { name: t('entities.activity') }));
      return activities;
    } catch (err) {
      uiStore.toastError(t('errors.createNamed', { name: t('entities.activity') }));
      throw err;
    } finally {
      this.isSaving = false;
    }
  }

  notifyRelationshipLinksChanged(): void {
    this.relationshipRefreshVersion += 1;
  }

  notifyActivitiesChanged(): void {
    this.activityRefreshVersion += 1;
  }

  resetAfterDataReplace(): void {
    this.listOwner?.request?.abort();
    this.activities = [];
    this.upcoming = [];
    this.activityWorkspaceVersion += 1;
    this.notifyActivitiesChanged();
    this.notifyRelationshipLinksChanged();
  }

  /**
   * Mark an activity as complete.
   *
   * @param id  Activity UUID
   */
  async markComplete(id: string): Promise<void> {
    try {
      const updated = await markComplete(id);
      if (this.listOwner) this.activities = this.activities.map((a) => (a.id === id ? updated : a));
      this.upcoming = this.upcoming.filter((a) => a.id !== id);
      this.notifyActivitiesChanged();
    } catch (err) {
      uiStore.toastError(t('errors.markCompleteFailed'));
      throw err;
    }
  }

  /**
   * Mark an activity as incomplete.
   *
   * @param id  Activity UUID
   */
  async markIncomplete(id: string): Promise<void> {
    try {
      const updated = await markIncomplete(id);
      if (this.listOwner) this.activities = this.activities.map((a) => (a.id === id ? updated : a));
      this.notifyActivitiesChanged();
    } catch (err) {
      uiStore.toastError(t('errors.markIncompleteFailed'));
      throw err;
    }
  }

  /**
   * Update an activity.
   *
   * @param id    Activity UUID
   * @param data  Fields to update
   */
  async updateActivity(id: string, data: UpdateActivityPayload): Promise<Activity> {
    this.isSaving = true;
    try {
      const activity = await updateActivity(id, data);
      if (this.listOwner) this.activities = this.activities.map((a) => (a.id === id ? activity : a));
      this.notifyActivitiesChanged();
      uiStore.toastSuccess(t('toasts.updated', { name: t('entities.activity') }));
      return activity;
    } catch (err) {
      uiStore.toastError(t('errors.updateNamed', { name: t('entities.activity') }));
      throw err;
    } finally {
      this.isSaving = false;
    }
  }

  /**
   * Delete an activity.
   *
   * @param id  Activity UUID
   */
  async deleteActivity(id: string): Promise<void> {
    try {
      await deleteActivity(id);
      if (this.listOwner) this.activities = this.activities.filter((a) => a.id !== id);
      this.upcoming = this.upcoming.filter((a) => a.id !== id);
      this.notifyActivitiesChanged();
      uiStore.toastSuccess(t('toasts.deleted', { name: t('entities.activity') }));
    } catch (err) {
      uiStore.toastError(t('errors.deleteNamed', { name: t('entities.activity') }));
      throw err;
    }
  }

  /**
   * Update filter state and reload.
   *
   * @param updates  Partial filter changes
   */
  async setFilters(updates: Partial<ListActivitiesParams>): Promise<void> {
    this.filters = { ...this.filters, ...updates };
    await this.loadActivities();
  }

  async logJustHappened(input: QuickLogActivityInput): Promise<Activity> {
    this.isSaving = true;
    try {
      const subject = logJustHappenedSubject(input.type);
      const activity = await logJustHappened({ ...input, subject });
      if (this.listOwner) this.activities = [activity, ...this.activities.filter((item) => item.id !== activity.id)];
      this.notifyActivitiesChanged();
      this.notifyRelationshipLinksChanged();
      uiStore.toastSuccess(t('toasts.created', { name: t('entities.activity') }));
      return activity;
    } catch (err) {
      uiStore.toastError(t('errors.createNamed', { name: t('entities.activity') }));
      throw err;
    } finally {
      this.isSaving = false;
    }
  }
}

function logJustHappenedSubject(type: ActivityType): string {
  switch (type) {
    case 'visit':
      return t('activities.logVisit');
    case 'whatsapp':
      return t('activities.logWhatsapp');
    case 'sms':
      return t('activities.logSms');
    default:
      return t(`activities.${type}`);
  }
}

/** Singleton activities store. */
export const activityStore = new ActivityStore();
