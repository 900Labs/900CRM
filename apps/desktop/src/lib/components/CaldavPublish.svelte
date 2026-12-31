<script lang="ts">
  import { tick } from 'svelte';
  import {
    listCaldavPublishCandidates, publishActivityToCaldav,
    type CaldavPublishCandidate, type CaldavPublishResult,
  } from '$lib/api/caldav';
  import { getLocale, t } from '$lib/i18n';
  import { formatActivityDue, parseActivityDue } from '$lib/utils/activityDue';

  type Draft = { activity: CaldavPublishCandidate; collectionUrl: string; username: string };
  const id = $props.id();
  let open = $state(false);
  let loadState = $state<'loading' | 'ready' | 'error'>('loading');
  let candidateRequest = 0;
  let query = $state('');
  let candidates = $state.raw<CaldavPublishCandidate[]>([]);
  let selectedId = $state('');
  let collectionUrl = $state('');
  let username = $state('');
  let password = $state('');
  let review = $state.raw<Draft | null>(null);
  let reviewHeading = $state<HTMLHeadingElement>();
  let reviewButton = $state<HTMLButtonElement>();
  let publishing = $state(false);
  let result = $state<CaldavPublishResult['status'] | null>(null);
  let errorKey = $state<string | null>(null);

  const publishErrors: ReadonlyMap<unknown, string> = new Map([
    ['invalid_destination', 'caldav.invalidUrl'],
    ['invalid_credentials', 'caldav.invalidLogin'],
    ['activity_unavailable', 'caldav.activityChanged'],
    ['review_changed', 'caldav.activityChanged'],
    ['invalid_event', 'caldav.invalidEvent'],
    ['auth_rejected', 'caldav.authRejected'],
    ['calendar_rejected', 'caldav.calendarRejected'],
  ]);

  async function loadCandidates() {
    const request = ++candidateRequest;
    loadState = 'loading';
    errorKey = null;
    selectedId = '';
    try {
      const rows = await listCaldavPublishCandidates(query);
      if (request !== candidateRequest) return;
      candidates = rows;
      loadState = 'ready';
    } catch {
      if (request === candidateRequest) loadState = 'error';
    }
  }

  function clearDraft() {
    collectionUrl = username = password = selectedId = query = '';
    errorKey = result = review = null;
  }

  function toggle() {
    open = !open;
    if (open) {
      void loadCandidates();
    } else {
      candidateRequest += 1;
      candidates = [];
      clearDraft();
    }
  }

  function validatedCollection(value: string): string | null {
    const input = value.trim();
    if (!/^https:\/\//i.test(input) || /[?#\\]/.test(input)) return null;
    try {
      const url = new URL(input);
      return url.hostname && !url.port && !url.username && !url.password ? url.href : null;
    } catch {
      return null;
    }
  }

  function dueLabel(activity: CaldavPublishCandidate): string {
    const localDate = formatActivityDue(activity.due_date, getLocale());
    const due = parseActivityDue(activity.due_date);
    if (due?.kind === 'date') return t('caldav.allDayDate', { date: localDate });
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return t('caldav.timedDate', { date: localDate, zone });
  }

  async function prepareReview(event: SubmitEvent) {
    event.preventDefault();
    const activity = candidates.find(({ id }) => id === selectedId);
    if (!activity) return;
    const url = validatedCollection(collectionUrl);
    if (!url) {
      errorKey = 'caldav.invalidUrl';
      return;
    }
    if (!username.trim()) {
      errorKey = 'caldav.invalidLogin';
      return;
    }
    errorKey = null;
    review = { activity, collectionUrl: url, username: username.trim() };
    await tick();
    reviewHeading?.focus();
  }

  async function backToDraft() {
    password = '';
    errorKey = null;
    review = null;
    await tick();
    reviewButton?.focus();
  }

  async function publish() {
    if (!review || !password.trim() || publishing) return;
    const request = { ...review, password };
    password = '';
    publishing = true;
    errorKey = null;
    try {
      const response = await publishActivityToCaldav(request);
      clearDraft();
      result = response.status;
    } catch (error) {
      errorKey = publishErrors.get(error) ?? 'caldav.publishFailed';
    } finally {
      publishing = false;
    }
  }
</script>

<section class="card" aria-labelledby="{id}-heading">
  <div class="card-header">
    <h2 id="{id}-heading">{t('caldav.title')}</h2>
    <button class="btn btn-secondary btn-sm" type="button" aria-expanded={open} aria-controls="{id}-panel"
      disabled={publishing} onclick={toggle}>
      {t(open ? 'caldav.close' : 'caldav.open')}
    </button>
  </div>
  <div class="card-body">
    <p>{t('caldav.description')}</p>
    <div id="{id}-panel" class="panel" hidden={!open}>
      {#if result}
        <p role="status">{t(result === 'published' ? 'caldav.published' : 'caldav.alreadyExists')}</p>
        <button class="btn btn-secondary btn-sm" type="button" onclick={() => { result = null; void loadCandidates(); }}>
          {t('caldav.open')}
        </button>
      {:else if review}
        <h3 id="{id}-review" tabindex="-1" bind:this={reviewHeading}>{t('caldav.review')}</h3>
        <dl class="preview">
          <div><dt>{t('caldav.activity')}</dt><dd><bdi>{review.activity.title}</bdi></dd></div>
          <div>
            <dt>{t('activities.dueDate')}</dt>
            <dd><time datetime={review.activity.due_date}><bdi>{dueLabel(review.activity)}</bdi></time></dd>
          </div>
          <div><dt>{t('caldav.collectionUrl')}</dt><dd><bdi dir="ltr">{review.collectionUrl}</bdi></dd></div>
          <div><dt>{t('caldav.username')}</dt><dd><bdi>{review.username}</bdi></dd></div>
        </dl>
        <label class="field" for="{id}-password">
          {t('caldav.password')}
          <input id="{id}-password" class="input" type="password" autocomplete="off" disabled={publishing}
            bind:value={password} aria-describedby="{id}-password-help" />
        </label>
        <p id="{id}-password-help">{t('caldav.passwordHelp')}</p>
        {#if errorKey}<p role="alert">{t(errorKey)}</p>{/if}
        <div class="actions">
          <button class="btn btn-secondary btn-sm" type="button" disabled={publishing} onclick={backToDraft}>
            {t('common.back')}
          </button>
          <button class="btn btn-primary btn-sm" type="button" disabled={publishing || !password.trim()} onclick={publish}>
            {t(publishing ? 'caldav.publishing' : 'caldav.publish')}
          </button>
        </div>
      {:else if open}
        <form class="actions" aria-label={t('caldav.search')} onsubmit={(event) => {
          event.preventDefault();
          void loadCandidates();
        }}>
          <label class="field search" for="{id}-search">
            {t('caldav.search')}
            <input id="{id}-search" class="input" type="search" dir="auto" bind:value={query} />
          </label>
          <button class="btn btn-secondary btn-sm" type="submit" disabled={loadState === 'loading'}>{t('common.search')}</button>
        </form>

        {#if loadState === 'loading'}
          <p role="status">{t('common.loading')}</p>
        {:else if loadState === 'error'}
          <p role="alert">{t('caldav.loadFailed')}</p>
          <button class="btn btn-secondary btn-sm" type="button" onclick={loadCandidates}>{t('common.retry')}</button>
        {:else if candidates.length === 0}
          <p role="status">{t('caldav.noActivities')}</p>
        {:else}
          <form class="panel" aria-label={t('caldav.prepare')} onsubmit={prepareReview}>
            <label class="field" for="{id}-activity">
              {t('caldav.activity')}
              <select id="{id}-activity" class="input" bind:value={selectedId} required>
                <option value="">{t('caldav.choose')}</option>
                {#each candidates as activity (activity.id)}
                  <option value={activity.id} dir="auto">{activity.title} ({dueLabel(activity)})</option>
                {/each}
              </select>
            </label>
            <div class="field">
              <label for="{id}-collection">{t('caldav.collectionUrl')}</label>
              <input id="{id}-collection" class="input" type="url" dir="ltr" autocomplete="off"
                required bind:value={collectionUrl} aria-describedby="{id}-collection-help" />
              <span id="{id}-collection-help" class="help">{t('caldav.urlHelp')}</span>
            </div>
            <label class="field" for="{id}-username">
              {t('caldav.username')}
              <input id="{id}-username" class="input" type="text" dir="auto" autocomplete="off" required bind:value={username} />
            </label>
            {#if errorKey}<p role="alert">{t(errorKey)}</p>{/if}
            <div class="actions">
              <button class="btn btn-primary btn-sm" type="submit" bind:this={reviewButton}>{t('caldav.review')}</button>
            </div>
          </form>
        {/if}
      {/if}
    </div>
  </div>
</section>

<style>
  .card-header, .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: var(--space-2);
  }

  .card-header { align-items: center; justify-content: space-between; }

  h2, h3, p { margin: 0; }
  h2 { font-size: var(--text-md); }
  h3 { font-size: var(--text-sm); }
  p, .help { color: var(--text-secondary); font-size: var(--text-xs); }
  [role="alert"] { color: var(--text-danger); }

  .panel, .preview {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .panel[hidden] { display: none; }
  .card-body > .panel:not([hidden]) { margin-block-start: var(--space-3); }

  .field {
    display: grid;
    gap: var(--space-1);
    font-size: var(--text-sm);
    min-width: 0;
  }

  .search { flex: 1 1 12rem; }
  .preview { margin: 0; font-size: var(--text-sm); }
  .preview dt { color: var(--text-secondary); }
  .preview dd { margin: 0; overflow-wrap: anywhere; }
</style>
