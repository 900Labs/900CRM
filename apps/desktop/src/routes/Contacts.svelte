<script lang="ts">
  /**
   * Contacts.svelte — Contacts list view for 900CRM.
   *
   * Features: DataTable with search, type filter, sort, pagination.
   * Toolbar with Add Contact, Import/Export buttons.
   * Click row to navigate to ContactDetail.
   */

  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import RecordConfirmation from '$lib/components/RecordConfirmation.svelte';
  import { t } from '$lib/i18n';
  import { listContactInsights, type ListContactInsight } from '$lib/api/contactInsights';
  import { contactStore } from '$lib/stores/contacts';
  import { uiStore } from '$lib/stores/ui';
  import type { Contact, ContactDuplicateCandidate, ContactLifecycle, ListContactsParams } from '$lib/api/contacts';
  import type { Column } from '$lib/components/DataTable.svelte';
  import { formatFullName, formatDate } from '$lib/utils/formatters';
  import { settingsStore } from '$lib/stores/settings';
  import {
    type ContactHealthState,
  } from '$lib/utils/contactWorkspace';
  import {
    listCustomFieldDefinitions,
    type CustomFieldDefinition,
  } from '$lib/api/customFields';
  import { navigateHash } from '$lib/utils/hashRouter';
  import {
    createSavedView,
    deleteSavedView,
    filtersMatch,
    listSavedViews,
    type ContactSavedViewFilters,
    type SavedView,
  } from '$lib/api/savedViews';
  import DataTable from '$lib/components/DataTable.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import ImportExport from '$lib/components/ImportExport.svelte';

  let { mode = 'contacts' }: { mode?: 'contacts' | 'leads' } = $props();
  const isLeadsMode = $derived(mode === 'leads');
  // Text searches are ranked by relevance in the database.
  const rankedSearch = $derived(!!contactStore.filters.search?.trim());

  // ── State ───────────────────────────────────────────────────────────────────

  let searchQuery = $state('');
  let typeFilter = $state<'' | 'person' | 'org'>('');
  let lifecycleFilter = $state<'' | ContactLifecycle>('');
  let ownerFilter = $state('');
  let showImportExport = $state(false);
  let filterTimer: ReturnType<typeof setTimeout> | undefined;
  let filterPending = $state(false);
  let customFieldDefinitions = $state<CustomFieldDefinition[]>([]);
  let selectedCustomFieldDefId = $state('');
  let customFieldQuery = $state('');
  let customFieldsLoading = $state(true);
  let selectedDuplicateKey = $state('');
  let duplicateSelect = $state<HTMLSelectElement>();
  let mergeDirection = $state<'suggested' | 'swapped'>('suggested');
  let savedViews = $state<SavedView[]>([]);
  let selectedViewId = $state('');
  let viewName = $state('');
  let viewsLoading = $state(true);
  let viewsSaving = $state(false);
  let viewsError = $state<string | null>(null);
  let insightPage = $state.raw<{ contacts: Contact[]; insights: Record<string, ListContactInsight> | null }>();
  let filterOptionsStarted = false;
  let duplicateCheckStarted = $state(false);
  const initialListRevision = contactStore.listRevision;
  const hasLoadedPage = $derived(contactStore.listRevision !== initialListRevision);
  const visibleInsights = $derived(insightPage?.contacts === contactStore.contacts ? insightPage : undefined);
  const insightsLoading = $derived(hasLoadedPage && contactStore.contacts.length > 0 && !visibleInsights);
  let initialLoadFailed = $state(false);

  const currentViewFilters = $derived(collectCurrentFilters());
  const selectedView = $derived(savedViews.find((view) => view.id === selectedViewId) ?? null);
  const canSaveView = $derived(viewName.trim().length > 0 && !viewsLoading && !viewsSaving);

  const selectedDuplicateCandidate = $derived(
    contactStore.duplicateCandidates.find((candidate) => duplicateCandidateKey(candidate) === selectedDuplicateKey)
      ?? contactStore.duplicateCandidates[0]
      ?? null,
  );
  const duplicateMergePreview = $derived(
    selectedDuplicateCandidate
      ? mergeDirection === 'swapped'
        ? {
            sourceId: selectedDuplicateCandidate.targetId,
            sourceLabel: selectedDuplicateCandidate.targetDisplayLabel,
            targetId: selectedDuplicateCandidate.sourceId,
            targetLabel: selectedDuplicateCandidate.sourceDisplayLabel,
          }
        : {
            sourceId: selectedDuplicateCandidate.sourceId,
            sourceLabel: selectedDuplicateCandidate.sourceDisplayLabel,
            targetId: selectedDuplicateCandidate.targetId,
            targetLabel: selectedDuplicateCandidate.targetDisplayLabel,
          }
      : null,
  );
  let duplicateConfirming = $state(false);
  const duplicateControlsDisabled = $derived(
    duplicateConfirming || contactStore.duplicateCandidatesLoading || contactStore.isMergingDuplicates,
  );

  $effect(() => {
    const candidates = contactStore.duplicateCandidates;
    if (candidates.length === 0) {
      selectedDuplicateKey = '';
      mergeDirection = 'suggested';
      return;
    }
    if (!candidates.some((candidate) => duplicateCandidateKey(candidate) === selectedDuplicateKey)) {
      selectedDuplicateKey = duplicateCandidateKey(candidates[0]);
      mergeDirection = 'suggested';
    }
  });

  function healthLabel(state: ContactHealthState | undefined): string {
    switch (state) {
      case 'overdue':
        return t('contacts.workspace.healthOverdue');
      case 'needsFollowUp':
        return t('contacts.workspace.healthNeedsFollowUp');
      case 'onTrack':
        return t('contacts.workspace.healthOnTrack');
      case 'nurture':
        return t('contacts.workspace.healthNurture');
      default:
        return t('common.loading');
    }
  }

  // ── Column definitions ─────────────────────────────────────────────────────

  const listedViews = $derived(
    isLeadsMode
      ? savedViews.filter((view) => view.filters.lifecycle === 'lead')
      : savedViews,
  );

  const columns = $derived<Column<Contact>[]>([
    {
      key: 'name',
      label: t('contacts.name'),
      sortable: true,
      render: (c) => formatFullName((c as Contact).firstName, (c as Contact).lastName),
    },
    {
      key: 'organization',
      label: t('contacts.organization'),
      sortable: true,
      render: (c) => (c as Contact).organization ?? '—',
    },
    {
      key: 'email',
      direction: 'ltr' as const,
      label: t('contacts.email'),
      render: (c) => (c as Contact).email ?? '—',
    },
    {
      key: 'phone',
      direction: 'ltr' as const,
      label: t('contacts.phone'),
      render: (c) => (c as Contact).phone ?? '—',
    },
    {
      key: 'type',
      label: t('contacts.type'),
      sortable: true,
      render: (c) => t(`contacts.${(c as Contact).type}`),
    },
    ...(isLeadsMode
      ? []
      : [{
          key: 'lifecycle',
          label: t('contacts.lifecycle'),
          sortable: true,
          render: (c: Contact) => c.type === 'person'
            ? t(`contacts.lifecycle${c.lifecycle === 'lead' ? 'Lead' : 'Customer'}`)
            : '—',
        }]),
    {
      key: 'owner',
      label: t('common.owner'),
      render: (c) => (c as Contact).owner?.trim() || '—',
    },
    {
      key: 'health',
      label: t('contacts.health'),
    },
    {
      key: 'nextFollowUp',
      label: t('contacts.nextFollowUp'),
    },
  ]);

  // ── Lifecycle ────────────────────────────────────────────────────────────────

  onMount(() => {
    contactStore.beginList();
    if (isLeadsMode) lifecycleFilter = 'lead';
    void applyFilters();
  });

  $effect.pre(() => {
    if (!hasLoadedPage || filterPending || contactStore.isLoading) return;
    const contacts = contactStore.contacts;
    // A successful refresh creates a new page even when all of its IDs match.
    if (contacts.length === 0 || untrack(() => visibleInsights)) return;
    let active = true;
    const isCurrent = () => active && !filterPending && !contactStore.isLoading
      && contactStore.contacts === contacts;
    void listContactInsights(contacts.map((contact) => contact.id), isCurrent).then((insights) => {
      if (isCurrent()) insightPage = { contacts, insights };
    }, (error) => {
      if (!isCurrent()) return;
      insightPage = { contacts, insights: null };
      console.error('[Contacts] Failed to load contact health:', error);
    });
    return () => { active = false; };
  });

  $effect(() => {
    if (filterPending || contactStore.isLoading || (!hasLoadedPage && !initialLoadFailed)) return;
    if (!filterOptionsStarted) {
      filterOptionsStarted = true;
      void loadCustomFieldDefinitions().catch((error) => {
        console.error('[Contacts] Failed to load custom field definitions:', error);
      });
      void loadSavedViews();
    }
    // Let visible-page reads finish before checking for duplicates across the workspace.
    if (isLeadsMode || duplicateCheckStarted || insightsLoading) return;
    duplicateCheckStarted = true;
    void contactStore.loadDuplicateCandidates().catch(() => undefined);
  });

  function toSavedType(type: '' | 'person' | 'org'): ContactSavedViewFilters['type'] {
    if (type === 'person') return 'person';
    if (type === 'org') return 'organization';
    return undefined;
  }

  function fromSavedType(type: ContactSavedViewFilters['type']): '' | 'person' | 'org' {
    if (type === 'person') return 'person';
    if (type === 'organization') return 'org';
    return '';
  }

  function contactListFilters(overrides: Partial<ListContactsParams> = {}): ListContactsParams {
    return {
      search: searchQuery.trim() || undefined,
      type: typeFilter || undefined,
      lifecycle: isLeadsMode ? 'lead' : lifecycleFilter || undefined,
      owner: ownerFilter.trim() || undefined,
      customFieldDefId: selectedCustomFieldDefId || undefined,
      customFieldQuery: customFieldQuery.trim() || undefined,
      page: 1,
      ...overrides,
    };
  }

  function collectCurrentFilters(): ContactSavedViewFilters {
    return {
      search: searchQuery.trim() || undefined,
      type: toSavedType(typeFilter),
      lifecycle: isLeadsMode ? 'lead' : lifecycleFilter || undefined,
      owner: ownerFilter.trim() || undefined,
      customFieldDefId: selectedCustomFieldDefId || undefined,
      customFieldQuery: customFieldQuery.trim() || undefined,
    };
  }

  async function loadSavedViews(): Promise<void> {
    viewsLoading = true;
    viewsError = null;
    try {
      savedViews = await listSavedViews('contact');
      if (selectedViewId && !savedViews.some((view) => view.id === selectedViewId)) {
        selectedViewId = '';
      }
    } catch (error) {
      viewsError = error instanceof Error ? error.message : t('savedViews.loadFailed');
    } finally {
      viewsLoading = false;
    }
  }

  async function applyView(view: SavedView): Promise<void> {
    selectedViewId = view.id;
    searchQuery = view.filters.search ?? '';
    typeFilter = fromSavedType(view.filters.type);
    lifecycleFilter = isLeadsMode ? 'lead' : view.filters.lifecycle ?? '';
    selectedCustomFieldDefId = view.filters.customFieldDefId ?? '';
    customFieldQuery = view.filters.customFieldQuery ?? '';
    ownerFilter = view.filters.owner ?? '';
    await applyFilters();
  }

  function syncSelectedView(): void {
    if (!selectedView || filtersMatch(selectedView.filters, currentViewFilters)) {
      return;
    }
    selectedViewId = '';
  }

  async function handleSaveView(): Promise<void> {
    const name = viewName.trim();
    if (!name) {
      return;
    }
    viewsSaving = true;
    viewsError = null;
    try {
      const view = await createSavedView('contact', name, collectCurrentFilters());
      savedViews = [...savedViews.filter((item) => item.id !== view.id), view]
        .sort((left, right) => left.name.localeCompare(right.name));
      selectedViewId = view.id;
      viewName = '';
    } catch (error) {
      viewsError = error instanceof Error ? error.message : t('savedViews.saveFailed');
    } finally {
      viewsSaving = false;
    }
  }

  async function handleDeleteView(): Promise<void> {
    if (!selectedView || viewsSaving) {
      return;
    }
    const viewId = selectedView.id;
    const viewName = selectedView.name;
    viewsSaving = true;
    viewsError = null;
    try {
      if (!await recordConfirmation.ask(t('savedViews.confirmDelete', { name: viewName })) || selectedViewId !== viewId) {
        return;
      }
      await deleteSavedView(viewId);
      savedViews = savedViews.filter((item) => item.id !== viewId);
      if (selectedViewId === viewId) selectedViewId = '';
    } catch (error) {
      viewsError = error instanceof Error ? error.message : t('savedViews.deleteFailed');
    } finally {
      viewsSaving = false;
    }
  }

  async function handleViewChange(event: Event): Promise<void> {
    const id = (event.target as HTMLSelectElement).value;
    if (!id) {
      selectedViewId = '';
      return;
    }
    const view = savedViews.find((item) => item.id === id);
    if (view) {
      await applyView(view);
    }
  }

  // ── Handlers ───────────────────────────────────────────────────────────────

  onDestroy(() => {
    clearTimeout(filterTimer);
    contactStore.invalidatePendingList();
  });

  // One list request always includes all three text fields. Coalesce typing
  // across fields and send clears and bulk replacements without a delay.
  function queueTextFilters(event: Event, previous: string, value: string) {
    if (previous.trim() === value.trim()) return;
    if (!value.trim() || (event as InputEvent).inputType === 'insertFromPaste' || Math.abs(value.length - previous.length) > 1) {
      void applyFilters();
    } else {
      clearTimeout(filterTimer);
      filterPending = true;
      contactStore.invalidatePendingList();
      filterTimer = setTimeout(applyFilters, 50);
    }
  }

  async function applyFilters(order?: Pick<ListContactsParams, 'sortBy' | 'sortDir'>) {
    clearTimeout(filterTimer);
    filterPending = false;
    try {
      const defaults = hasLoadedPage ? {} : { sortBy: 'name', sortDir: 'asc' } as const;
      await contactStore.setFilters(contactListFilters(order ?? defaults));
    } catch {
      // The store is shared with Leads. Its previous page may belong to another mode.
      if (!hasLoadedPage) {
        initialLoadFailed = true;
        return;
      }
      // Only a current request can reject. A superseded one is ignored by the store.
      const applied = contactStore.filters;
      searchQuery = applied.search ?? '';
      ownerFilter = applied.owner ?? '';
      typeFilter = applied.type ?? '';
      lifecycleFilter = isLeadsMode ? 'lead' : applied.lifecycle ?? '';
      selectedCustomFieldDefId = applied.customFieldDefId ?? '';
      customFieldQuery = applied.customFieldQuery ?? '';
    }
    syncSelectedView();
  }

  function handleSearchInput(e: Event) {
    const previous = searchQuery;
    searchQuery = (e.target as HTMLInputElement).value;
    queueTextFilters(e, previous, searchQuery);
  }

  async function handleTypeFilter(type: '' | 'person' | 'org') {
    typeFilter = type;
    await applyFilters();
  }

  async function handleLifecycleFilter(lifecycle: '' | ContactLifecycle) {
    lifecycleFilter = lifecycle;
    await applyFilters();
  }

  function handleOwnerFilterInput(e: Event) {
    const previous = ownerFilter;
    ownerFilter = (e.target as HTMLInputElement).value;
    queueTextFilters(e, previous, ownerFilter);
  }

  function handleSort(key: string, dir: 'asc' | 'desc') {
    if (key !== 'name' && key !== 'organization' && key !== 'type' && key !== 'lifecycle') return;
    void applyFilters({ sortBy: key, sortDir: dir });
  }

  function handleRowClick(row: unknown) {
    const contact = row as Contact;
    contactStore.selectContact(contact);
    // Navigate to detail view (hash routing)
    navigateHash(`/contacts/${contact.id}`);
  }

  async function loadCustomFieldDefinitions() {
    customFieldsLoading = true;
    try {
      customFieldDefinitions = await listCustomFieldDefinitions('contact');
    } finally {
      customFieldsLoading = false;
    }
  }

  function handleCustomFieldDefinitionChange(event: Event) {
    selectedCustomFieldDefId = (event.target as HTMLSelectElement).value;
    void applyFilters();
  }

  function handleCustomFieldQueryInput(event: Event) {
    const previous = customFieldQuery;
    customFieldQuery = (event.target as HTMLInputElement).value;
    queueTextFilters(event, previous, customFieldQuery);
  }

  async function clearCustomFieldFilter() {
    selectedCustomFieldDefId = '';
    customFieldQuery = '';
    await applyFilters();
  }

  function duplicateCandidateKey(candidate: ContactDuplicateCandidate): string {
    return [
      candidate.matchType,
      candidate.matchedValue,
      candidate.sourceId,
      candidate.targetId,
    ].join(':');
  }

  function duplicateCandidateLabel(candidate: ContactDuplicateCandidate): string {
    const matchLabel = candidate.matchType === 'email' ? t('contacts.email') : t('contacts.phone');
    return t('contacts.duplicatesCandidateOption', {
      source: candidate.sourceDisplayLabel,
      target: candidate.targetDisplayLabel,
      type: matchLabel,
      value: candidate.matchedValue,
    });
  }

  function handleDuplicateCandidateChange(event: Event) {
    selectedDuplicateKey = (event.target as HTMLSelectElement).value;
    mergeDirection = 'suggested';
  }

  async function refreshDuplicateCandidates() {
    await contactStore.loadDuplicateCandidates().catch(() => undefined);
  }

  async function changeDuplicatePage(direction: -1 | 1) {
    if (duplicateControlsDisabled) return;
    const offset = contactStore.duplicateOffset + direction * contactStore.duplicatePageSize;
    if (offset < 0 || offset >= contactStore.duplicateTotal) return;
    await contactStore.loadDuplicateCandidates(offset).catch(() => undefined);
    await tick();
    if (duplicateSelect?.isConnected) duplicateSelect.focus();
  }

  async function handleMergeDuplicateCandidate() {
    if (!duplicateMergePreview || duplicateControlsDisabled) {
      return;
    }
    const preview = { ...duplicateMergePreview };
    duplicateConfirming = true;
    try {
      const confirmed = await recordConfirmation.ask(t('contacts.duplicatesConfirmMerge', {
        source: preview.sourceLabel,
        target: preview.targetLabel,
      }));
      if (!confirmed || duplicateMergePreview?.sourceId !== preview.sourceId
        || duplicateMergePreview?.targetId !== preview.targetId) {
        return;
      }
      await contactStore.mergeDuplicateContacts(preview.sourceId, preview.targetId);
      mergeDirection = 'suggested';
    } finally {
      duplicateConfirming = false;
    }
  }

  let recordConfirmation: ReturnType<typeof RecordConfirmation>;
