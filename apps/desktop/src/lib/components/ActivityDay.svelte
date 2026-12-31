<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte';
  import { t } from '$lib/i18n';
  import {
    getActivityDayLabels, getActivityDayRows, listActivityDaySchedule, type Activity, type ActivityRelationshipRecords,
  } from '$lib/api/activities';
  import { activityStore } from '$lib/stores/activities';
  import { uiStore } from '$lib/stores/ui';
  import { buildActivityDay, prepareActivityDaySchedule } from '$lib/utils/activityDay';
  import { navigateHash } from '$lib/utils/hashRouter';
  import { addLocalDays, bucketActivityByDueDate } from '$lib/utils/activityWorkbench';
  import {
    combineDueDateAndTime, formatActivityDue, formatActivityDueTime, moveActivityDueDate, splitDueDateAndTime,
  } from '$lib/utils/activityDue';
  import { relationshipLabelsByActivityId, type ActivityLinkIndex } from '$lib/utils/activityRelationships';
  import EmptyState from './EmptyState.svelte';

  let { now, calendarLocale, linkIndex, watchActivityLinks, revealActivityId, deleteOneActivity, deletingActivity, loading, empty }: {
    now: Date;
    calendarLocale: string;
    linkIndex: ActivityLinkIndex;
    watchActivityLinks: (ids: string[]) => (() => void) | void;
    revealActivityId: string | null;
    deleteOneActivity: (activity: Activity) => Promise<void>;
    deletingActivity: boolean;
    loading?: Snippet;
    empty?: Snippet;
  } = $props();

  const pageSize = 3;
  const numberFormat = $derived(new Intl.NumberFormat(calendarLocale));
  let retry = $state(0);
  type Snapshot = ReturnType<typeof prepareActivityDaySchedule> & {
    total: number;
    version: number;
    workspace: number;
    zone: string;
  };
  let schedule = $state.raw<Snapshot | null>(null);
  let scheduleFailed = $state(false);
  let details = $state.raw<{ page: string; schedule: Snapshot; rows: Map<string, Activity> } | null>(null);
  let detailsFailed = $state(false);
  const emptyLookups: ActivityRelationshipRecords = { contacts: [], organizations: [], deals: [] };
  let labelSnapshot = $state.raw<{
    page: string; workspace: number; version: number; lookups: ActivityRelationshipRecords;
  } | null>(null);
  const timeZone = $derived.by(() => {
    void now;
    return new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });
  const scheduleCurrent = $derived(schedule?.version === activityStore.activityRefreshVersion && schedule.zone === timeZone);
  const groups = $derived(schedule ? buildActivityDay(schedule, now) : []);
  let pages = $state<Record<string, number>>({});
  const visibleGroups = $derived(groups.map((group) => {
    const count = Math.ceil(group.rows.length / pageSize);
    const page = Math.min(pages[group.key] ?? 0, Math.max(0, count - 1));
    return { group, count, page, visible: group.rows.slice(page * pageSize, (page + 1) * pageSize) };
  }));
  const visibleKey = $derived(JSON.stringify(visibleGroups.flatMap(({ visible }) => visible)));
  const detailsCurrent = $derived(details?.page === visibleKey && details.schedule === schedule);
  const lookups = $derived(
    labelSnapshot?.page === visibleKey &&
    labelSnapshot.workspace === activityStore.activityWorkspaceVersion &&
    labelSnapshot.version === activityStore.relationshipRefreshVersion
      ? labelSnapshot.lookups : emptyLookups,
  );
  const relationshipLabels = $derived(relationshipLabelsByActivityId(
    details ? [...details.rows.values()] : [],
    linkIndex,
    lookups,
  ));
  let editing = $state<string | null>(null);
  let date = $state('');
  let time = $state('');
  let busy = $state(false);
  let lastRevealed: string | null = null;
  let savedActivity = $state<string | null>(null);
  let focusAfterSave = $state<string | null>(null);

  // A new log or a rescheduled task may belong on another page of its group.
  function reveal(id: string) {
    for (const group of groups) {
      const index = group.rows.indexOf(id);
      if (index >= 0) {
        pages[group.key] = Math.floor(index / pageSize);
        return true;
      }
    }
    return false;
  }

  $effect(() => {
    if (!scheduleCurrent) return;
    if (revealActivityId && revealActivityId !== lastRevealed) {
      if (reveal(revealActivityId)) lastRevealed = revealActivityId;
    }
    if (savedActivity) {
      reveal(savedActivity);
      if (editing) reveal(editing);
      focusAfterSave = savedActivity;
      savedActivity = null;
    }
  });

  $effect(() => {
    const version = activityStore.activityRefreshVersion;
    const workspace = activityStore.activityWorkspaceVersion;
    const zone = timeZone;
    void retry;
    let active = true;
    scheduleFailed = false;
    detailsFailed = false;
    untrack(() => {
      if (schedule && schedule.workspace !== workspace) {
        schedule = details = null;
        editing = savedActivity = focusAfterSave = null;
        lastRevealed = revealActivityId;
        pages = {};
      }
    });
    void listActivityDaySchedule().then((rows) => {
      if (active && version === activityStore.activityRefreshVersion && zone === timeZone) {
        // A failed detail read must not retain the preceding schedule.
        details = null;
        schedule = { ...prepareActivityDaySchedule(rows), total: rows.length, version, workspace, zone };
      }
    }).catch(() => {
      if (active) scheduleFailed = true;
    });
    return () => { active = false; };
  });

  $effect(() => {
    const page = visibleKey;
    const snapshot = schedule;
    if (!snapshot || !scheduleCurrent) return;
    if (page === '[]') {
      details = null;
      detailsFailed = false;
      return;
    }
    let active = true;
    detailsFailed = false;
    const ids = JSON.parse(page) as string[];
    void getActivityDayRows(ids).then((rows) => {
      if (active && snapshot === schedule && page === visibleKey && scheduleCurrent) {
        const byId = new Map(rows.map((row) => [row.id, row]));
        const stale = visibleGroups.some(({ group, visible }) => visible.some((id) => {
          const row = byId.get(id);
          if (!row) return true;
          const bucket = bucketActivityByDueDate(row, now);
          return (bucket === 'thisWeek' || bucket === 'later' ? 'next' : bucket) !== group.key;
        }));
        if (stale) {
          detailsFailed = true;
          return;
        }
        details = { page, schedule: snapshot, rows: byId };
      }
    }).catch(() => {
      if (active) detailsFailed = true;
    });
    return () => { active = false; };
  });

  $effect(() => {
    const page = visibleKey;
    if (page === '[]') return;
    const version = activityStore.relationshipRefreshVersion;
    const workspace = activityStore.activityWorkspaceVersion;
    const ids = JSON.parse(page) as string[];
    const stopWatchingLinks = watchActivityLinks(ids);
    let active = true;
    const currentPage = () => active && page === visibleKey &&
      version === activityStore.relationshipRefreshVersion && workspace === activityStore.activityWorkspaceVersion;
    void getActivityDayLabels(ids).then((lookups) => {
      if (currentPage()) labelSnapshot = { page, version, workspace, lookups };
    }).catch(() => {
      if (currentPage()) uiStore.toastError(t('errors.loadRelationships', { name: t('entities.activity') }));
    });
    return () => {
      active = false;
      stopWatchingLinks?.();
    };
  });

  $effect(() => {
    const id = focusAfterSave;
    if (!id || !detailsCurrent) return;
    focusAfterSave = null;
    // Follow the moved row unless the user already focused another control.
    void tick().then(() => {
      if (document.activeElement === document.body) {
        document.getElementById(`day-toggle-${id}`)?.focus();
      }
    });
  });

  function linksFor(activity: Activity) {
    const labels = relationshipLabels[activity.id];
    return [
      { path: 'contacts', type: t('activities.relationshipContact'), names: labels.contacts },
      { path: 'organizations', type: t('activities.relationshipOrganization'), names: labels.organizations },
      { path: 'deals', type: t('activities.relationshipDeal'), names: labels.deals },
    ];
  }

  async function edit(activity: Activity) {
    ({ date, time } = splitDueDateAndTime(activity.dueDate));
    editing = activity.id;
    await tick();
    document.getElementById('day-edit-date')?.focus();
  }

  function cancel() {
    document.getElementById(`day-edit-${editing}`)?.focus();
    editing = null;
  }

  function handleEditorKey(event: KeyboardEvent) {
    if (event.key === 'Escape' && !busy && !event.defaultPrevented && !event.isComposing) {
      event.preventDefault();
      cancel();
    }
  }

  async function save(activity: Activity, action: 'complete' | 'reopen' | 'reschedule') {
    if (busy || !scheduleCurrent || !detailsCurrent) return;
    const workspace = activityStore.activityWorkspaceVersion;
    busy = true;
    try {
      if (action === 'reschedule') {
        const original = splitDueDateAndTime(activity.dueDate);
        const dueDate = original.time === time
          ? moveActivityDueDate(activity.dueDate, date)
          : combineDueDateAndTime(date, time);
        await activityStore.updateActivity(activity.id, { dueDate });
      } else if (action === 'complete') {
        await activityStore.markComplete(activity.id);
      } else {
        await activityStore.markIncomplete(activity.id);
      }
    } catch {
      // The store reports the error. Leave the editor available for retry.
      return;
    } finally {
      busy = false;
    }
    if (workspace !== activityStore.activityWorkspaceVersion) return;
    if (editing === activity.id) editing = null;
    savedActivity = activity.id;
  }
