<script lang="ts">
  /**
   * SearchBar.svelte — Global search with debounce and results dropdown.
   *
   * Debounces input by 300ms, calls the unified search command, and shows
   * an inline dropdown with type badges per result.
   */

  import { t } from '$lib/i18n';
  import { uiStore } from '$lib/stores/ui';
  import { globalSearch } from '$lib/api/search';
  import type { SearchResult } from '$lib/stores/ui';
  import {
    mapGlobalSearchResultToSearchResult,
    searchResultBadgeClass,
    searchResultHref,
    searchResultTypeLabel,
  } from '$lib/utils/searchResults';

  // ── Props ──────────────────────────────────────────────────────────────────

  let {
    placeholder = '',
    onselectresult,
  }: {
    placeholder?: string;
    onselectresult?: (result: SearchResult) => void;
  } = $props();

  // ── State ──────────────────────────────────────────────────────────────────

  let inputEl: HTMLInputElement | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let searchRequestId = 0;
  let activeIndex = $state(-1);

  const SEARCH_RESULT_LIMIT = 8;

  // ── Helpers ────────────────────────────────────────────────────────────────

  function invalidatePendingSearch() {
    searchRequestId += 1;
    clearTimeout(debounceTimer);
    debounceTimer = undefined;
    uiStore.isSearching = false;
  }

  function handleInput(e: Event) {
    const query = (e.target as HTMLInputElement).value;
    uiStore.setSearchQuery(query);
    activeIndex = -1;
    // Results belong to the previous query and must not remain selectable.
    uiStore.setSearchResults([]);

    clearTimeout(debounceTimer);

    if (!query.trim()) {
      invalidatePendingSearch();
      uiStore.clearSearch();
      return;
    }

    uiStore.isSearching = true;
    const requestId = ++searchRequestId;
    debounceTimer = setTimeout(() => performSearch(query, requestId), 300);
  }

  async function performSearch(query: string, requestId: number) {
    try {
      const globalResults = await globalSearch(query, SEARCH_RESULT_LIMIT);

      if (requestId !== searchRequestId) return;

      const results: SearchResult[] = globalResults.map(mapGlobalSearchResultToSearchResult);
      uiStore.setSearchResults(results);
    } catch {
      if (requestId !== searchRequestId) return;

      uiStore.setSearchResults([]);
    }
  }

  function handleSelect(result: SearchResult) {
    invalidatePendingSearch();
    activeIndex = -1;
    onselectresult?.(result);
    uiStore.clearSearch();
    if (inputEl) inputEl.value = '';
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      invalidatePendingSearch();
      uiStore.closeSearch();
      activeIndex = -1;
      inputEl?.blur();
      return;
    }

    const results = uiStore.searchOpen ? uiStore.searchResults : [];
    if (!results.length) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      let next = activeIndex < 0 && step === -1 ? 0 : activeIndex;
      for (let count = 0; count < results.length; count++) {
        next = (next + step + results.length) % results.length;
        if (searchResultHref(results[next])) {
          activeIndex = next;
          document.getElementById(`global-search-result-${next}`)?.scrollIntoView({ block: 'nearest' });
          break;
        }
      }
    } else if (e.key === 'Enter' && activeIndex >= 0 && activeIndex < results.length) {
      e.preventDefault();
      handleSelect(results[activeIndex]);
    }
  }

  function handleBlur() {
    invalidatePendingSearch();
    activeIndex = -1;
    uiStore.closeSearch();
  }

  function handleFocus(e: FocusEvent) {
    // A previous blur may have cancelled the request for this query.
    if ((e.target as HTMLInputElement).value.trim()) handleInput(e);
  }

  function typeLabel(type: SearchResult['type']): string {
    return searchResultTypeLabel(type, t);
  }

  function typeBadgeClass(type: SearchResult['type']): string {
    return searchResultBadgeClass(type);
  }
</script>

