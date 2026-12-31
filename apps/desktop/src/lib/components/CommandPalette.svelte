<script lang="ts">
  /**
   * Command palette: jump to workspace routes and search records.
   */

  import { t } from '$lib/i18n';
  import { globalSearch } from '$lib/api/search';
  import { WORKSPACE_NAV_SHORTCUTS } from '$lib/utils/keyboard';
  import { keyboardOverlayFocus } from '$lib/utils/keyboardOverlayFocus';
  import { mapGlobalSearchResultToSearchResult, searchResultHref } from '$lib/utils/searchResults';
  import type { SearchResult } from '$lib/stores/ui';
  import { navigateHash } from '$lib/utils/hashRouter';

  let {
    open = false,
    onclose,
    onnavigate,
  }: {
    open?: boolean;
    onclose?: () => void;
    onnavigate?: (href: string) => void;
  } = $props();

  let query = $state('');
  let completedSearch = $state<{ query: string; results: SearchResult[] } | null>(null);
  let navigating = false;

  const needle = $derived(query.trim());
  const recordResults = $derived(completedSearch?.query === needle ? completedSearch.results : null);

  const routes = $derived(
    WORKSPACE_NAV_SHORTCUTS.map((item) => ({
      href: item.href,
      label: routeLabel(item.href),
      key: item.key,
    }))
  );

  const filteredRoutes = $derived.by(() => {
    const lowerNeedle = needle.toLowerCase();
    return routes.filter((route) => route.label.toLowerCase().includes(lowerNeedle));
  });

  function routeLabel(href: string): string {
    switch (href) {
      case '/':
        return t('nav.dashboard');
      case '/leads':
        return t('nav.leads');
      case '/contacts':
        return t('nav.contacts');
      case '/organizations':
        return t('nav.organizations');
      case '/pipeline':
        return t('nav.pipeline');
      case '/activities':
        return t('nav.activities');
      case '/reports':
        return t('nav.reports');
      default:
        return href;
    }
  }

  function go(href: string) {
    if (onnavigate) {
      navigating = true;
      onnavigate(href);
    } else {
      navigateHash(href);
      onclose?.();
    }
  }

  $effect(() => {
    if (open) {
      navigating = false;
      query = '';
    }
  });

  $effect(() => {
    completedSearch = null;
    if (!open || needle.length < 2) return;

    const searchQuery = needle;
    let cancelled = false;
    const timer = setTimeout(async () => {
      let results: SearchResult[] = [];
      try {
        const found = await globalSearch(searchQuery, 8);
        results = found.map(mapGlobalSearchResultToSearchResult);
      } catch {
        // A failed search leaves the palette's workspace routes available.
      }
      if (!cancelled && open && needle === searchQuery) {
        completedSearch = { query: searchQuery, results };
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  function handleKeyDown(event: KeyboardEvent & { currentTarget: HTMLDivElement }) {
    if (event.isComposing || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onclose?.();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;

    const fromInput = event.target instanceof HTMLInputElement;
    const arrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
    if (!arrow && !(event.key === 'Enter' && fromInput)) return;

    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.palette-item'));
    if (!items.length) return;

    event.preventDefault();
    if (event.key === 'Enter') {
      items[0].click();
    } else {
      const current = items.findIndex((item) => item === event.target);
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const start = direction === 1 ? 0 : items.length - 1;
      const next = current === -1 ? start : (current + direction + items.length) % items.length;
      items[next].focus();
    }
  }
</script>

{#snippet resultLabel(result: SearchResult)}
  <span>
    <strong><bdi>{result.title}</bdi></strong>
    {#if result.subtitle}
      <bdi class="palette-sub">{result.subtitle}</bdi>
    {/if}
  </span>
{/snippet}

{#if open}
  <div
    class="palette-backdrop"
    role="presentation"
    onclick={(event) => { if (event.target === event.currentTarget) onclose?.(); }}
    onkeydown={handleKeyDown}
  >
    <div
      class="palette"
      role="dialog"
      aria-modal="true"
      aria-labelledby="command-palette-title"
      data-testid="command-palette"
      tabindex="-1"
      use:keyboardOverlayFocus={() => !navigating}
    >
      <h2 id="command-palette-title" class="palette-title">{t('commandPalette.title')}</h2>
      <input
        id="command-palette-input"
        class="input palette-input"
        bind:value={query}
        type="search"
        placeholder={t('commandPalette.placeholder')}
        aria-label={t('commandPalette.placeholder')}
        autocomplete="off"
        spellcheck={false}
      />

      <p class="palette-section">{t('commandPalette.routes')}</p>
      <ul class="palette-list">
        {#each filteredRoutes as route (route.href)}
          <li>
            <button class="palette-item" type="button" onclick={() => go(route.href)}>
              <span>{route.label}</span>
              <kbd>{route.key}</kbd>
            </button>
          </li>
        {/each}
      </ul>

      {#if needle.length >= 2}
        <p class="palette-section">{t('commandPalette.records')}</p>
        {#if recordResults === null}
          <p class="palette-empty">{t('common.loading')}</p>
        {:else if recordResults.length === 0}
          <p class="palette-empty">{t('commandPalette.noResults')}</p>
        {:else}
          <ul class="palette-list">
            {#each recordResults as result (`${result.type}:${result.id}`)}
              {@const href = searchResultHref(result)}
              <li>
                {#if href}
                  <button class="palette-item" type="button" onclick={() => go(href)}>
                    {@render resultLabel(result)}
                  </button>
                {:else}
                  <div class="palette-result">{@render resultLabel(result)}</div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
    </div>
  </div>
{/if}

<style>
  .palette-backdrop {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 12vh var(--space-6) var(--space-6);
    background: var(--surface-overlay);
  }

  .palette {
    width: min(520px, 100%);
    max-height: calc(88vh - var(--space-6));
    overflow-y: auto;
    background: var(--surface-app);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-lg);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.18);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .palette > * {
    flex-shrink: 0;
  }

  .palette-title {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
  }

  .palette-input {
    width: 100%;
  }

  .palette-section {
    margin: var(--space-2) 0 0;
    font-size: var(--text-xs);
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .palette-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 240px;
    overflow-y: auto;
  }

  .palette-item,
  .palette-result {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    text-align: start;
    overflow-wrap: anywhere;
  }

  .palette-item {
    cursor: pointer;
  }

  .palette-item:hover,
  .palette-item:focus-visible {
    background: var(--surface-active);
    outline-offset: -2px;
  }

  .palette-sub {
    display: block;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .palette-empty {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }

  kbd {
    font-size: var(--text-xs);
    color: var(--text-secondary);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 0 var(--space-2);
  }
</style>
