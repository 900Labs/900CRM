<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { listContacts } from '$lib/api/contacts';
  import {
    getPocketSnapshot, importPocketLogs, openPocketLogs, packetLimit,
    reviewPocketLogs, savePocketPage, savePocketSnapshot,
    type PocketContact, type PocketReview, type PocketSnapshot,
  } from '$lib/api/pocket';
  import { t } from '$lib/i18n';
  import { activityStore } from '$lib/stores/activities.svelte';

  const id = $props.id();
  let active = true;
  onDestroy(() => { active = false; });
  let busy = $state(false);
  let error = $state('');
  let status = $state('');
  let search = $state('');
  let query = '';
  let page = $state(0);
  let total = $state(0);
  let contacts = $state.raw<PocketContact[]>([]);
  let selected = $state<string[]>([]);
  let snapshot = $state.raw<PocketSnapshot | null>(null);
  let consent = $state(false);
  let paste = $state('');
  let review = $state.raw<PocketReview | null>(null);
  let heading = $state<HTMLHeadingElement>();

  function reset() {
    search = query = paste = status = error = '';
    page = 0;
    contacts = [];
    selected = [];
    snapshot = review = null;
    consent = false;
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = status = '';
    try {
      await action();
    } catch (reason) {
      error = String(reason).includes('pocket_wrong_workspace') ? 'pocket.wrongWorkspace' : 'pocket.error';
    } finally {
      busy = false;
    }
  }

  async function choose(next: number, term: string) {
    const result = await listContacts({ page: next, pageSize: 10, search: term });
    contacts = result.contacts.map((c) => ({
      id: c.id,
      name: [c.firstName.trim(), c.lastName.trim()].filter(Boolean).join(' ') || c.organization?.trim() || c.id,
      phone: c.phone ?? '',
    }));
    total = result.total;
    page = next;
    query = term;
  }

  async function preview() {
    snapshot = await getPocketSnapshot([...selected]);
    await tick();
    heading?.focus();
  }

  async function save() {
    const saved = snapshot
      ? consent && await savePocketSnapshot(snapshot, () => active)
      : await savePocketPage(() => active);
    if (saved) {
      if (snapshot) reset();
      status = t('pocket.saved');
    }
  }

  async function check(text: string | null) {
    if (text === null || !active) return;
    review = await reviewPocketLogs(text);
    paste = '';
    await tick();
    heading?.focus();
  }

  async function apply() {
    if (!review) return;
    const result = await importPocketLogs(review);
    if (result.created) {
      activityStore.notifyActivitiesChanged();
      activityStore.notifyRelationshipLinksChanged();
    }
    reset();
    status = t('pocket.imported', result);
  }

  function name(items: PocketContact[], contactId: string) {
    const c = items.find((c) => c.id === contactId);
    return c ? [c.name, c.phone].filter(Boolean).join(' · ') : '';
  }
</script>