<div class="search-bar">
  <div class="search-input-wrap">
    <!-- Search icon -->
    <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
    </svg>

    <input
      id="global-search"
      class="input search-input selectable"
      bind:this={inputEl}
      type="search"
      placeholder={placeholder || t('common.search')}
      aria-label={t('common.search')}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={uiStore.searchOpen && uiStore.searchResults.length > 0}
      aria-controls={uiStore.searchOpen ? 'global-search-results' : undefined}
      aria-activedescendant={activeIndex >= 0 && uiStore.searchOpen ? `global-search-result-${activeIndex}` : undefined}
      oninput={handleInput}
      onkeydown={handleKeyDown}
      onfocus={handleFocus}
      onblur={handleBlur}
      autocomplete="off"
      spellcheck={false}
    />

    {#if uiStore.isSearching}
      <svg class="search-spinner animate-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
      </svg>
    {/if}
  </div>

  <!-- Results dropdown -->
  {#if uiStore.searchOpen && uiStore.searchResults.length > 0}
    <ul id="global-search-results" class="search-results" role="listbox" aria-label={t('common.searchResults')}>
      {#each uiStore.searchResults as result, index (`${result.type}:${result.id}`)}
        {@const actionable = searchResultHref(result) !== null}
        <li role="presentation">
          <button
            id={`global-search-result-${index}`}
            type="button"
            class="search-result-item"
            class:active={index === activeIndex}
            role="option"
            tabindex="-1"
            disabled={!actionable}
            aria-selected={index === activeIndex}
            onmousedown={(e) => e.preventDefault()}
            onclick={() => handleSelect(result)}
          >
            <span class="search-result-text">
              <bdi class="search-result-title">{result.title}</bdi>
              {#if result.subtitle}
                <bdi class="search-result-subtitle">{result.subtitle}</bdi>
              {/if}
            </span>
            <span class="badge {typeBadgeClass(result.type)}">{typeLabel(result.type)}</span>
          </button>
        </li>
      {/each}
    </ul>
  {:else if uiStore.searchOpen && uiStore.searchQuery && !uiStore.isSearching}
    <div class="search-no-results">
      {t('common.noResults')}
    </div>
  {/if}
</div>

<style>
  .search-bar {
    position: relative;
    width: 280px;
  }

  .search-input-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-icon {
    position: absolute;
    inset-inline-start: var(--space-4);
    color: var(--icon-muted);
    pointer-events: none;
    flex-shrink: 0;
  }

  .search-input {
    padding-inline-start: var(--space-16);
    padding-inline-end: var(--space-16);
    height: 32px;
    font-size: var(--text-sm);
    background-color: var(--surface-input);
  }

  /* Remove native search clear button */
  .search-input::-webkit-search-cancel-button {
    display: none;
  }

  .search-spinner {
    position: absolute;
    inset-inline-end: var(--space-4);
    color: var(--icon-muted);
    pointer-events: none;
  }

  .search-results {
    position: absolute;
    top: calc(100% + var(--space-2));
    inset-inline-start: 0;
    width: 100%;
    min-width: 320px;
    background-color: var(--surface-modal);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--border-radius-lg);
    box-shadow: var(--shadow-xl);
    z-index: var(--z-tooltip);
    max-height: calc(100vh - 60px);
    overflow-y: auto;
    list-style: none;
    animation: scale-in var(--duration-fast) var(--ease-out) forwards;
    transform-origin: top center;
  }

  .search-result-item {
    width: 100%;
    text-align: start;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-4) var(--space-5);
    cursor: pointer;
    transition: background-color var(--duration-fast) var(--ease-out);
  }

  .search-result-item:disabled {
    cursor: default;
  }

  .search-result-item:enabled:hover,
  .search-result-item.active {
    background-color: var(--surface-hover);
  }

  .search-result-item.active {
    outline: 2px solid var(--border-focus, currentColor);
    outline-offset: -2px;
  }

  .search-result-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .search-result-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .search-result-subtitle {
    font-size: var(--text-xs);
    color: var(--text-tertiary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .search-no-results {
    padding: var(--space-6) var(--space-5);
    font-size: var(--text-sm);
    color: var(--text-tertiary);
    text-align: center;
  }
</style>
