<script lang="ts">
  /**
   * DealCard.svelte — Deal card for the Kanban pipeline board.
   *
   * Displays deal name, value, contact, expected close date, and probability.
   * Styled for drag-and-drop with native HTML5 drag API.
   */

  import type { Activity } from '$lib/api/activities';
  import type { Deal } from '$lib/api/deals';
  import { t } from '$lib/i18n';
  import { formatActivityDue } from '$lib/utils/activityDue';
  import { formatCurrency, formatDate, formatPercent } from '$lib/utils/formatters';
  import { settingsStore } from '$lib/stores/settings';

  // ── Props ──────────────────────────────────────────────────────────────────

  let {
    deal,
    draggable = true,
    onclick,
    ondragstart,
    ondragend,
    primaryContactName = deal.contactName,
    organizationName = null,
    guidanceLabel = null,
    guidanceTone = 'neutral',
    nextActivity,
  }: {
    deal: Deal;
    draggable?: boolean;
    onclick?: (deal: Deal, button: HTMLButtonElement) => void;
    ondragstart?: (e: DragEvent, deal: Deal) => void;
    ondragend?: () => void;
    primaryContactName?: string | null;
    organizationName?: string | null;
    guidanceLabel?: string | null;
    guidanceTone?: 'neutral' | 'success' | 'danger' | 'warning';
    /** Undefined hides the row. Null means no pending activity. */
    nextActivity?: Activity | null;
  } = $props();

  // ── Derived ────────────────────────────────────────────────────────────────

  const formattedValue = $derived(
    formatCurrency(deal.value, deal.currency, settingsStore.language)
  );
  const formattedDate = $derived(
    deal.expectedCloseDate
      ? formatDate(deal.expectedCloseDate, settingsStore.dateFormat as 'MMM D, YYYY', settingsStore.language)
      : null
  );

  function probabilityColor(p: number): string {
    if (p >= 75) return 'var(--health-success-fg)';
    if (p >= 40) return 'var(--health-warning-fg)';
    return 'var(--health-danger-fg)';
  }

  // ── Drag ───────────────────────────────────────────────────────────────────

  let isDragging = $state(false);

  function handleDragStart(e: DragEvent) {
    isDragging = true;
    if (e.dataTransfer) {
      e.dataTransfer.setData('text/plain', deal.id);
      e.dataTransfer.effectAllowed = 'move';
    }
    ondragstart?.(e, deal);
  }

  function handleDragEnd() {
    isDragging = false;
    ondragend?.();
  }
</script>

<button
  class="deal-card card"
  class:dragging={isDragging}
  class:clickable={!!onclick}
  type="button"
  draggable={draggable ? 'true' : 'false'}
  ondragstart={handleDragStart}
  ondragend={handleDragEnd}
  onclick={(event) => onclick?.(deal, event.currentTarget)}
>
  <!-- Deal name -->
  <div class="deal-card-header">
    <p class="deal-name"><bdi>{deal.name}</bdi></p>
    {#if guidanceLabel}
      <span class="deal-guidance deal-guidance-{guidanceTone}">
        {guidanceLabel}
      </span>
    {/if}
  </div>

  <!-- Value -->
  <p class="deal-value"><bdi>{formattedValue}</bdi></p>

  {#if nextActivity !== undefined}
    <div class="deal-next-activity">
      <strong>{t('deals.board.nextActivity')}</strong>
      {#if nextActivity}
        <bdi>{nextActivity.subject}</bdi>
        <bdi>{formatActivityDue(nextActivity.dueDate, settingsStore.language) || t('activities.noDueDate')}</bdi>
      {:else}
        <span>{t('common.none')}</span>
      {/if}
    </div>
  {/if}

  <!-- Contact -->
  {#if primaryContactName}
    <div class="deal-meta">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"/>
      </svg>
      <bdi>{primaryContactName}</bdi>
    </div>
  {/if}

  {#if deal.owner}
    <div class="deal-meta">
      <span>{t('common.owner')}: <bdi>{deal.owner}</bdi></span>
    </div>
  {/if}

  <!-- Organization -->
  {#if organizationName}
    <div class="deal-meta">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M3 21h18M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/>
      </svg>
      <bdi>{organizationName}</bdi>
    </div>
  {/if}

  <!-- Expected close date -->
  {#if formattedDate}
    <div class="deal-meta">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
      </svg>
      <bdi>{formattedDate}</bdi>
    </div>
  {/if}

  <!-- Probability bar -->
  {#if deal.probability > 0}
    <div class="deal-probability">
      <div class="probability-bar">
        <div
          class="probability-fill"
          style="width: {deal.probability}%; background-color: {probabilityColor(deal.probability)};"
        ></div>
      </div>
      <span class="probability-label"><bdi dir="ltr">{formatPercent(deal.probability)}</bdi></span>
    </div>
  {/if}
</button>

<style>
  .deal-card {
    inline-size: 100%;
    min-inline-size: 0;
    padding: var(--space-5);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    appearance: none;
    text-align: start;
    font: inherit;
    color: inherit;
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
    transition:
      box-shadow var(--duration-fast) var(--ease-out),
      opacity var(--duration-fast) var(--ease-out);
  }

  .deal-card.clickable {
    cursor: grab;
  }

  .deal-card:hover {
    box-shadow: var(--shadow-md);
  }

  .deal-card:focus-visible {
    outline-offset: -2px;
  }

  .deal-card.dragging {
    opacity: 0.4;
    cursor: grabbing;
  }

  .deal-name {
    min-inline-size: 0;
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .deal-card-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .deal-guidance {
    flex-shrink: 0;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
    padding: 2px var(--space-2);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    line-height: 1.3;
  }

  .deal-guidance-neutral {
    color: var(--text-secondary);
    background-color: var(--surface-raised);
  }

  .deal-guidance-success {
    color: var(--health-success-fg);
    border-color: var(--health-success-border);
    background-color: var(--health-success-bg);
  }

  .deal-guidance-warning {
    color: var(--health-warning-fg);
    border-color: var(--health-warning-border);
    background-color: var(--health-warning-bg);
  }

  .deal-guidance-danger {
    color: var(--health-danger-fg);
    border-color: var(--health-danger-border);
    background-color: var(--health-danger-bg);
  }

  .deal-value {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-bold);
    color: var(--text-accent);
    letter-spacing: var(--tracking-tight);
    overflow-wrap: anywhere;
  }

  .deal-next-activity {
    display: grid;
    gap: var(--space-1);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .deal-meta {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .deal-meta svg {
    flex: none;
  }

  .deal-meta > :is(span, bdi) {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .deal-probability {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin-block-start: var(--space-1);
  }

  .probability-bar {
    flex: 1;
    height: 3px;
    background-color: var(--border-default);
    border-radius: 2px;
    overflow: hidden;
  }

  .probability-fill {
    height: 100%;
    border-radius: 2px;
    transition: width var(--duration-normal) var(--ease-out);
  }

  .probability-label {
    font-size: var(--text-xs);
    color: var(--text-secondary);
    flex-shrink: 0;
    min-inline-size: 28px;
    text-align: end;
  }
</style>
