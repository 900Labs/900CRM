<script lang="ts">
  /**
   * Pipeline.svelte — Kanban pipeline board for 900CRM.
   *
   * Renders virtualized deal lists grouped by pipeline stage. Each column
   * shows deal count and total value, with an Add Deal button for that stage.
   *
   * Drag-and-drop uses the native HTML5 drag API on this board.
   * Stage moves call dealStore.moveDealStage() with optimistic updates.
   */

  import RecordConfirmation from '$lib/components/RecordConfirmation.svelte';
  import { t } from '$lib/i18n';
  import { onDestroy, tick, untrack } from 'svelte';
  import { dealStore } from '$lib/stores/deals';
  import { activityStore } from '$lib/stores/activities';
  import { uiStore } from '$lib/stores/ui';
  import { settingsStore } from '$lib/stores/settings';
  import { listActivitiesForDeals, type Activity } from '$lib/api/activities';
  import type { Contact } from '$lib/api/contacts';
  import { DEAL_STAGES, type Deal, type DealStage } from '$lib/api/deals';
  import VirtualList from '$lib/components/VirtualList.svelte';
  import type { Organization } from '$lib/api/organizations';
  import {
    groupActivitiesByDeal,
    loadActivityLinkIndex,
    relationshipLabelsByActivityId,
    sortActivitiesForDetailTimeline,
    type ActivityLinkIndex,
    type ActivityRelationshipLabels,
  } from '$lib/utils/activityRelationships';
  import {
    listCustomFieldDefinitions,
    listCustomFieldValuesForEntityType,
    type CustomFieldDefinition,
    type EntityTypeCustomFieldValue,
  } from '$lib/api/customFields';
  import { formatCurrency, formatPercent } from '$lib/utils/formatters';
  import {
    contactDisplayName,
    loadDealRelationshipLookups,
  } from '$lib/utils/dealRelationships';
  import {
    derivePipelineGuidance,
    sortDealsByNextActivity,
    type PipelineGuidance,
    type PipelineGuidanceTone,
  } from '$lib/utils/pipelineGuidance';
  import {
    buildDealStageFollowUpSuggestion,
    type DealStageFollowUpSuggestion,
  } from '$lib/utils/localAutomation';
  import {
    buildPipelineForecastMetrics,
    type StageForecastMetric,
    type StageFocus,
  } from '$lib/utils/pipelineMetrics';
  import { isLeavingDropTarget, pipelineDropKind } from '$lib/utils/pipelineDrag';
  import DealCard from '$lib/components/DealCard.svelte';
  import DealDetailDrawer from '$lib/components/DealDetailDrawer.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import { navigateHash } from '$lib/utils/hashRouter';
  import {
    createSavedView,
    deleteSavedView,
    filtersMatch,
    listSavedViews,
    type ContactSavedViewFilters,
    type SavedView,
  } from '$lib/api/savedViews';

  let { dealId = null }: { dealId?: string | null } = $props();

  // ── State ────────────────────────────────────────────────────────────────────

  /** ID of the deal being dragged. */
  let draggingId = $state<string | null>(null);

  /** Stage the dragged deal started in. */
  let draggingFromStage = $state<DealStage | null>(null);

  /** Stage column currently being dragged over. */
  let dragOverStage = $state<DealStage | null>(null);
  let moveAnnouncement = $state('');
  let customFieldDefinitions = $state<CustomFieldDefinition[]>([]);
  let selectedCustomFieldDefId = $state('');
  let customFieldQuery = $state('');
  let customFieldsLoading = $state(true);
  let customFieldValuesLoading = $state(false);
  let customFieldFilterError = $state<string | null>(null);
  let customFieldValueIndex = $state.raw<Record<string, Record<string, string>>>({});
  let customFieldValuesLoaded = false;
  let customFieldValuesRequest: Promise<void> | null = null;
  let customFieldValuesGeneration = 0;
  let lastCustomFieldBoard: typeof dealStore.dealsByStage | null = null;
  let lastCustomFieldModal: typeof uiStore.activeModal = null;
  let relationshipContacts = $state.raw<Contact[]>([]);
  let relationshipOrganizations = $state.raw<Organization[]>([]);
  let allActivities = $state.raw<Activity[]>([]);
  let activityLinkIndex = $state.raw<ActivityLinkIndex>({});
  let activityContextRequest = 0;
  let activityContextReady = $state(false);
  let activityContextError = $state<string | null>(null);
  let dealActivitiesLoading = $state(false);
  let drawerReturnList: HTMLElement | null = null;
  let lastActivityRefreshVersion = $state(-1);
  let stageFollowUpSuggestion = $state<DealStageFollowUpSuggestion | null>(null);
  let pipelineBootstrapped = false;
  let pipelineBootstrapComplete = $state(false);
  let suppressNextCardClick = false;
  let searchQuery = $state('');
  let ownerFilter = $state('');
  let appliedSearch = $state('');
  let appliedOwner = $state('');
  let appliedCustomFieldQuery = $state('');
  let filterFrame: number | undefined;
  let sortOrder = $state<'default' | 'nextActivity'>('default');
  let attentionFilter = $state<'' | 'needsFollowUp' | 'stale' | 'overdue'>('');
  let savedViews = $state<SavedView[]>([]);
  let selectedViewId = $state('');
  let viewName = $state('');
  let viewsLoading = $state(false);
  let viewsSaving = $state(false);
  let viewsError = $state<string | null>(null);

  function cancelTextFilters() {
    if (filterFrame !== undefined) cancelAnimationFrame(filterFrame);
    filterFrame = undefined;
  }

  function applyTextFilters() {
    cancelTextFilters();
    appliedSearch = searchQuery;
    appliedOwner = ownerFilter;
    appliedCustomFieldQuery = customFieldQuery;
    if (selectedCustomFieldDefId && appliedCustomFieldQuery.trim()) {
      return ensureCustomFieldValueIndex();
    }
  }

  function updateTextFilters(previous: string, value: string, event: Event) {
    // Multiple keystrokes can arrive before the next paint on a slow board.
    // Read the latest text once per frame without delaying bulk changes.
    if (!value || (event as InputEvent).inputType === 'insertFromPaste' || Math.abs(value.length - previous.length) > 1) {
      void applyTextFilters();
    } else {
      filterFrame ??= requestAnimationFrame(() => { void applyTextFilters(); });
    }
  }

  onDestroy(cancelTextFilters);

  // ── Lifecycle ────────────────────────────────────────────────────────────────

  $effect(() => {
    if (pipelineBootstrapped) {
      return;
    }

    pipelineBootstrapped = true;
    void loadBoard();
    void ensureRelationshipLookups();
    void loadCustomFieldDefinitions();
    void loadSavedViews();
  });

  async function loadBoard() {
    try {
      await dealStore.loadPipelineBoard();
      lastActivityRefreshVersion = activityStore.relationshipRefreshVersion;
      pipelineBootstrapComplete = true;
      await loadPipelineActivityContext();
    } catch (error) {
      console.error('[Pipeline] Failed to load the board:', error);
    }
  }

  $effect(() => {
    if (!pipelineBootstrapComplete) {
      return;
    }

    const version = activityStore.relationshipRefreshVersion;
    if (lastActivityRefreshVersion === version) {
      return;
    }

    lastActivityRefreshVersion = version;
    if (version > 0) {
      untrack(() => void loadPipelineActivityContext());
    }
  });

  $effect(() => {
    const board = dealStore.dealsByStage;
    const modal = uiStore.activeModal;
    const dealModalClosed = (lastCustomFieldModal === 'addDeal' || lastCustomFieldModal === 'editDeal') && modal === null;
    const invalidated = lastCustomFieldBoard !== board || dealModalClosed;
    lastCustomFieldBoard = board;
    lastCustomFieldModal = modal;
    if (invalidated) {
      customFieldValuesGeneration += 1;
      customFieldValuesLoaded = false;
      customFieldValuesRequest = null;
      customFieldValuesLoading = false;
      untrack(() => {
        if (modal !== 'addDeal' && modal !== 'editDeal' && selectedCustomFieldDefId && customFieldQuery.trim()) {
          void ensureCustomFieldValueIndex();
        }
      });
    }
  });

  // ── Drag & drop handlers ────────────────────────────────────────────────────

  function handleDragStart(dealId: string, stage: DealStage, event?: DragEvent) {
    draggingId = dealId;
    draggingFromStage = stage;
    if (event?.dataTransfer) {
      event.dataTransfer.setData('text/plain', dealId);
      event.dataTransfer.effectAllowed = 'move';
    }
  }

  function handleDragEnd() {
    draggingId = null;
    draggingFromStage = null;
    dragOverStage = null;
    setTimeout(() => {
      suppressNextCardClick = false;
    }, 0);
  }

  function handleDragOver(event: DragEvent, stage: DealStage) {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = draggingFromStage === stage ? 'none' : 'move';
    }
    dragOverStage = stage;
  }

  function handleDragLeave(event: DragEvent) {
    if (isLeavingDropTarget(event)) {
      dragOverStage = null;
    }
  }

  async function handleDrop(event: DragEvent, toStage: DealStage) {
    event.preventDefault();
    const fromStage = draggingFromStage;
    const id = draggingId ?? event.dataTransfer?.getData('text/plain')?.trim() ?? '';
    dragOverStage = null;
    draggingId = null;
    draggingFromStage = null;
    if (!id || !fromStage || fromStage === toStage) {
      return;
    }

    suppressNextCardClick = true;
    setTimeout(() => {
      suppressNextCardClick = false;
    }, 0);

    const movingDeal = dealsById.get(id);
    if (!movingDeal) return;

    await dealStore.moveDealStage(id, toStage);

    const announcement = t('deals.board.moved', {
      deal: movingDeal.name,
      stage: t(`deals.stages.${toStage}`),
    });
    moveAnnouncement = announcement;
    uiStore.toastSuccess(announcement);

    const suggestion = buildDealStageFollowUpSuggestion({
      deal: { ...movingDeal, stage: toStage },
      activities: dealActivitiesById.get(id) ?? [],
      fromStage,
      toStage,
      activityContextReady,
      activityContextError: Boolean(activityContextError),
    });

    if (suggestion) {
      stageFollowUpSuggestion = suggestion;
    } else if (stageFollowUpSuggestion?.dealId === id) {
      stageFollowUpSuggestion = null;
    }
  }

  // ── Add deal ─────────────────────────────────────────────────────────────────

  /**
   * Open the add deal modal pre-selecting a stage.
   * The modal is responsible for reading uiStore.modalContext.stage.
   */
  function openAddDeal(stage: DealStage) {
    uiStore.openModal('addDeal', { stage });
  }

  function handleBoardKeydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    const board = event.currentTarget;
    const target = event.target;
    if (!(board instanceof HTMLElement) || !(target instanceof HTMLElement)) return;
    const column = target.closest('.kanban-column');
    if (!column || !target.matches('.btn-add-deal, .virtual-list, .deal-card')) return;

    const rtl = getComputedStyle(board).direction === 'rtl';
    const next = rtl ? event.key === 'ArrowLeft' : event.key === 'ArrowRight';
    const adjacent = next ? column.nextElementSibling : column.previousElementSibling;
    const button = adjacent?.querySelector<HTMLButtonElement>('.btn-add-deal');
    event.preventDefault();
    if (adjacent && button) {
      button.focus({ preventScroll: true });
      adjacent.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  async function ensureRelationshipLookups() {
    try {
      const lookups = await loadDealRelationshipLookups();
      relationshipContacts = lookups.contacts;
      relationshipOrganizations = lookups.organizations;
    } catch (err) {
      console.error('[Pipeline] Failed to load deal relationship lookups:', err);
      uiStore.toastError(t('errors.loadRelationships', { name: t('entities.deal') }));
    }
  }

  async function loadPipelineActivityContext() {
    const request = ++activityContextRequest;
    dealActivitiesLoading = true;
    activityContextReady = false;
    activityContextError = null;
    try {
      const activities = await listActivitiesForDeals(allDeals.map((deal) => deal.id));
      if (request !== activityContextRequest) return;
      const linkIndex = await loadActivityLinkIndex(activities.map((activity) => activity.id));
      if (request !== activityContextRequest) return;

      allActivities = activities;
      activityLinkIndex = linkIndex;
      activityContextReady = true;

    } catch (err) {
      if (request !== activityContextRequest) return;
      console.error('[Pipeline] Failed to load deal activity context:', err);
      activityContextError = t('deals.guidance.activityContextFailed');
      uiStore.toastError(activityContextError);
    } finally {
      if (request === activityContextRequest) dealActivitiesLoading = false;
    }
  }

  async function loadCustomFieldDefinitions() {
    customFieldsLoading = true;
    try {
      customFieldDefinitions = await listCustomFieldDefinitions('deal');
    } catch (error) {
      console.error('[Pipeline] Failed to load custom-field definitions:', error);
    } finally {
      customFieldsLoading = false;
    }
  }

  function ensureCustomFieldValueIndex(): Promise<void> | undefined {
    if (customFieldValuesLoaded || customFieldValuesRequest) {
      return customFieldValuesRequest ?? undefined;
    }
    const generation = customFieldValuesGeneration;
    customFieldValuesLoading = true;
    customFieldFilterError = null;
    customFieldValuesRequest = listCustomFieldValuesForEntityType('deal').then((values) => {
      if (generation !== customFieldValuesGeneration) return;
      customFieldValueIndex = indexCustomFieldValues(values);
      customFieldValuesLoaded = true;
    }).catch((error: unknown) => {
      if (generation !== customFieldValuesGeneration) return;
      customFieldFilterError = t('common.filterLoadFailed');
      console.error('[Pipeline] Failed to load custom-field filter values:', error);
    }).finally(() => {
      if (generation !== customFieldValuesGeneration) return;
      customFieldValuesRequest = null;
      customFieldValuesLoading = false;
    });
    return customFieldValuesRequest;
  }

  function indexCustomFieldValues(values: EntityTypeCustomFieldValue[]): Record<string, Record<string, string>> {
    const index: Record<string, Record<string, string>> = {};
    for (const value of values) {
      if (!index[value.field_def_id]) {
        index[value.field_def_id] = {};
      }
      index[value.field_def_id][value.entity_id] = value.value.toLowerCase();
    }
    return index;
  }

  async function handleCustomFieldDefinitionChange(event: Event) {
    selectedCustomFieldDefId = (event.target as HTMLSelectElement).value;
    await applyTextFilters();
    syncSelectedView();
  }

  function handleCustomFieldQueryInput(event: Event) {
    const previous = customFieldQuery;
    customFieldQuery = (event.target as HTMLInputElement).value;
    updateTextFilters(previous, customFieldQuery, event);
    syncSelectedView();
  }

  function clearCustomFieldFilter() {
    selectedCustomFieldDefId = '';
    customFieldQuery = '';
    applyTextFilters();
    syncSelectedView();
  }

  function collectCurrentFilters(): ContactSavedViewFilters {
    return {
      search: searchQuery.trim() || undefined,
      owner: ownerFilter.trim() || undefined,
      customFieldDefId: selectedCustomFieldDefId || undefined,
      customFieldQuery: customFieldQuery.trim() || undefined,
      attention: attentionFilter || undefined,
    };
  }

  const currentViewFilters = $derived(collectCurrentFilters());
  const selectedView = $derived(savedViews.find((view) => view.id === selectedViewId) ?? null);
  const canSaveView = $derived(viewName.trim().length > 0 && !viewsSaving);

  async function loadSavedViews(): Promise<void> {
    viewsLoading = true;
    viewsError = null;
    try {
      savedViews = await listSavedViews('deal');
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
    ownerFilter = view.filters.owner ?? '';
    selectedCustomFieldDefId = view.filters.customFieldDefId ?? '';
    customFieldQuery = view.filters.customFieldQuery ?? '';
    attentionFilter = view.filters.attention ?? '';
    await applyTextFilters();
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
      const view = await createSavedView('deal', name, collectCurrentFilters());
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

  function handleViewChange(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    if (!id) {
      selectedViewId = '';
      return;
    }
    const view = savedViews.find((item) => item.id === id);
    if (view) {
      void applyView(view);
    }
  }

  function handleSearchInput(event: Event): void {
    const previous = searchQuery;
    searchQuery = (event.target as HTMLInputElement).value;
    updateTextFilters(previous, searchQuery, event);
    syncSelectedView();
  }

  function handleOwnerFilterInput(event: Event): void {
    const previous = ownerFilter;
    ownerFilter = (event.target as HTMLInputElement).value;
    updateTextFilters(previous, ownerFilter, event);
    syncSelectedView();
  }

  function handleAttentionFilter(next: '' | 'needsFollowUp' | 'stale' | 'overdue'): void {
    attentionFilter = next;
    syncSelectedView();
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  const allDeals = $derived.by(() =>
    DEAL_STAGES.flatMap((stage) => dealStore.dealsByStage[stage] ?? [])
  );

  const dealsById = $derived(new Map(allDeals.map((deal) => [deal.id, deal])));
  const selectedDeal = $derived(pipelineBootstrapComplete && dealId ? dealsById.get(dealId) ?? null : null);
  const contactNamesById = $derived(new Map(relationshipContacts.map((contact) => [contact.id, contactDisplayName(contact)])));
  const organizationNamesById = $derived(new Map(relationshipOrganizations.map((organization) => [organization.id, organization.name.trim()])));
  const dealSearchTextById = $derived(new Map(allDeals.map((deal) => [deal.id, {
    name: deal.name.toLowerCase(),
    owner: deal.owner?.trim().toLowerCase() ?? '',
  }])));

  function relationshipsForDeal(deal: Deal) {
    return {
      primaryContactName: (deal.contactId ? contactNamesById.get(deal.contactId) : undefined) ?? deal.contactName,
      organizationName: (deal.organizationId ? organizationNamesById.get(deal.organizationId) : undefined) || null,
    };
  }

  $effect(() => {
    if (!pipelineBootstrapComplete) return;
    dealStore.selectDeal(selectedDeal);
    if (!selectedDeal) restoreDrawerFocus();
  });

  const dealActivitiesById = $derived(groupActivitiesByDeal(allActivities, activityLinkIndex));

  const selectedDealActivities = $derived.by(() =>
    selectedDeal && activityContextReady
      ? sortActivitiesForDetailTimeline(dealActivitiesById.get(selectedDeal.id) ?? [])
      : []
  );

  const selectedDealRelationshipLabels = $derived.by<Record<string, ActivityRelationshipLabels>>(() =>
    relationshipLabelsByActivityId(selectedDealActivities, activityLinkIndex, {
      contacts: relationshipContacts,
      organizations: relationshipOrganizations,
      deals: allDeals,
    })
  );

  const selectedDealRelationshipNames = $derived(
    selectedDeal ? relationshipsForDeal(selectedDeal) : { primaryContactName: null, organizationName: null }
  );

  const guidanceByDealId = $derived.by<Record<string, PipelineGuidance>>(() => {
    if (!activityContextReady || activityContextError) return {};

    const now = new Date();
    return Object.fromEntries(allDeals.map((deal) => [
      deal.id,
      derivePipelineGuidance({ deal, activities: dealActivitiesById.get(deal.id) ?? [], now }),
    ]));
  });

  const normalizedSearch = $derived(appliedSearch.trim().toLowerCase());
  const normalizedOwner = $derived(appliedOwner.trim().toLowerCase());
  const normalizedCustomFieldQuery = $derived(appliedCustomFieldQuery.trim().toLowerCase());
  const sortByActivity = $derived(sortOrder === 'nextActivity' && activityContextReady);
  const cardFilterKey = $derived(JSON.stringify([
    normalizedSearch, normalizedOwner, selectedCustomFieldDefId, normalizedCustomFieldQuery, attentionFilter, sortOrder,
  ]));

  let previousFilteredColumns: { stage: DealStage; deals: Deal[] }[] = [];
  const filteredColumns = $derived.by(() => {
    const effectiveAttention = activityContextReady && !activityContextError ? attentionFilter : '';
    const textIndex = normalizedSearch || normalizedOwner ? dealSearchTextById : null;
    const fieldValues = normalizedCustomFieldQuery && selectedCustomFieldDefId
      && !customFieldValuesLoading && !customFieldFilterError
      ? customFieldValueIndex[selectedCustomFieldDefId] ?? {}
      : null;
    const hasFilters = textIndex || fieldValues || effectiveAttention;
    const nextColumns = DEAL_STAGES.map((stage, stageIndex) => {
      const stageDeals = dealStore.dealsByStage[stage] ?? [];
      const deals = hasFilters
        ? stageDeals.filter((deal) => {
          const text = textIndex?.get(deal.id);
          return (!normalizedSearch || text?.name.includes(normalizedSearch))
            && (!normalizedOwner || text?.owner === normalizedOwner)
            && (!fieldValues || (fieldValues[deal.id] ?? '').includes(normalizedCustomFieldQuery))
            && (!effectiveAttention || guidanceByDealId[deal.id]?.state === effectiveAttention);
        })
        : stageDeals;
      const previous = previousFilteredColumns[stageIndex];
      // Many successive prefixes match the same deals. Compare full records in
      // order so edits and moves still update the forecast and visible cards.
      if (previous && previous.deals.length === deals.length
        && (previous.deals === deals || deals.every((deal, index) => deal === previous.deals[index]))) {
        return previous;
      }
      return { stage, deals };
    });
    if (nextColumns.some((column, index) => column !== previousFilteredColumns[index])) {
      previousFilteredColumns = nextColumns;
    }
    return previousFilteredColumns;
  });

  const visibleDeals = $derived(filteredColumns.flatMap((column) => column.deals));

  const pipelineMetrics = $derived(buildPipelineForecastMetrics({ deals: visibleDeals, guidanceByDealId }));

  const columns = $derived(filteredColumns.map((column, index) => ({
    stage: column.stage,
    deals: sortByActivity ? sortDealsByNextActivity(column.deals, guidanceByDealId) : column.deals,
    currencyTotals: pipelineMetrics.stageMetrics[index].pipelineValueByCurrency,
  })));

  const pipelineFocusSummary = $derived.by(() => {
    if (pipelineMetrics.openDealCount === 0) {
      return t('deals.metrics.noOpenDeals');
    }

    if (activityContextError) {
      return t('deals.guidance.unavailable');
    }

    if (!activityContextReady) {
      return t('deals.guidance.loading');
    }

    return pipelineMetrics.focusStage
      ? `${t(`deals.stages.${pipelineMetrics.focusStage.stage}`)} · ${stageFocusLabel(pipelineMetrics.focusStage)}`
      : t('deals.metrics.noOpenDeals');
  });

  const selectedDealGuidance = $derived<PipelineGuidance | null>(
    selectedDeal ? guidanceByDealId[selectedDeal.id] ?? null : null
  );

  function guidanceLabel(guidance: PipelineGuidance): string {
    return t(`deals.guidance.${guidance.state}`);
  }

  function formatCurrencyList(
    totals: { currency: string; total: number }[],
    fallback = t('common.none'),
  ): string {
    if (totals.length === 0) {
      return fallback;
    }

    return totals
      .map((total) => formatCurrency(total.total, total.currency, settingsStore.language))
      .join(' · ');
  }

  function formatNullableRatio(value: number | null): string {
    return value === null ? '—' : formatPercent(value * 100);
  }

  function formatAverageDays(value: number | null): string {
    if (value === null) {
      return '—';
    }

    return t('deals.metrics.averageDays', { count: Math.round(value) });
  }

  function formatAverageProbability(value: number | null): string {
    return value === null ? '—' : formatPercent(value);
  }

  function ratioWidth(value: number): string {
    const bounded = Math.min(Math.max(value, 0), 1);
    return `${Math.round(bounded * 100)}%`;
  }

  function focusLabel(focus: StageFocus): string {
    return t(`deals.metrics.focus.${focus}`);
  }

  function riskCountLabel(count: number): string {
    if (activityContextError) {
      return t('deals.guidance.unavailable');
    }

    if (!activityContextReady) {
      return t('deals.guidance.loading');
    }

    return String(count);
  }

  function stageFocusLabel(metric: StageForecastMetric): string {
    if (metric.stage === 'closedWon' || metric.stage === 'closedLost' || metric.dealCount === 0) {
      return focusLabel(metric.focus);
    }

    if (activityContextError) {
      return t('deals.guidance.unavailable');
    }

    if (!activityContextReady) {
      return t('deals.guidance.loading');
    }

    return focusLabel(metric.focus);
  }

  function guidanceBadgeForDeal(deal: Deal): { label: string; tone: PipelineGuidanceTone } {
    const guidance = guidanceByDealId[deal.id];
    return guidance
      ? { label: guidanceLabel(guidance), tone: guidance.tone }
      : { label: activityContextError ? t('deals.guidance.unavailable') : t('deals.guidance.loading'), tone: 'neutral' };
  }

  function openDealDrawer(deal: Deal, button: HTMLButtonElement) {
    if (suppressNextCardClick) {
      return;
    }

    drawerReturnList = sortByActivity ? button.closest<HTMLElement>('.virtual-list') : null;
    button.focus({ preventScroll: true });
    navigateHash(`/pipeline/${deal.id}`);
  }

  function closeDealDrawer() {
    navigateHash('/pipeline');
  }

  function restoreDrawerFocus() {
    const list = drawerReturnList;
    drawerReturnList = null;
    // Completing a follow-up can move its card outside the virtual window.
    // Let the drawer restore focus first, then recover the list if the card is gone.
    if (list) void tick().then(() => {
      if (!list.isConnected) return;
      if (document.activeElement === document.body) list.focus();
      else if (list.contains(document.activeElement)) {
        document.activeElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
  }

  function openDealFollowUp(deal: Deal) {
    dealStore.selectDeal(deal);
    uiStore.openModal('addActivity', {
      dealId: deal.id,
      contactId: deal.contactId ?? '',
      organizationId: deal.organizationId ?? '',
    });
  }

  function dismissStageFollowUpSuggestion() {
    stageFollowUpSuggestion = null;
  }

  function openSuggestedFollowUp(suggestion: DealStageFollowUpSuggestion) {
    const deal = dealsById.get(suggestion.dealId);
    if (deal) {
      dealStore.selectDeal(deal);
    }

    uiStore.openModal('addActivity', {
      dealId: suggestion.draft.dealId,
      contactId: suggestion.draft.contactId,
      organizationId: suggestion.draft.organizationId,
      subject: suggestion.draft.subject,
      type: suggestion.draft.type,
      dueDate: suggestion.draft.dueDate,
      notes: suggestion.draft.notes,
    });
    stageFollowUpSuggestion = null;
  }

  function openSelectedDealFollowUp() {
    if (!selectedDeal) {
      return;
    }

    openDealFollowUp(selectedDeal);
  }

  // ── Stage label colors ───────────────────────────────────────────────────────

  const stageColors: Record<DealStage, string> = {
    lead:        'var(--text-accent)',
    qualified:   'var(--health-success-fg)',
    proposal:    'var(--text-warning)',
    negotiation: 'var(--health-warning-fg)',
    closedWon:   'var(--health-success-fg)',
    closedLost:  'var(--health-danger-fg)',
  };

  let recordConfirmation: ReturnType<typeof RecordConfirmation>;
</script>

<RecordConfirmation bind:this={recordConfirmation} />

<div class="page-content pipeline-page">
  <!-- Header -->
  <div class="page-header">
    <h1 class="page-title">{t('deals.title')}</h1>
    <div class="toolbar">
      <button
        class="btn btn-primary btn-sm"
        onclick={() => openAddDeal('lead')}
        type="button"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M6 1v10M1 6h10"/>
        </svg>
        {t('deals.addDeal')}
      </button>
    </div>
  </div>

  <section class="saved-views" aria-labelledby="pipeline-saved-views-heading">
    <div class="saved-views-copy">
      <h2 class="saved-views-title" id="pipeline-saved-views-heading">{t('savedViews.title')}</h2>
      <p class="saved-views-help">{t('savedViews.helpPipeline')}</p>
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
        {#each savedViews as view (view.id)}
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

  {#if !dealStore.isLoading && allDeals.length === 0}
    <div class="pipeline-first-run" data-testid="pipeline-first-run">
      <EmptyState
        icon="deals"
        title={t('deals.emptyBoardTitle')}
        description={t('deals.emptyBoardDesc')}
        actionLabel={t('deals.addDeal')}
        onaction={() => openAddDeal('lead')}
      />
    </div>
  {/if}

  {#if !dealStore.isLoading}
    <section
      class="pipeline-insights"
      aria-labelledby="pipeline-insights-heading"
      data-testid="pipeline-forecast-overview"
    >
      <div class="pipeline-insights-header">
        <div>
          <p class="pipeline-insights-eyebrow">{t('deals.metrics.eyebrow')}</p>
          <h2 id="pipeline-insights-heading" class="pipeline-insights-title">
            {t('deals.metrics.title')}
          </h2>
        </div>
        <div class="pipeline-focus-chip">
          <span class="pipeline-focus-label">{t('deals.metrics.focusStage')}</span>
          <span class="pipeline-focus-value">{pipelineFocusSummary}</span>
        </div>
      </div>

      <div class="forecast-grid" aria-label={t('deals.metrics.forecastSummary')}>
        <div class="forecast-card">
          <span class="forecast-card-label">{t('deals.metrics.openPipeline')}</span>
          <strong class="forecast-card-value">
            {formatCurrencyList(pipelineMetrics.openPipelineByCurrency)}
          </strong>
          <span class="forecast-card-meta">
            {t('deals.metrics.openDeals', { count: pipelineMetrics.openDealCount })}
          </span>
        </div>
        <div class="forecast-card">
          <span class="forecast-card-label">{t('deals.metrics.weightedForecast')}</span>
          <strong class="forecast-card-value">
            {formatCurrencyList(pipelineMetrics.weightedForecastByCurrency)}
          </strong>
          <span class="forecast-card-meta">
            {t('deals.metrics.atRisk', { count: riskCountLabel(pipelineMetrics.atRiskCount) })}
          </span>
        </div>
        <div class="forecast-card">
          <span class="forecast-card-label">{t('deals.metrics.closingNext30Days')}</span>
          <strong class="forecast-card-value">
            {formatCurrencyList(pipelineMetrics.closingNext30DaysByCurrency)}
          </strong>
          <span class="forecast-card-meta">
            {t('deals.metrics.closeDateGaps', {
              overdue: pipelineMetrics.overdueCloseDateCount,
              missing: pipelineMetrics.noCloseDateCount,
              later: pipelineMetrics.laterCloseDateCount,
            })}
          </span>
        </div>
        <div class="forecast-card">
          <span class="forecast-card-label">{t('deals.metrics.winRate')}</span>
          <strong class="forecast-card-value">
            {formatNullableRatio(pipelineMetrics.winRate)}
          </strong>
          <span class="forecast-card-meta">
            {t('deals.metrics.closedSplit', {
              won: pipelineMetrics.closedWonCount,
              lost: pipelineMetrics.closedLostCount,
            })}
          </span>
        </div>
      </div>

      <div class="stage-health" aria-label={t('deals.metrics.stageHealth')}>
        <div class="stage-health-heading">
          <h3>{t('deals.metrics.stageHealth')}</h3>
          <span>{t('deals.metrics.currentBoard')}</span>
        </div>
        <div class="stage-health-list">
          {#each pipelineMetrics.stageMetrics as metric (metric.stage)}
            <div class="stage-health-row" data-focus={metric.focus}>
              <div class="stage-health-main">
                <div class="stage-health-title">
                  <span class="col-stage-dot" style="background-color: {stageColors[metric.stage]}" aria-hidden="true"></span>
                  <span>{t(`deals.stages.${metric.stage}`)}</span>
                </div>
                <div class="stage-health-bar" aria-hidden="true">
                  <span
                    class="stage-health-bar-fill"
                    style={`width: ${ratioWidth(metric.dealShare)}`}
                  ></span>
                </div>
              </div>
              <dl class="stage-health-metrics">
                <div>
                  <dt>{t('deals.metrics.deals')}</dt>
                  <dd>{metric.dealCount}</dd>
                </div>
                <div>
                  <dt>{t('deals.metrics.value')}</dt>
                  <dd>{formatCurrencyList(metric.pipelineValueByCurrency)}</dd>
                </div>
                <div>
                  <dt>{t('deals.metrics.forecast')}</dt>
                  <dd>{formatCurrencyList(metric.weightedForecastByCurrency, '—')}</dd>
                </div>
                <div>
                  <dt>{t('deals.metrics.averageProbability')}</dt>
                  <dd>{formatAverageProbability(metric.averageProbability)}</dd>
                </div>
                <div>
                  <dt>{t('deals.metrics.averageUpdateAge')}</dt>
                  <dd>{formatAverageDays(metric.averageStageAgeDays)}</dd>
                </div>
                <div>
                  <dt>{t('deals.metrics.focusLabel')}</dt>
                  <dd>{stageFocusLabel(metric)}</dd>
                </div>
              </dl>
            </div>
          {/each}
        </div>
      </div>
    </section>
  {/if}

  <!-- Loading skeleton -->
  <div class="pipeline-filters" role="group" aria-label={t('common.customFieldFilter')}>
    <input
      class="input pipeline-filter-input selectable deal-search"
      type="search"
      value={searchQuery}
      oninput={handleSearchInput}
      placeholder={t('deals.search')}
      aria-label={t('deals.search')}
    />
    <input
      class="input pipeline-filter-input selectable"
      type="search"
      value={ownerFilter}
      oninput={handleOwnerFilterInput}
      placeholder={t('common.filterOwner')}
      aria-label={t('common.filterOwner')}
    />
    <div class="attention-filters" role="group" aria-label={t('deals.attentionFilter')}>
      {#each [
        { value: '', label: t('deals.attentionAll') },
        { value: 'needsFollowUp', label: t('deals.guidance.needsFollowUp') },
        { value: 'stale', label: t('deals.guidance.stale') },
        { value: 'overdue', label: t('deals.guidance.overdue') },
      ] as option (option.value)}
        <button
          class="filter-chip"
          class:active={attentionFilter === option.value}
          type="button"
          onclick={() => handleAttentionFilter(option.value as '' | 'needsFollowUp' | 'stale' | 'overdue')}
        >
          {option.label}
        </button>
      {/each}
    </div>
    <label class="pipeline-sort pipeline-filters-label">
      {t('deals.board.sort')}
      <select class="input" bind:value={sortOrder} disabled={!activityContextReady}>
        <option value="default">{t('deals.board.defaultOrder')}</option>
        <option value="nextActivity">{t('deals.board.nextActivity')}</option>
      </select>
    </label>
    <span class="pipeline-filters-label">{t('common.customField')}:</span>
    <select
      class="input pipeline-filter-select"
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
      class="input pipeline-filter-input selectable"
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
    {#if customFieldValuesLoading}
      <span class="pipeline-filters-label">{t('common.loading')}</span>
    {/if}
  </div>

  {#if customFieldFilterError}
    <div class="filter-error" role="status">{customFieldFilterError}</div>
  {/if}

  {#if stageFollowUpSuggestion}
    <section
      class="local-automation-prompt"
      aria-labelledby="local-automation-prompt-heading"
      data-testid="local-automation-follow-up-prompt"
    >
      <div class="local-automation-copy">
        <p class="local-automation-eyebrow">{t('localAutomation.eyebrow')}</p>
        <h2 id="local-automation-prompt-heading">{t('localAutomation.pipeline.title')}</h2>
        <p>
          {t('localAutomation.pipeline.description', {
            deal: stageFollowUpSuggestion.dealName,
            stage: t(`deals.stages.${stageFollowUpSuggestion.toStage}`),
          })}
        </p>
      </div>
      <div class="local-automation-actions">
        <button
          class="btn btn-primary btn-sm"
          type="button"
          onclick={() => {
            if (stageFollowUpSuggestion) {
              openSuggestedFollowUp(stageFollowUpSuggestion);
            }
          }}
        >
          {t('localAutomation.pipeline.addDraft')}
        </button>
        <button
          class="btn btn-ghost btn-sm"
          type="button"
          onclick={dismissStageFollowUpSuggestion}
        >
          {t('common.dismiss')}
        </button>
      </div>
    </section>
  {/if}

  {#if dealStore.isLoading}
    <div class="kanban-loading" aria-label={t('common.loading')}>
      {#each DEAL_STAGES as stage (stage)}
        <div class="kanban-column-skeleton">
          <div class="skeleton skeleton-col-header"></div>
          {#each [1, 2, 3] as i (i)}
            <div class="skeleton skeleton-card"></div>
          {/each}
        </div>
      {/each}
    </div>

  {:else}
    <!-- ── Kanban board ─────────────────────────────────────────────────────── -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Delegate arrow navigation from each stage's controls.) -->
    <div
      class="kanban-board"
      class:kanban-board--dragging={Boolean(draggingId)}
      role="region"
      aria-label={t('deals.title')}
      aria-keyshortcuts="ArrowLeft ArrowRight"
      onkeydown={handleBoardKeydown}
    >
      <div class="visually-hidden" aria-live="polite" aria-label={t('deals.board.liveRegion')}>
        {moveAnnouncement}
      </div>
      {#each columns as col (col.stage)}
        {@const dropKind = pipelineDropKind(draggingFromStage, dragOverStage)}
        {@const isTarget = dropKind === 'target' && dragOverStage === col.stage}
        {@const isSource = dropKind === 'source' && dragOverStage === col.stage}
        <div
          class="kanban-column"
          class:kanban-column--drop-target={isTarget}
          class:kanban-column--drop-source={isSource && dragOverStage === col.stage}
          data-testid={`pipeline-column-${col.stage}`}
          ondragover={(e) => handleDragOver(e, col.stage)}
          ondragleave={handleDragLeave}
          ondrop={(e) => handleDrop(e, col.stage)}
          role="group"
          aria-label={t(`deals.stages.${col.stage}`)}
          aria-dropeffect={draggingId && draggingFromStage !== col.stage ? 'move' : 'none'}
        >
          <!-- Column header -->
          <div class="col-header">
            <div class="col-heading">
              <span class="col-stage-dot" style="background-color: {stageColors[col.stage]}" aria-hidden="true"></span>
              <h2 class="col-title">{t(`deals.stages.${col.stage}`)}</h2>
              <span class="col-count" aria-hidden="true">{col.deals.length}</span>
              <span class="visually-hidden">{t('deals.dealCount', { count: col.deals.length })}</span>
            </div>
            <button
              class="btn-add-deal"
              onclick={() => openAddDeal(col.stage)}
              type="button"
              aria-label="{t('deals.addDeal')} — {t(`deals.stages.${col.stage}`)}"
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <path d="M6 1v10M1 6h10"/>
              </svg>
            </button>
          </div>

          <!-- Column total value -->
          {#if col.deals.length > 0}
            <div class="col-total">
              <span class="col-total-label">{t('deals.totalValue')}:</span>
              <div class="col-total-values" role="list" aria-label={t('deals.totalValue')}>
                {#each col.currencyTotals as total (total.currency)}
                  <span class="col-total-value" role="listitem">
                    <bdi>{formatCurrency(total.total, total.currency, settingsStore.language)}</bdi>
                  </span>
                {/each}
              </div>
            </div>
          {/if}

          <!-- Deal cards -->
          <div class="col-cards">
            {#if isTarget}
              <p class="col-drop-hint" data-testid={`pipeline-drop-hint-${col.stage}`}>
                {t('deals.board.dropToStage', { stage: t(`deals.stages.${col.stage}`) })}
              </p>
            {:else if isSource && dragOverStage === col.stage}
              <p class="col-drop-hint col-drop-hint--source">
                {t('deals.board.alreadyInStage', { stage: t(`deals.stages.${col.stage}`) })}
              </p>
            {/if}
            {#if col.deals.length === 0}
              <div class="col-empty" aria-label={t('deals.noDeals')}>
                <p class="col-empty-text">
                  {isTarget
                    ? t('deals.board.dropToStage', { stage: t(`deals.stages.${col.stage}`) })
                    : t('deals.noDeals')}
                </p>
              </div>
            {:else}
              <VirtualList
                items={col.deals}
                itemKey={(deal) => deal.id}
                label={t(`deals.stages.${col.stage}`)}
                pinnedKey={draggingId}
                resetKey={cardFilterKey}
              >
                {#snippet children(deal)}
                  {@const relationships = relationshipsForDeal(deal)}
                  {@const guidanceBadge = guidanceBadgeForDeal(deal)}
                  <div
                    class="card-wrapper"
                    class:card-wrapper--dragging={draggingId === deal.id}
                  >
                    <DealCard
                      {deal}
                      primaryContactName={relationships.primaryContactName}
                      organizationName={relationships.organizationName}
                      guidanceLabel={guidanceBadge.label}
                      guidanceTone={guidanceBadge.tone}
                      nextActivity={sortByActivity ? guidanceByDealId[deal.id]?.nextActivity : undefined}
                      onclick={openDealDrawer}
                      ondragstart={(event) => handleDragStart(deal.id, col.stage, event)}
                      ondragend={handleDragEnd}
                    />
                  </div>
                {/snippet}
              </VirtualList>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  {/if}

  {#if selectedDeal}
    <DealDetailDrawer
      suspended={Boolean(uiStore.activeModal)}
      deal={selectedDeal}
      guidance={selectedDealGuidance}
      activities={selectedDealActivities}
      activitiesLoading={dealActivitiesLoading}
      activityContextError={activityContextError}
      relationshipsByActivityId={selectedDealRelationshipLabels}
      primaryContactName={selectedDealRelationshipNames.primaryContactName}
      organizationName={selectedDealRelationshipNames.organizationName}
      onclose={closeDealDrawer}
      onaddfollowup={openSelectedDealFollowUp}
      onrefresh={() => void loadPipelineActivityContext()}
    />
  {/if}
</div>

<style>
  /* ── Page ─────────────────────────────────────────────────────────────────── */

  .pipeline-page {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
    height: 100%;
    min-height: 0;
  }

  .toolbar {
    display: flex;
    gap: var(--space-3);
    align-items: center;
  }

  .pipeline-insights {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-lg);
    background: var(--surface-default);
  }

  .pipeline-insights-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-4);
  }

  .pipeline-insights-eyebrow {
    margin: 0 0 var(--space-1);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--text-accent);
    text-transform: uppercase;
  }

  .pipeline-insights-title {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .pipeline-focus-chip {
    display: grid;
    gap: var(--space-1);
    min-width: min(280px, 100%);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    border: var(--border-width) solid var(--border-default);
    background: var(--surface-raised);
  }

  .pipeline-focus-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .pipeline-focus-value {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .forecast-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-3);
  }

  .forecast-card {
    display: grid;
    align-content: start;
    gap: var(--space-2);
    min-height: 116px;
    padding: var(--space-4);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-md);
    background: var(--surface-raised);
  }

  .forecast-card-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .forecast-card-value {
    min-height: 30px;
    font-size: var(--text-xl);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .forecast-card-meta {
    font-size: var(--text-xs);
    color: var(--text-secondary);
    line-height: 1.35;
  }

  .stage-health {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .stage-health-heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .stage-health-heading h3 {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .stage-health-heading span {
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .stage-health-list {
    display: grid;
    gap: var(--space-2);
  }

  .stage-health-row {
    display: grid;
    grid-template-columns: minmax(180px, 0.7fr) minmax(0, 2fr);
    gap: var(--space-4);
    align-items: center;
    min-height: 82px;
    padding: var(--space-3);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-md);
    background: var(--surface-raised);
  }

  .stage-health-main {
    display: grid;
    gap: var(--space-2);
    min-width: 0;
  }

  .stage-health-title {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .stage-health-title span:last-child {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .stage-health-bar {
    height: 6px;
    border-radius: 9999px;
    background: var(--surface-active);
    overflow: hidden;
  }

  .stage-health-bar-fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--text-accent);
  }

  .stage-health-metrics {
    display: grid;
    grid-template-columns: repeat(6, minmax(72px, 1fr));
    gap: var(--space-3);
    margin: 0;
  }

  .stage-health-metrics div {
    display: grid;
    gap: var(--space-1);
    min-width: 0;
  }

  .stage-health-metrics dt {
    font-size: var(--text-xs);
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .stage-health-metrics dd {
    margin: 0;
    min-width: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .pipeline-first-run {
    padding: var(--space-6) 0;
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

  .pipeline-filters {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .pipeline-filters-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .attention-filters {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .pipeline-sort {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .pipeline-sort select {
    width: auto;
    height: 32px;
    padding-block: 0;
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
  }

  .filter-chip.active {
    background-color: var(--surface-active);
    color: var(--text-accent);
    border-color: var(--color-primary-200);
  }

  .pipeline-filter-select {
    min-width: 180px;
    height: 32px;
  }

  .pipeline-filter-input {
    min-width: 180px;
    height: 32px;
  }

  .filter-error {
    font-size: var(--text-xs);
    color: var(--text-danger);
  }

  .local-automation-prompt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-primary-200);
    border-radius: var(--radius-md);
    background: var(--surface-raised);
  }

  .local-automation-copy {
    display: grid;
    gap: var(--space-1);
    min-width: 0;
  }

  .local-automation-eyebrow {
    margin: 0;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--text-accent);
    text-transform: uppercase;
    letter-spacing: 0;
  }

  .local-automation-copy h2,
  .local-automation-copy p {
    margin: 0;
  }

  .local-automation-copy h2 {
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .local-automation-copy p {
    font-size: var(--text-sm);
    color: var(--text-secondary);
    line-height: 1.4;
  }

  .local-automation-actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
    flex-shrink: 0;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  /* ── Board ───────────────────────────────────────────────────────────────── */

  .kanban-board {
    /* Keep offscreen stage counts within the horizontally scrolling board. */
    position: relative;
    display: flex;
    align-items: stretch;
    gap: var(--space-4);
    overflow-x: auto;
    flex: 1 0 0;
    block-size: auto;
    min-block-size: 22rem;
    min-inline-size: 0;
    padding-block-end: var(--space-4);
    overscroll-behavior-x: contain;
    -webkit-overflow-scrolling: touch;

    /* Custom scrollbar */
    scrollbar-width: thin;
    scrollbar-color: var(--scrollbar-thumb) transparent;
  }

  .kanban-board::-webkit-scrollbar {
    height: 6px;
  }

  .kanban-board::-webkit-scrollbar-track {
    background: transparent;
  }

  .kanban-board::-webkit-scrollbar-thumb {
    background-color: var(--scrollbar-thumb);
    border-radius: 3px;
  }

  /* ── Column ──────────────────────────────────────────────────────────────── */

  .kanban-column {
    flex: 0 0 268px;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    background-color: var(--surface-raised);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    min-height: 0;
    max-height: none;
    border: 2px solid transparent;
    transition: border-color var(--duration-fast) var(--ease-out),
                background-color var(--duration-fast) var(--ease-out);
  }

  .kanban-board--dragging .kanban-column {
    border-color: var(--border-default);
  }

  .kanban-column--drop-target {
    border-color: var(--color-primary);
    background-color: var(--surface-active);
    box-shadow: inset 0 0 0 1px var(--color-primary);
  }

  .kanban-column--drop-source {
    border-style: dashed;
    border-color: var(--border-default);
    background-color: var(--surface-raised);
  }

  /* ── Column header ───────────────────────────────────────────────────────── */

  .col-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .col-heading {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .col-stage-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .col-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .col-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 20px;
    height: 20px;
    padding: 0 var(--space-2);
    background-color: var(--surface-default);
    border: var(--border-width) solid var(--border-default);
    border-radius: 9999px;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  /* ── Add deal button ─────────────────────────────────────────────────────── */

  .btn-add-deal {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: var(--radius-sm);
    background: transparent;
    border: var(--border-width) solid var(--border-default);
    color: var(--text-secondary);
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color var(--duration-fast) var(--ease-out),
                color var(--duration-fast) var(--ease-out),
                border-color var(--duration-fast) var(--ease-out);
  }

  .btn-add-deal:hover {
    background-color: var(--surface-active);
    color: var(--text-accent);
    border-color: var(--color-primary-200);
  }

  /* ── Column total ────────────────────────────────────────────────────────── */

  .col-total {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--space-2);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    padding-block-end: var(--space-2);
    border-block-end: var(--border-width) solid var(--border-default);
  }

  .col-total-label {
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .col-total-values {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    justify-content: flex-end;
  }

  .col-total-value {
    font-weight: var(--weight-semibold);
    color: var(--text-accent);
  }

  /* ── Cards area ──────────────────────────────────────────────────────────── */

  .col-cards {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .col-drop-hint {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border: 1px dashed var(--color-primary);
    border-radius: var(--radius-md);
    background-color: var(--surface-default);
    color: var(--text-accent, var(--color-primary));
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    text-align: center;
  }

  .col-drop-hint--source {
    border-color: var(--border-default);
    color: var(--text-secondary);
    font-weight: var(--weight-medium);
  }

  .card-wrapper {
    cursor: grab;
    border-radius: var(--radius-md);
    transition: opacity var(--duration-fast) var(--ease-out),
                box-shadow var(--duration-fast) var(--ease-out);
  }

  .card-wrapper:active {
    cursor: grabbing;
  }

  .card-wrapper--dragging {
    opacity: 0.4;
  }

  /* ── Empty column state ──────────────────────────────────────────────────── */

  .col-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 80px;
    border-radius: var(--radius-md);
    border: 1px dashed var(--border-default);
  }

  .col-empty-text {
    font-size: var(--text-xs);
    color: var(--text-secondary);
    text-align: center;
    margin: 0;
  }

  /* ── Loading skeleton ────────────────────────────────────────────────────── */

  .kanban-loading {
    display: flex;
    gap: var(--space-4);
    overflow-x: hidden;
    padding-block-end: var(--space-4);
  }

  .kanban-column-skeleton {
    flex: 0 0 268px;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    background-color: var(--surface-raised);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
  }

  .skeleton-col-header {
    height: 28px;
    border-radius: var(--radius-sm);
  }

  .skeleton-card {
    height: 88px;
    border-radius: var(--radius-md);
  }

  @media (max-width: 1180px) {
    .forecast-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .stage-health-row {
      grid-template-columns: 1fr;
    }

    .stage-health-metrics {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (max-width: 760px) {
    .pipeline-insights-header,
    .stage-health-heading,
    .local-automation-prompt {
      align-items: stretch;
      flex-direction: column;
    }

    .forecast-grid {
      grid-template-columns: 1fr;
    }

    .stage-health-metrics {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
