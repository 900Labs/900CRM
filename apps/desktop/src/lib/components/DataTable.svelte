<script lang="ts">
  /**
   * DataTable.svelte — Sortable, filterable data table for 900CRM.
   *
   * Features:
   *   - Column definitions with custom renderers
   *   - Sort indicators, row click handler
   *   - Loading skeleton state
   *   - Empty state
   *   - Pagination controls
   *   - RTL support via CSS logical properties
   */

  import { on } from 'svelte/events';
  import { t } from '$lib/i18n';
  import { keyedItems } from '$lib/utils/listKeys';
  import EmptyState from './EmptyState.svelte';

  // ── Types ──────────────────────────────────────────────────────────────────

  export interface Column<T = unknown> {
    key: string;
    label: string;
    sortable?: boolean;
    width?: string;
    align?: 'start' | 'center' | 'end';
    direction?: 'ltr' | 'rtl' | 'auto';
    render?: (row: T) => string;
    cell?: import('svelte').Snippet<[T]>;
    /** Turn this text cell into the button that opens its row. */
    openRow?: (row: T) => void;
  }

  // ── Props ──────────────────────────────────────────────────────────────────

  let {
    label,
    columns,
    rows,
    loading = false,
    keepRowsOnLoad = false,
    sortKey,
    sortDir = 'asc',
    onsort,
    total = 0,
    page = 1,
    pageSize = 50,
    emptyTitle = '',
    emptyDescription = '',
    emptyIcon = 'inbox',
    emptyActionLabel = '',
    onemptyaction,
    onnextpage,
    onprevpage,
  }: {
    label?: string;
    columns: Column[];
    rows: unknown[];
    loading?: boolean;
    /** Keep an existing page in place but inert while filtering. */
    keepRowsOnLoad?: boolean;
    sortKey?: string;
    sortDir?: 'asc' | 'desc';
    onsort?: (key: string, dir: 'asc' | 'desc') => void;
    total?: number;
    page?: number;
    pageSize?: number;
    emptyTitle?: string;
    emptyDescription?: string;
    emptyIcon?: string;
    emptyActionLabel?: string;
    onemptyaction?: () => void;
    onnextpage?: () => void;
    onprevpage?: () => void;
  } = $props();

  // ── Derived ────────────────────────────────────────────────────────────────

  const totalPages = $derived(Math.ceil(total / pageSize));
  const hasNext    = $derived(page < totalPages);
  const hasPrev    = $derived(page > 1);
  const startItem  = $derived((page - 1) * pageSize + 1);
  const endItem    = $derived(Math.min(page * pageSize, total));
  const keyedRows  = $derived(keyedItems(rows));
  const refreshing = $derived(loading && keepRowsOnLoad && rows.length > 0);
  const actionColumn = $derived(columns.find((column) => column.openRow && !column.cell));

  // ── Helpers ────────────────────────────────────────────────────────────────

  function getCellValue(row: unknown, col: Column): string {
    if (col.render) return col.render(row);
    const val = (row as Record<string, unknown>)[col.key];
    return val != null ? String(val) : '';
  }

  function activateRow(row: unknown) {
    if (!loading) actionColumn?.openRow?.(row);
  }

  function rowPointerShortcut(row: unknown) {
    const controls = 'a[href], button, input, select, textarea, label, summary, [contenteditable], [tabindex], [role="button"], [role="link"]';
    // The name button provides keyboard access. The rest of the native row is a pointer shortcut.
    return (element: HTMLTableRowElement) => on(element, 'click', (event) => {
      if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return;
      const control = event.target.closest(controls);
      if (control && element.contains(control)) return;
      activateRow(row);
    });
  }
</script>