</script>

{#if scheduleFailed || detailsFailed}
  <EmptyState
    icon="activities"
    title={t('errors.loadNamed', { name: t('entities.activity') })}
    actionLabel={t('common.retry')}
    onaction={() => retry += 1}
    compact
  />
{/if}

{#if !schedule && !scheduleFailed}
  {@render loading?.()}
{:else if schedule?.total === 0 && !scheduleFailed}
  {@render empty?.()}
{:else if schedule?.total}
<!-- Paging can hide the edited row without discarding the reschedule. -->
<div class="day" data-testid="activity-day" data-workspace-draft={editing !== null || undefined}
  aria-busy={(!scheduleCurrent || !detailsCurrent) && !scheduleFailed && !detailsFailed}>
  {#each visibleGroups as { group, count, page, visible } (group.key)}
    {#if group.rows.length || group.key !== 'unscheduled'}
      <section class="card {group.key}" aria-labelledby="day-{group.key}">
        <header>
          <h2 id="day-{group.key}">{t(group.title)}</h2>
          <span class="count">{numberFormat.format(group.rows.length)}</span>
          {#if count > 1}
            <div class="pager">
              <button
                type="button" class="icon-btn" aria-label={t('common.previous')}
                disabled={!page || busy} onclick={() => { pages[group.key] = page - 1; }}
              >
                <svg class="direction-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="m10 3-5 5 5 5"/>
                </svg>
              </button>
              <bdi>{numberFormat.format(page + 1)} / {numberFormat.format(count)}</bdi>
              <button
                type="button" class="icon-btn" aria-label={t('common.next')}
                disabled={page === count - 1 || busy} onclick={() => { pages[group.key] = page + 1; }}
              >
                <svg class="direction-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="m6 3 5 5-5 5"/>
                </svg>
              </button>
            </div>
          {/if}
        </header>
        {#if !group.rows.length}
          <p>{t(group.key === 'completed' ? 'activities.dayNoCompleted' : 'activities.weekEmpty')}</p>
        {:else}
          <ul role="list">
            {#each visible as id (id)}
              {@const activity = details?.schedule === schedule ? details?.rows.get(id) : undefined}
              {#if activity}
              {@const done = group.key === 'completed'}
              {@const action = t(done ? 'activities.markIncomplete' : 'activities.markComplete')}
              {@const type = t(`activities.${activity.type}`)}
              <li>
                <div class="day-row">
                  <button
                    class="toggle" type="button" id="day-toggle-{activity.id}"
                    aria-label={action} aria-describedby="day-subject-{activity.id}" title={action}
                    onclick={() => save(activity, done ? 'reopen' : 'complete')}
                    disabled={busy || !scheduleCurrent || !detailsCurrent}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                      <circle cx="12" cy="12" r="10"/>
                      <path d="m7 12 3 3 7-7"/>
                    </svg>
                  </button>
                  <div class="day-item">
                    <bdi class="activity-subject" id="day-subject-{activity.id}">{activity.subject}</bdi>
                    <div class="meta">
                      {#if activity.subject !== type}<span>{type}</span>{/if}
                      {#if done}
                        <time datetime={activity.updatedAt}>
                          {t('common.updated')} <bdi>{formatActivityDue(activity.updatedAt, calendarLocale)}</bdi>
                        </time>
                      {:else if activity.dueDate}
                        <time datetime={activity.dueDate}>
                          <bdi>{group.key === 'today'
                            ? formatActivityDueTime(activity.dueDate, calendarLocale) || t('activities.todayLabel')
                            : formatActivityDue(activity.dueDate, calendarLocale)}</bdi>
                        </time>
                      {/if}
                      {#each linksFor(activity) as link (link.path)}
                        {#each link.names as item (item.id)}
                          {@const path = `/${link.path}/${item.id}`}
                          <a
                            href={`#${path}`}
                            onclick={(event) => { event.preventDefault(); navigateHash(path); }}
                            aria-label={t('activities.openRelationship', { type: link.type, label: item.label })}
                          ><bdi>{item.label}</bdi></a>
                        {/each}
                      {/each}
                    </div>
                  </div>
                  <button class="btn btn-ghost btn-sm" type="button"
                    aria-label={t('recurrence.deleteNamed', { subject: activity.subject, due: activity.dueDate ? formatActivityDue(activity.dueDate, calendarLocale) : t('activities.noDueDate') })}
                    disabled={busy || deletingActivity || !scheduleCurrent || !detailsCurrent}
                    onclick={() => deleteOneActivity(activity)}>{t('common.delete')}</button>
                  {#if !done}
                    <button
                      class="btn btn-ghost btn-sm" type="button" id="day-edit-{activity.id}"
                      aria-expanded={editing === activity.id} aria-describedby="day-subject-{activity.id}"
                      onclick={() => editing === activity.id ? cancel() : edit(activity)}
                      disabled={busy || !scheduleCurrent || !detailsCurrent}
                    >{t('activities.reschedule')}</button>
                  {/if}
                </div>
                {#if editing === activity.id}
                  <form
                    aria-label={t('activities.reschedule')}
                    onsubmit={(e) => { e.preventDefault(); void save(activity, 'reschedule'); }}
                  >
                    <label>
                      {t('activities.dueDate')}
                      <input id="day-edit-date" class="input" type="date" dir="ltr" bind:value={date} disabled={busy} onkeydown={handleEditorKey} required />
                    </label>
                    <label>
                      {t('activities.dueTime')}
                      <input class="input" type="time" dir="ltr" bind:value={time} disabled={busy} onkeydown={handleEditorKey} />
                    </label>
                    <button class="btn btn-secondary btn-sm" type="button" disabled={busy} onkeydown={handleEditorKey} onclick={() => date = addLocalDays(new Date(), 1)}>
                      {t('common.tomorrow')}
                    </button>
                    <button class="btn btn-primary btn-sm" type="submit"
                      disabled={busy || !date || !scheduleCurrent || !detailsCurrent}
                      onkeydown={handleEditorKey}>{t('common.save')}</button>
                    <button class="btn btn-ghost btn-sm" type="button" disabled={busy} onkeydown={handleEditorKey} onclick={cancel}>{t('common.cancel')}</button>
                  </form>
                {/if}
              </li>
              {/if}
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
  {/each}
</div>
{/if}

<style>
  .day {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-6);
  }

  @media (max-width: 930px) {
    .day { grid-template-columns: minmax(0, 1fr); }
  }

  .unscheduled { grid-column: 1 / -1; }

  header, .pager, .day-row, .meta, form {
    display: flex;
    align-items: center;
    gap: var(--space-4);
  }

  header {
    min-block-size: 40px;
    padding: var(--space-2) var(--space-6);
    border-block-end: var(--border-width) solid var(--border-subtle);
  }

  h2 {
    margin: 0;
    font-size: var(--text-base);
    font-weight: var(--weight-semibold);
  }

  .count {
    background: var(--surface-selected);
    color: var(--text-accent);
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    padding: var(--space-1) var(--space-4);
    border-radius: 999px;
  }

  .overdue .count { background: var(--health-danger-bg); color: var(--health-danger-fg); }
  .completed .count { background: var(--health-success-bg); color: var(--health-success-fg); }
  .overdue time { color: var(--health-danger-fg); }

  .pager, .meta, p, form {
    color: var(--text-secondary);
    font-size: var(--text-xs);
  }

  .pager { margin-inline-start: auto; gap: var(--space-2); white-space: nowrap; }
  .icon-btn { width: 26px; height: 26px; }
  button:disabled { opacity: 0.45; cursor: default; }
  p { padding: var(--space-6); margin: 0; font-size: var(--text-sm); }

  ul { padding: 0; margin: 0; list-style: none; }
  li + li { border-block-start: var(--border-width) solid var(--border-subtle); }
  .day-row { padding: var(--space-3) var(--space-4); }
  .day-item { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
  .activity-subject { color: var(--text-primary); font-size: var(--text-base); font-weight: var(--weight-medium); }
  .meta { flex-wrap: wrap; row-gap: 0; }
  .meta a { color: var(--text-accent); text-decoration: underline; }
  time { font-variant-numeric: tabular-nums; }

  .toggle {
    display: grid;
    place-items: center;
    height: 32px;
    width: 32px;
    flex-shrink: 0;
    background: transparent;
    border: 0;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .toggle:hover, .completed .toggle { color: var(--health-success-fg); }
  .toggle path { visibility: hidden; }
  .toggle:hover path, .toggle:focus-visible path, .completed .toggle path { visibility: visible; }
  .completed .toggle svg { fill: var(--health-success-bg); }
  .completed .toggle path { fill: none; }
  .day-row .btn { max-inline-size: 40%; white-space: normal; block-size: auto; min-block-size: 28px; }

  form {
    align-items: flex-end;
    flex-wrap: wrap;
    padding: var(--space-4) var(--space-6);
    background: var(--surface-active);
  }

  label { display: grid; gap: var(--space-2); }
  input { height: 28px; max-inline-size: 100%; }
</style>