</script>

<RecordConfirmation bind:this={recordConfirmation} />

<div class="page-content contacts-page">
  <!-- Header -->
  <div class="page-header">
    <div>
      <h1 class="page-title">{isLeadsMode ? t('leads.title') : t('contacts.title')}</h1>
      {#if isLeadsMode}
        <p class="page-help">{t('leads.help')}</p>
      {/if}
    </div>
    <div class="toolbar">
      {#if isLeadsMode}
        <button
          class="btn btn-primary btn-sm"
          onclick={() => uiStore.openModal('addContact', { lifecycle: 'lead' })}
          type="button"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M6 1v10M1 6h10"/>
          </svg>
          {t('contacts.addLead')}
        </button>
      {:else}
        <button
          class="btn btn-primary btn-sm"
          onclick={() => uiStore.openModal('addContact')}
          type="button"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M6 1v10M1 6h10"/>
          </svg>
          {t('contacts.addContact')}
        </button>
        <button
          class="btn btn-secondary btn-sm"
          onclick={() => uiStore.openModal('addContact', { lifecycle: 'lead' })}
          type="button"
        >
          {t('contacts.addLead')}
        </button>
        <button
          class="btn btn-secondary btn-sm"
          onclick={() => showImportExport = true}
          type="button"
        >
          {t('common.import')} / {t('common.export')}
        </button>
        <button
          class="btn btn-secondary btn-sm"
          onclick={refreshDuplicateCandidates}
          type="button"
          disabled={duplicateControlsDisabled}
        >
          {contactStore.duplicateCandidatesLoading ? t('contacts.duplicatesChecking') : t('contacts.duplicatesCheck')}
        </button>
      {/if}
    </div>
  </div>

  <section class="saved-views" aria-labelledby="saved-views-heading">
    <div class="saved-views-copy">
      <h2 class="saved-views-title" id="saved-views-heading">{t('savedViews.title')}</h2>
      <p class="saved-views-help">{isLeadsMode ? t('savedViews.helpLeads') : t('savedViews.help')}</p>
    </div>
    <div class="saved-views-controls">
      <select
        class="input saved-views-select"
        value={selectedViewId}
        onchange={handleViewChange}
        aria-label={t('savedViews.selectLabel')}
        disabled={viewsLoading || viewsSaving}
      >
        <option value="">{t('savedViews.none')}</option>
        {#each listedViews as view (view.id)}
          <option value={view.id}>{view.name}</option>
        {/each}
      </select>
      <input
        class="input saved-views-name"
        type="text"
        bind:value={viewName}
        placeholder={t('savedViews.namePlaceholder')}
        aria-label={t('savedViews.nameLabel')}
        disabled={viewsSaving}
      />
      <button
        class="btn btn-secondary btn-sm"
        type="button"
        onclick={() => void handleSaveView()}
        disabled={!canSaveView}
      >
        {viewsSaving ? t('common.loading') : t('savedViews.save')}
      </button>
      <button
        class="btn btn-ghost btn-sm"
        type="button"
        onclick={() => void handleDeleteView()}
        disabled={!selectedView || viewsSaving}
      >
        {t('savedViews.delete')}
      </button>
    </div>
    {#if viewsError}
      <p class="saved-views-error" role="alert">{viewsError}</p>
    {/if}
  </section>

  <!-- Filters -->
  <div class="contacts-filters">
    <div class="search-wrap">
      <svg class="filter-search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
      </svg>
      <input
        class="input filter-search selectable"
        type="search"
        placeholder={isLeadsMode ? t('leads.search') : t('contacts.search')}
        value={searchQuery}
        oninput={handleSearchInput}
        aria-label={isLeadsMode ? t('leads.search') : t('contacts.search')}
      />
    </div>

    {#if !isLeadsMode}
      <div class="type-filters" role="group" aria-label={t('contacts.type')}>
        {#each [
          { value: '', label: t('common.all') },
          { value: 'person', label: t('contacts.person') },
          { value: 'org', label: t('contacts.org') },
        ] as option (option.value)}
          <button
            class="filter-chip"
            class:active={typeFilter === option.value}
            aria-pressed={typeFilter === option.value}
            onclick={() => handleTypeFilter(option.value as '' | 'person' | 'org')}
            type="button"
          >
            {option.label}
          </button>
        {/each}
      </div>

      <div class="type-filters" role="group" aria-label={t('contacts.lifecycle')}>
        {#each [
          { value: '', label: t('common.all') },
          { value: 'lead', label: t('contacts.filterLeads') },
          { value: 'customer', label: t('contacts.filterCustomers') },
        ] as option (option.value)}
          <button
            class="filter-chip"
            class:active={lifecycleFilter === option.value}
            aria-pressed={lifecycleFilter === option.value}
            onclick={() => handleLifecycleFilter(option.value as '' | ContactLifecycle)}
            type="button"
          >
            {option.label}
          </button>
        {/each}
      </div>
    {/if}

    <div class="search-wrap owner-filter-wrap">
      <input
        class="input filter-search selectable"
        type="search"
        placeholder={t('common.filterOwner')}
        value={ownerFilter}
        oninput={handleOwnerFilterInput}
        aria-label={t('common.filterOwner')}
      />
    </div>

    <div class="custom-field-filter" role="group" aria-label={t('common.customFieldFilter')}>
      <select
        class="input custom-field-select"
        value={selectedCustomFieldDefId}
        onchange={handleCustomFieldDefinitionChange}
        aria-label={t('common.customField')}
      >
        <option value="">
          {customFieldsLoading ? t('common.loading') : t('common.selectCustomField')}
        </option>
        {#each customFieldDefinitions as definition (definition.id)}
          <option value={definition.id}>{definition.field_name}</option>
        {/each}
      </select>
      <input
        class="input custom-field-input selectable"
        type="search"
        value={customFieldQuery}
        oninput={handleCustomFieldQueryInput}
        placeholder={t('common.filterValue')}
        aria-label={t('common.filterValue')}
        disabled={!selectedCustomFieldDefId}
      />
      <button
        class="btn btn-ghost btn-sm"
        type="button"
        onclick={clearCustomFieldFilter}
        disabled={!selectedCustomFieldDefId && !customFieldQuery}
      >
        {t('common.clear')}
      </button>
    </div>
  </div>

  {#if !isLeadsMode && duplicateCheckStarted && (contactStore.duplicateCandidatesLoading || contactStore.duplicateCandidatesError || contactStore.duplicateCandidates.length > 0)}
    <section class="duplicate-warning" aria-live="polite">
      {#if contactStore.duplicateCandidatesLoading}
        <div class="duplicate-status">
          <span class="duplicate-dot" aria-hidden="true"></span>
          {t('contacts.duplicatesChecking')}
        </div>
      {:else if contactStore.duplicateCandidatesError}
        <div class="duplicate-status duplicate-error">
          <strong>{t('contacts.duplicatesCheckFailed')}</strong>
          <span>{contactStore.duplicateCandidatesError}</span>
          <button
            class="btn btn-secondary btn-sm"
            type="button"
            onclick={refreshDuplicateCandidates}
            disabled={duplicateControlsDisabled}
          >
            {t('contacts.duplicatesRetry')}
          </button>
        </div>
      {:else if selectedDuplicateCandidate && duplicateMergePreview}
        <div class="duplicate-summary">
          <div>
            <h2>{t('contacts.duplicatesFound', { count: contactStore.duplicateTotal })}</h2>
            <p>{selectedDuplicateCandidate.reason}</p>
          </div>
          <span class="duplicate-match">
            {selectedDuplicateCandidate.matchType === 'email' ? t('contacts.email') : t('contacts.phone')}: <bdi dir="ltr">{selectedDuplicateCandidate.matchedValue}</bdi>
          </span>
        </div>

        <div class="duplicate-controls">
          <label class="duplicate-select-label" for="duplicate-candidate-select">
            {t('contacts.duplicatesReviewLabel')}
          </label>
          <select
            bind:this={duplicateSelect}
            id="duplicate-candidate-select"
            class="input duplicate-select"
            value={selectedDuplicateKey}
            onchange={handleDuplicateCandidateChange}
            disabled={duplicateControlsDisabled}
          >
            {#each contactStore.duplicateCandidates as candidate (duplicateCandidateKey(candidate))}
              <option value={duplicateCandidateKey(candidate)}>
                {duplicateCandidateLabel(candidate)}
              </option>
            {/each}
          </select>
        </div>

        {#if contactStore.duplicateTotal > contactStore.duplicatePageSize}
          <div class="duplicate-pages" role="group" aria-label={t('contacts.duplicatesReviewLabel')}>
            <button type="button" class="btn btn-ghost btn-sm"
              disabled={duplicateControlsDisabled || contactStore.duplicateOffset === 0}
              onclick={() => changeDuplicatePage(-1)}>
              {t('common.previous')}
            </button>
            <span dir="ltr">
              {contactStore.duplicateOffset + 1}–{contactStore.duplicateOffset + contactStore.duplicateCandidates.length} / {contactStore.duplicateTotal}
            </span>
            <button type="button" class="btn btn-ghost btn-sm"
              disabled={duplicateControlsDisabled || contactStore.duplicateOffset + contactStore.duplicatePageSize >= contactStore.duplicateTotal}
              onclick={() => changeDuplicatePage(1)}>
              {t('common.next')}
            </button>
          </div>
        {/if}

        <div class="duplicate-merge-preview">
          <div>
            <span class="preview-label">{t('contacts.duplicatesSource')}</span>
            <strong>{duplicateMergePreview.sourceLabel}</strong>
          </div>
          <div>
            <span class="preview-label">{t('contacts.duplicatesTarget')}</span>
            <strong>{duplicateMergePreview.targetLabel}</strong>
          </div>
          <button
            class="btn btn-ghost btn-sm"
            type="button"
            onclick={() => mergeDirection = mergeDirection === 'suggested' ? 'swapped' : 'suggested'}
            disabled={duplicateControlsDisabled}
          >
            {t('contacts.duplicatesSwap')}
          </button>
        </div>

        <p class="duplicate-explanation">{t('contacts.duplicatesExplanation')}</p>

        <div class="duplicate-actions">
          <button
            class="btn btn-primary btn-sm"
            type="button"
            onclick={handleMergeDuplicateCandidate}
            disabled={duplicateControlsDisabled}
          >
            {contactStore.isMergingDuplicates ? t('contacts.duplicatesMerging') : t('contacts.duplicatesMergeAction')}
          </button>
        </div>
      {/if}
    </section>
  {/if}

  <!-- Table -->
  <div class="contacts-table card">
    {#snippet healthCell(row: unknown)}
      {@const contact = row as Contact}
      {@const insight = visibleInsights?.insights?.[contact.id]}
      <span class="health-badge health-{insight?.health.tone ?? 'neutral'}">
        {visibleInsights?.insights === null ? t('deals.guidance.unavailable') : healthLabel(insight?.health.state)}
      </span>
    {/snippet}

    {#snippet nextFollowUpCell(row: unknown)}
      {@const contact = row as Contact}
      {@const insight = visibleInsights?.insights?.[contact.id]}
      {#if visibleInsights?.insights === null}
        {t('deals.guidance.unavailable')}
      {:else if insightsLoading}
        {t('common.loading')}
      {:else if insight?.nextActivity}
        <div class="next-follow-up">
          <span>{insight.nextActivity.subject}</span>
          <small>
            {insight.nextActivity.dueDate
              ? formatDate(insight.nextActivity.dueDate, settingsStore.dateFormat as 'MMM D, YYYY')
              : t('contacts.workspace.noDueDate')}
          </small>
        </div>
      {:else}
        {t('contacts.workspace.noneScheduled')}
      {/if}
    {/snippet}

    {#if !hasLoadedPage && initialLoadFailed && !filterPending && !contactStore.isLoading}
      <EmptyState
        icon="contacts"
        title={t('errors.loadNamed', { name: t('entities.contact') })}
        actionLabel={t('common.retry')}
        onaction={() => void applyFilters()}
      />
    {:else}
      <DataTable
        label={isLeadsMode ? t('leads.title') : t('contacts.title')}
        columns={columns.map((column) => {
          if (column.key === 'health') {
            return { ...column, cell: healthCell };
          }
          if (column.key === 'nextFollowUp') {
            return { ...column, cell: nextFollowUpCell };
          }
          return column;
        }) as Column[]}
        rows={hasLoadedPage ? contactStore.contacts : []}
        sortKey={rankedSearch ? undefined : contactStore.filters.sortBy}
        sortDir={contactStore.filters.sortDir}
        onsort={rankedSearch ? undefined : handleSort}
        loading={!hasLoadedPage || filterPending || contactStore.isLoading}
        keepRowsOnLoad={hasLoadedPage}
        total={hasLoadedPage ? contactStore.total : 0}
        page={contactStore.page}
        pageSize={contactStore.pageSize}
        emptyTitle={isLeadsMode ? t('leads.noLeads') : t('contacts.noContacts')}
        emptyDescription={isLeadsMode ? t('leads.noLeadsDesc') : t('contacts.noContactsDesc')}
        emptyIcon="contacts"
        emptyActionLabel={isLeadsMode ? t('contacts.addLead') : t('contacts.addContact')}
        onemptyaction={() => uiStore.openModal('addContact', isLeadsMode ? { lifecycle: 'lead' } : undefined)}
        onrowclick={handleRowClick}
        onnextpage={() => void contactStore.nextPage().catch(() => undefined)}
        onprevpage={() => void contactStore.prevPage().catch(() => undefined)}
      />
    {/if}
  </div>
</div>

<!-- Import/Export Modal -->
<ImportExport bind:open={showImportExport} />

<style>
  .contacts-page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    height: 100%;
  }

  .page-help {
    margin: var(--space-1) 0 0;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    align-items: center;
  }

  .saved-views,
  .saved-views-copy,
  .saved-views-controls {
    display: flex;
    gap: var(--space-3);
    align-items: center;
    flex-wrap: wrap;
  }

  .saved-views {
    justify-content: space-between;
  }

  .saved-views-title {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
  }

  .saved-views-help,
  .saved-views-error {
    margin: 0;
    color: var(--text-secondary);
    font-size: var(--text-xs);
  }

  .saved-views-error {
    color: var(--text-danger);
    width: 100%;
  }

  .saved-views-select,
  .saved-views-name {
    min-width: 160px;
  }

  .health-badge {
    display: inline-flex;
    padding: var(--space-1) var(--space-3);
    border: var(--border-width) solid var(--border-default);
    border-radius: 9999px;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    white-space: nowrap;
  }

  .health-neutral {
    color: var(--text-secondary);
    background-color: var(--surface-raised);
  }

  .next-follow-up {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 140px;
  }

  .next-follow-up small {
    color: var(--text-secondary);
    font-size: var(--text-xs);
  }

  .contacts-filters {
    display: flex;
    gap: var(--space-4);
    align-items: center;
    flex-wrap: wrap;
  }

  .search-wrap {
    position: relative;
    flex: 1;
    min-width: 200px;
    max-width: 360px;
  }

  .filter-search-icon {
    position: absolute;
    inset-inline-start: var(--space-4);
    top: 50%;
    transform: translateY(-50%);
    color: var(--icon-muted);
    pointer-events: none;
  }

  .filter-search {
    padding-inline-start: var(--space-10);
    height: 34px;
  }

  .filter-search::-webkit-search-cancel-button {
    display: none;
  }

  .type-filters {
    display: flex;
    gap: var(--space-2);
  }

  .custom-field-filter {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .custom-field-filter > .input {
    flex: 1 1 12rem;
  }

  .custom-field-select {
    min-width: 180px;
    height: 34px;
  }

  .custom-field-input {
    min-width: 200px;
    max-width: 320px;
    height: 34px;
  }

  .duplicate-warning {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-warning-500);
    border-radius: var(--border-radius-lg);
    background: var(--color-warning-50);
  }

  .duplicate-status {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    color: var(--text-secondary);
    font-size: var(--text-sm);
  }

  .duplicate-error {
    color: var(--text-danger);
    flex-wrap: wrap;
  }

  .duplicate-dot {
    width: 8px;
    height: 8px;
    border-radius: 9999px;
    background: var(--color-warning-500);
  }

  .duplicate-summary {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: var(--space-4);
  }

  .duplicate-summary h2 {
    margin: 0 0 var(--space-1);
    font-size: var(--text-base);
    line-height: 1.4;
  }

  .duplicate-summary p,
  .duplicate-explanation {
    margin: 0;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    line-height: 1.5;
  }

  .duplicate-match {
    flex-shrink: 0;
    padding: var(--space-1) var(--space-3);
    border: var(--border-width) solid var(--border-default);
    border-radius: 9999px;
    background: var(--surface-card);
    color: var(--text-secondary);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .duplicate-controls {
    display: grid;
    grid-template-columns: minmax(140px, max-content) minmax(240px, 1fr);
    align-items: center;
    gap: var(--space-3);
  }

  .duplicate-select-label,
  .preview-label {
    color: var(--text-secondary);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    text-transform: uppercase;
  }

  .duplicate-select {
    min-width: 0;
    height: 34px;
  }

  .duplicate-pages {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
  }

  .duplicate-merge-preview {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--space-3);
  }

  .duplicate-merge-preview > div {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
  }

  .duplicate-merge-preview strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .duplicate-actions {
    display: flex;
    justify-content: flex-end;
  }

  .filter-chip {
    padding: var(--space-2) var(--space-4);
    border-radius: 9999px;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
    background-color: transparent;
    border: var(--border-width) solid var(--border-default);
    cursor: pointer;
    transition: background-color var(--duration-fast) var(--ease-out),
                color var(--duration-fast) var(--ease-out),
                border-color var(--duration-fast) var(--ease-out);
  }

  .filter-chip.active {
    background-color: var(--surface-active);
    color: var(--text-accent);
    border-color: var(--color-primary-200);
  }

  .contacts-table {
    /* Repainting a blurred card shadow can stall WebKit between search keystrokes. */
    box-shadow: none;
    flex: 1;
    min-height: 12rem;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }

  @media (max-width: 760px) {
    .duplicate-summary,
    .duplicate-merge-preview {
      grid-template-columns: 1fr;
    }

    .duplicate-summary {
      display: grid;
    }

    .duplicate-controls {
      grid-template-columns: 1fr;
    }

    .duplicate-actions {
      justify-content: stretch;
    }

    .duplicate-actions .btn {
      width: 100%;
    }
  }
</style>
