<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { t } from '$lib/i18n';
  import { activityStore } from '$lib/stores/activities';
  import {
    confirmSellerRuleDraft, getSellerRules, listSellerRuleDrafts, saveSellerRules,
    sellerRules, type SellerRule, type SellerRuleDraft,
  } from '$lib/api/sellerRules';

  let { day, oncreated }: { day: string; oncreated: (id: string) => Promise<void> } = $props();
  let rules = $state<SellerRule[] | null>(null);
  let selection = $state<SellerRule[]>([]);
  let drafts = $state.raw<SellerRuleDraft[]>([]);
  let review = $state.raw<SellerRuleDraft | null>(null);
  let title = $state('');
  let configuring = $state(false);
  let open = $state(false);
  let busy = $state(false);
  let loading = $state(false);
  let loadFailed = $state(false);
  let error = $state<'sellerRules.saveFailed' | 'sellerRules.changed' | null>(null);
  let status = $state<'sellerRules.created' | 'sellerRules.saved' | null>(null);
  let heading: HTMLButtonElement;
  let editor = $state<HTMLInputElement>();
  let origin: HTMLButtonElement | undefined;
  let disposed = false;
  const panelId = $props.id();

  async function loadRules() {
    loading = true;
    loadFailed = false;
    try {
      rules = await getSellerRules();
    } catch {
      rules = null;
      loadFailed = true;
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadRules();
    return () => { disposed = true; };
  });

  // An outstanding request must never replace a newer day's suggestions.
  $effect(() => {
    if (!rules?.length) {
      drafts = [];
      return;
    }
    void day;
    void activityStore.activityRefreshVersion;
    void activityStore.relationshipRefreshVersion;

    let current = true;
    loading = true;
    loadFailed = false;
    void listSellerRuleDrafts().then((items) => {
      if (current) drafts = items;
    }).catch(() => {
      if (!current) return;
      drafts = [];
      loadFailed = true;
    }).finally(() => {
      if (current) loading = false;
    });
    return () => { current = false; };
  });

  function configure() {
    origin = undefined;
    selection = [...(rules ?? [])];
    configuring = true;
    error = status = null;
  }

  function cancel() {
    configuring = false;
    review = null;
    status = error = null;
    void tick().then(() => (origin?.isConnected ? origin : heading).focus());
  }

  async function save() {
    if (busy) return;
    busy = true;
    error = null;
    try {
      rules = await saveSellerRules([...selection]);
      drafts = [];
      loading = false;
      configuring = false;
      loadFailed = false;
      status = 'sellerRules.saved';
      if (!disposed) heading.focus();
    } catch {
      error = 'sellerRules.saveFailed';
    } finally {
      busy = false;
    }
  }

  function taskTitle(draft: SellerRuleDraft) {
    return t(`sellerRules.title.${draft.rule}`, {
      name: draft.display_name, other: draft.related_name ?? '',
    });
  }

  function startReview(draft: SellerRuleDraft, button: HTMLButtonElement) {
    origin = button;
    status = error = null;
    review = draft;
    title = taskTitle(draft);
    void tick().then(() => editor?.focus());
  }

  async function confirm() {
    if (!review || busy || !title.trim() || error || expired || loading) return;
    busy = true;
    const reload = oncreated;
    let taskId: string;
    try {
      taskId = await confirmSellerRuleDraft(review.id, title.trim());
    } catch {
      error = 'sellerRules.changed';
      return;
    } finally {
      busy = false;
    }
    // A refresh failure after a successful insert is not a failed save.
    if (!disposed) {
      review = null;
      drafts = [];
      status = 'sellerRules.created';
      heading.focus();
    }
    // The parent also owns List and the calendars. A tab change while
    // waiting for the database must not leave the other tabs out of date.
    await reload(taskId);
  }

  function refresh() {
    review = null;
    error = status = null;
    drafts = [];
    void loadRules();
    heading.focus();
  }

  const expired = $derived(review && !loading && !drafts.some((item) => item.id === review?.id));
</script>