<section class="card" aria-labelledby="{id}-title">
  <div class="card-header"><h2 id="{id}-title">{t('pocket.title')}</h2></div>
  <div class="card-body">
    <p>{t('pocket.intro')}</p>
    <p>{t('pocket.privacy')}</p>
    <fieldset disabled={busy} aria-label={t('pocket.title')}>
      {#if review}
        <h3 tabindex="-1" bind:this={heading}>{t('pocket.review')}</h3>
        <p>{t('pocket.reviewHint')}</p>
        <ol>
          {#each review.packet.logs as log (log.id)}
            <li>
              <strong><bdi>{name(review.contacts, log.contactId)}</bdi></strong>
              · {t('activities.' + log.type)} · <bdi>{log.at}</bdi>
              <div dir="auto">{log.title}</div>
              <div dir="auto">{log.notes}</div>
            </li>
          {/each}
        </ol>
        <button type="button" class="btn btn-primary" onclick={() => run(apply)}>{t('pocket.apply')}</button>
      {:else if snapshot}
        <h3 tabindex="-1" bind:this={heading}>{t('pocket.summary', { contacts: snapshot.contacts.length, activities: snapshot.activities.length })}</h3>
        <ul>
          {#each snapshot.contacts as contact (contact.id)}
            <li><bdi>{name(snapshot.contacts, contact.id)}</bdi></li>
          {/each}
        </ul>
        <ol>
          {#each snapshot.activities as item (item)}
            <li><bdi>{name(snapshot.contacts, item.contactId)}</bdi> · <bdi>{item.title}</bdi> <bdi>{item.dueDate ?? ''}</bdi></li>
          {/each}
        </ol>
        {#if snapshot.activities.length === 50}<p>{t('pocket.limit')}</p>{/if}
        <label><input type="checkbox" bind:checked={consent} /> {t('folderMerge.exportConsent')}</label>
        <button type="button" class="btn btn-primary" disabled={!consent} onclick={() => run(save)}>{t('pocket.save')}</button>
      {:else if page}
        <form onsubmit={(e) => { e.preventDefault(); void run(() => choose(1, search)); }}>
          <label>{t('pocket.search')}<input class="input" type="search" dir="auto" bind:value={search} /></label>
          <button type="submit" class="btn btn-secondary">{t('common.search')}</button>
        </form>
        <p role="status">{t('pocket.selected', { count: selected.length })}</p>
        {#each contacts as contact (contact.id)}
          <label>
            <input type="checkbox" checked={selected.includes(contact.id)}
              onchange={(e) => { selected = e.currentTarget.checked
                ? [...selected, contact.id] : selected.filter((item) => item !== contact.id); }}
              disabled={selected.length >= 25 && !selected.includes(contact.id)} />
            <bdi>{name(contacts, contact.id)}</bdi>
          </label>
        {:else}
          <p>{t('pocket.noResults')}</p>
        {/each}
        <div class="actions">
          <button type="button" class="btn btn-secondary" disabled={page === 1} onclick={() => run(() => choose(page - 1, query))}>{t('common.previous')}</button>
          <button type="button" class="btn btn-secondary" disabled={page * 10 >= total} onclick={() => run(() => choose(page + 1, query))}>{t('common.next')}</button>
          <button type="button" class="btn btn-primary" disabled={!selected.length} onclick={() => run(preview)}>{t('pocket.preview')}</button>
        </div>
      {:else}
        <div class="actions">
          <button type="button" class="btn btn-secondary" onclick={() => run(save)}>{t('pocket.savePage')}</button>
          <button type="button" class="btn btn-secondary" disabled={!!paste} onclick={() => run(() => choose(1, ''))}>{t('pocket.choose')}</button>
          <button type="button" class="btn btn-secondary" disabled={!!paste} onclick={() => run(async () => check(await openPocketLogs(() => active)))}>{t('pocket.load')}</button>
        </div>
        <label>{t('pocket.paste')}
          <textarea class="input" maxlength={packetLimit} rows="3" autocomplete="off" spellcheck="false" dir="ltr" bind:value={paste}></textarea>
        </label>
        <button type="button" class="btn btn-secondary" disabled={!paste.trim()} onclick={() => run(() => check(paste))}>{t('pocket.review')}</button>
      {/if}
      {#if page || review || paste}
        <button type="button" class="btn btn-secondary" onclick={reset}>{t('common.cancel')}</button>
      {/if}
    </fieldset>
    {#if busy}<p role="status">{t('common.loading')}</p>{/if}
    {#if status}<p role="status">{status}</p>{/if}
    {#if error}<p role="alert">{t(error)}</p>{/if}
  </div>
</section>

<style>
  .card-body, fieldset, label { display: grid; gap: var(--space-2); min-width: 0; }
  fieldset { border: 0; padding: 0; margin: 0; justify-items: start; }
  label:has(input[type="checkbox"]), form, .actions {
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2);
  }
  label, form { width: 100%; }
  form { align-items: end; }
  form label { flex: 1 1 12rem; }
  ol, ul { max-height: 18rem; overflow: auto; padding-inline-start: var(--space-6); }
  li, bdi { overflow-wrap: anywhere; white-space: pre-wrap; }
  li + li { margin-block-start: var(--space-2); }
  [role="alert"] { color: var(--color-danger); }
</style>