<div class="data-table-wrap">
  <!-- Table -->
  <div class="data-table-scroll">
    <table class="data-table" aria-label={label} aria-busy={loading}>
      <thead>
        <tr>
          {#each columns as col (col.key)}
            <th
              style={col.width ? `width: ${col.width}` : undefined}
              class:sortable={col.sortable && onsort}
              class:sort-active={sortKey === col.key}
              style:text-align={col.align ?? 'start'}
              aria-sort={sortKey === col.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
            >
              {#if col.sortable && onsort}
                <button
                  type="button"
                  class="th-inner"
                  onclick={() => onsort?.(col.key, sortKey === col.key && sortDir === 'asc' ? 'desc' : 'asc')}
                >
                  {col.label}
                  <span class="sort-icon" aria-hidden="true">
                    {#if sortKey === col.key}
                      {sortDir === 'asc' ? '↑' : '↓'}
                    {:else}
                      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                        <path d="M5 1v8M2 4l3-3 3 3M2 6l3 3 3-3" opacity=".4"/>
                      </svg>
                    {/if}
                  </span>
                </button>
              {:else}
                {col.label}
              {/if}
            </th>
          {/each}
        </tr>
      </thead>

      <tbody inert={refreshing}>
        {#if loading && !refreshing}
          {#each Array(6) as _, i (i)}
            <tr class="skeleton-row">
              {#each columns as col (col.key)}
                <td>
                  <div class="skeleton table-skeleton-cell"></div>
                </td>
              {/each}
            </tr>
          {/each}
        {:else if rows.length === 0}
          <tr>
            <td colspan={columns.length} class="empty-cell">
              <EmptyState
                icon={emptyIcon}
                title={emptyTitle || t('common.noResults')}
                description={emptyDescription}
                actionLabel={emptyActionLabel}
                onaction={onemptyaction}
              />
            </td>
          </tr>
        {:else}
          {#each keyedRows as { item: row, key } (key)}
            <tr class:clickable={!!actionColumn} {@attach actionColumn && rowPointerShortcut(row)}>
              {#each columns as col (col.key)}
                <td style:text-align={col.align ?? 'start'}>
                  {#if col === actionColumn}
                    <button class="row-action" type="button" onclick={() => activateRow(row)} disabled={loading}>
                      <bdi dir={col.direction ?? 'auto'}>{getCellValue(row, col)}</bdi>
                    </button>
                  {:else if col.cell}
                    {@render col.cell(row)}
                  {:else}
                    <bdi dir={col.direction ?? "auto"}>{getCellValue(row, col)}</bdi>
                  {/if}
                </td>
              {/each}
            </tr>
          {/each}
        {/if}
      </tbody>
    </table>
  </div>

  <!-- Pagination -->
  {#if totalPages > 1 || total > 0}
    <div class="pagination">
      <span class="pagination-info" dir="ltr">
        {#if total > 0}
          {startItem}–{endItem} / {total}
        {/if}
      </span>

      <div class="pagination-controls">
        <button
          class="btn btn-ghost btn-sm"
          onclick={loading ? undefined : onprevpage}
          disabled={!hasPrev}
          aria-disabled={loading || !hasPrev}
          aria-label={t('common.previous')}
          type="button"
        >
          <svg class="direction-chevron" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M9 11L5 7l4-4"/>
          </svg>
          {t('common.previous')}
        </button>

        <span class="pagination-page" dir="ltr">
          {page} / {totalPages}
        </span>

        <button
          class="btn btn-ghost btn-sm"
          onclick={loading ? undefined : onnextpage}
          disabled={!hasNext}
          aria-disabled={loading || !hasNext}
          aria-label={t('common.next')}
          type="button"
        >
          {t('common.next')}
          <svg class="direction-chevron" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M5 3l4 4-4 4"/>
          </svg>
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  .data-table-wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .data-table-scroll {
    flex: 1 1 0;
    overflow: auto;
  }

  .data-table th {
    cursor: default;
  }

  th.sortable {
    padding: 0;
  }

  th.sort-active {
    color: var(--text-accent);
  }

  .th-inner {
    display: flex;
    width: 100%;
    padding: var(--space-2) var(--space-3);
    font-weight: inherit;
    letter-spacing: inherit;
    text-transform: inherit;
    align-items: center;
    gap: var(--space-2);
  }

  .sort-icon {
    opacity: 0.6;
    font-size: var(--text-xs);
  }

  .row-action {
    display: block;
    width: 100%;
    text-align: inherit;
  }

  .th-inner:focus-visible,
  .data-table tbody tr.clickable:focus-within {
    outline: 2px solid var(--border-focus);
    outline-offset: -2px;
  }

  .skeleton-row td {
    padding: var(--space-4);
  }

  .data-table tbody[inert] {
    opacity: 0.6;
  }

  .table-skeleton-cell {
    height: 14px;
    width: 80%;
    border-radius: var(--border-radius-sm);
  }

  .empty-cell {
    padding: 0;
    border: none;
  }

  .pagination {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-4) var(--space-4);
    border-block-start: var(--border-width) solid var(--border-default);
    flex-shrink: 0;
    gap: var(--space-4);
  }

  .pagination-info {
    font-size: var(--text-xs);
    color: var(--text-tertiary);
  }

  .pagination-controls {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }

  .pagination-page {
    font-size: var(--text-xs);
    color: var(--text-secondary);
    min-width: 40px;
    text-align: center;
  }
</style>