<section class="rules" aria-label={t('sellerRules.heading')}>
  <button
    class="toggle"
    type="button"
    bind:this={heading}
    aria-expanded={open}
    aria-controls={panelId}
    onclick={() => {
      open = !open;
      if (open && rules?.length === 0 && !busy) configure();
    }}
  >
    <span>{t('sellerRules.heading')}</span>
    <span class="summary">
      {#if loadFailed}{t('common.retry')}
      {:else if loading}{t('common.loading')}
      {:else if rules?.length}{t('sellerRules.count', { count: drafts.length })}
      {:else}{t('sellerRules.off')}{/if}
    </span>
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" aria-hidden="true">
      <path d={open ? 'M3 10l5-5 5 5' : 'M3 6l5 5 5-5'} />
    </svg>
  </button>

  <div id={panelId} class="body" hidden={!open}>
    <p>{t('sellerRules.help')}</p>
    {#if status}<p role="status" class="success">{t(status)}</p>{/if}
    {#if error || expired}<p role="alert">{t(error ?? 'sellerRules.changed')}</p>{/if}
    {#if configuring}
      <fieldset disabled={busy}>
        <legend>{t('sellerRules.configure')}</legend>
        {#each sellerRules as rule (rule)}
          <label><input type="checkbox" bind:group={selection} value={rule} />{t(`sellerRules.trigger.${rule}`)}</label>
        {/each}
      </fieldset>
      <div class="actions">
        <button type="button" class="btn btn-primary btn-sm" disabled={busy} onclick={save}>{t('sellerRules.save')}</button>
        <button type="button" class="btn btn-secondary btn-sm" disabled={busy} onclick={cancel}>{t('common.cancel')}</button>
      </div>
    {:else if review}
      <strong>{t(`sellerRules.trigger.${review.rule}`)} · {t('sellerRules.due')}</strong>
      <div class="actions">
        {#if review.deal_id}
          <a href={`#/deals/${review.deal_id}`}><bdi>{review.display_name}</bdi></a>
        {:else if review.contact_id}
          <a href={`#/contacts/${review.contact_id}`}><bdi>{review.display_name}</bdi></a>
        {/if}
        {#if review.related_contact_id}
          <a href={`#/contacts/${review.related_contact_id}`}><bdi>{review.related_name}</bdi></a>
        {/if}
      </div>
      {#if review.rule === 'import_duplicate'}<p>{t('sellerRules.duplicates')}</p>{/if}
      <label class="editor">{t('sellerRules.task')}
        <input bind:this={editor} class="input" type="text" bind:value={title} disabled={busy} dir="auto" />
      </label>
      <div class="actions">
        {#if error || expired}
          <button type="button" class="btn btn-secondary btn-sm" onclick={refresh}>{t('sellerRules.refresh')}</button>
        {:else}
          <button type="button" class="btn btn-primary btn-sm" disabled={busy || loading || !title.trim()} onclick={confirm}>{t('sellerRules.confirm')}</button>
        {/if}
        <button type="button" class="btn btn-secondary btn-sm" disabled={busy} onclick={cancel}>{t('common.cancel')}</button>
      </div>
    {:else}
      <div class="actions">
        {#if rules !== null}
          <button type="button" class="btn btn-secondary btn-sm" onclick={configure}>{t('sellerRules.configure')}</button>
        {/if}
        {#if rules?.length || loadFailed}
          <button type="button" class="btn btn-ghost btn-sm" disabled={loading} onclick={refresh}>{t('sellerRules.refresh')}</button>
        {/if}
      </div>
      {#if loadFailed}
        <p role="alert">{t('sellerRules.loadFailed')}</p>
      {:else if drafts.length}
        {#if drafts.length === 50}<p>{t('sellerRules.limit')}</p>{/if}
        <ul>
          {#each drafts as draft (draft.id)}
            <li>
              <div>
                <strong><bdi>{taskTitle(draft)}</bdi></strong>
                <p>{t(`sellerRules.trigger.${draft.rule}`)}</p>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" disabled={loading}
                onclick={(event) => startReview(draft, event.currentTarget)}>{t('sellerRules.review')}</button>
            </li>
          {/each}
        </ul>
      {:else if rules?.length && !loading}
        <p>{t('sellerRules.none')}</p>
      {/if}
    {/if}
  </div>
</section>

<style>
  .rules {
    background: var(--surface-card);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-md);
    font-size: var(--text-sm);
    color: var(--text-primary);
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .toggle {
    display: flex;
    align-items: center;
    width: 100%;
    padding: var(--space-3) var(--space-4);
    gap: var(--space-3);
    background: transparent;
    border: none;
    color: inherit;
    cursor: pointer;
    text-align: start;
    font: inherit;
    font-weight: var(--weight-semibold);
  }
  .toggle:hover { background: var(--surface-subtle); }
  .summary { margin-inline-start: auto; font-size: var(--text-xs); color: var(--text-accent); }
  .body:not([hidden]) { display: grid; gap: var(--space-3); padding: 0 var(--space-4) var(--space-4); }
  p { color: var(--text-secondary); font-size: var(--text-xs); margin: 0; }
  p[role="alert"] { color: var(--text-danger); }
  .success { color: var(--text-accent); }
  .actions, li { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
  a { color: var(--text-accent); text-decoration: underline; }
  fieldset {
    border: 0;
    padding: 0;
    min-inline-size: 0;
    display: grid;
    gap: var(--space-2) var(--space-4);
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  }
  legend { margin-bottom: var(--space-2); font-weight: var(--weight-semibold); }
  label { display: flex; gap: var(--space-2); align-items: center; }
  .editor { display: grid; }
  input[type="checkbox"] { accent-color: var(--color-primary); }
  ul { padding: 0; list-style: none; margin: 0; max-height: 20rem; overflow: auto; }
  li { border-top: 1px solid var(--border-default); padding: var(--space-3) var(--space-1); }
  li div { flex: 1 1 16rem; min-width: 0; }
</style>
