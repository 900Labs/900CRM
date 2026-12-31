<script lang="ts" generics="T">
  import { tick, untrack, type Snippet } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { clampScrollTop, measuredWindow, rowIndexAtOffset, rowOffsets } from '$lib/utils/virtualWindow';

  let {
    items,
    itemKey,
    label,
    pinnedKey = null,
    resetKey = '',
    itemHeight = 120,
    overscan = 6,
    children,
  }: {
    items: T[];
    itemKey: (item: T) => string;
    label: string;
    pinnedKey?: string | null;
    resetKey?: string;
    itemHeight?: number;
    overscan?: number;
    children: Snippet<[T, number]>;
  } = $props();

  let root = $state<HTMLDivElement>();
  let scrollTop = $state(0);
  let viewportHeight = $state(400);
  let focusedKey = $state<string | null>(null);
  let previousResetKey: string | undefined;
  let measurementObserver: ResizeObserver | undefined;
  let scrollRequest = 0;
  const measuredHeights = new SvelteMap<string, number>();
  const mountedRows = new WeakMap<Element, string>();

  const keys = $derived(items.map(itemKey));
  const indexByKey = $derived(new Map(keys.map((key, index) => [key, index])));
  const offsets = $derived(rowOffsets(keys, measuredHeights, itemHeight));
  const totalHeight = $derived(offsets[offsets.length - 1]);
  const windowed = $derived(measuredWindow(offsets, scrollTop, viewportHeight, overscan));
  const firstVisible = $derived(windowed.start);
  const endVisible = $derived(windowed.end);
  const visibleIndexes = $derived.by(() => {
    const indexes = Array.from({ length: endVisible - firstVisible }, (_, offset) => firstVisible + offset);
    // Keeping these two rows mounted preserves DOM identity as the window moves.
    for (const key of [focusedKey, pinnedKey]) {
      if (key === null) continue;
      const index = indexByKey.get(key);
      if (index !== undefined && !indexes.includes(index)) indexes.push(index);
    }
    return indexes.sort((left, right) => left - right);
  });

  function measureRow(element: HTMLElement, key: string) {
    mountedRows.set(element, key);
    measurementObserver?.observe(element, { box: 'border-box' });
    return {
      destroy() {
        measurementObserver?.unobserve(element);
        mountedRows.delete(element);
      },
    };
  }

  async function scrollTo(next: number) {
    const request = ++scrollRequest;
    scrollTop = clampScrollTop(next, viewportHeight, totalHeight);
    // Apply after the updated spacer is in the DOM, so the browser clamps to
    // the same scroll range as the virtual window.
    await tick();
    if (request === scrollRequest && root) root.scrollTop = scrollTop;
  }

  function handleScroll(event: Event) {
    const top = (event.currentTarget as HTMLElement).scrollTop;
    if (top === scrollTop) return;
    scrollRequest++;
    scrollTop = top;
  }

  $effect(() => {
    if (previousResetKey === undefined) {
      previousResetKey = resetKey;
    } else if (resetKey !== previousResetKey) {
      previousResetKey = resetKey;
      focusedKey = null;
      untrack(() => void scrollTo(0));
    }
  });

  $effect(() => {
    const maximum = Math.max(0, totalHeight - viewportHeight);
    untrack(() => {
      if (scrollTop > maximum) void scrollTo(maximum);
    });
  });

  $effect(() => {
    if (!root || typeof ResizeObserver === 'undefined') return;

    const element = root;
    let width = element.clientWidth;
    if (element.clientHeight > 0) viewportHeight = element.clientHeight;
    // Applying offsets may mount more rows and change the observed viewport.
    // Finish observer delivery before changing layout, keeping the latest size
    // for each element if more notifications arrive before the next paint.
    const pending = new SvelteMap<Element, ResizeObserverEntry>();
    let frame: number | undefined;
    function applyMeasurements() {
      frame = undefined;
      const viewport = pending.get(element);
      const nextWidth = viewport?.contentRect.width ?? width;
      const nextViewportHeight = viewport?.contentRect.height || viewportHeight;
      const previousMaximum = Math.max(0, totalHeight - viewportHeight);
      const previousTop = clampScrollTop(element.scrollTop, viewportHeight, totalHeight);
      const wasAtBottom = previousMaximum > 1 && previousTop >= previousMaximum - 1;
      const anchor = rowIndexAtOffset(offsets, previousTop);
      const anchorOffset = previousTop - offsets[anchor];
      const widthChanged = nextWidth !== width;
      let layoutChanged = widthChanged || nextViewportHeight !== viewportHeight;
      if (widthChanged) measuredHeights.clear();
      width = nextWidth;

      for (const entry of pending.values()) {
        const key = mountedRows.get(entry.target);
        if (key === undefined) continue;
        const height = entry.borderBoxSize?.[0]?.blockSize ?? (entry.target as HTMLElement).offsetHeight;
        if (height <= 0 || Math.abs(height - (measuredHeights.get(key) ?? 0)) < 0.1) continue;
        measuredHeights.set(key, height);
        layoutChanged = true;
      }

      pending.clear();
      if (!layoutChanged) return;
      viewportHeight = nextViewportHeight;
      const currentAnchor = anchor < items.length
        ? offsets[anchor] + Math.min(anchorOffset, offsets[anchor + 1] - offsets[anchor])
        : 0;
      void scrollTo(wasAtBottom ? totalHeight : currentAnchor);
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) pending.set(entry.target, entry);
      frame ??= requestAnimationFrame(applyMeasurements);
    });
    measurementObserver = observer;
    observer.observe(element);
    for (const row of element.querySelectorAll('[data-virtual-index]')) {
      if (mountedRows.has(row)) observer.observe(row, { box: 'border-box' });
    }
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      pending.clear();
      measurementObserver = undefined;
    };
  });

  function indexOfEventTarget(target: EventTarget | null): number | undefined {
    if (!(target instanceof Element)) return undefined;
    const row = target.closest<HTMLElement>('[data-virtual-index]');
    return row ? Number(row.dataset.virtualIndex) : undefined;
  }

  function handleFocusIn(event: FocusEvent) {
    const index = indexOfEventTarget(event.target);
    focusedKey = index === undefined ? null : keys[index] ?? null;
  }

  function handleFocusOut(event: FocusEvent) {
    if (!(event.relatedTarget instanceof Node) || !root?.contains(event.relatedTarget)) focusedKey = null;
  }

  async function handleKeydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || items.length === 0) return;
    const focusedIndex = indexOfEventTarget(event.target);
    // Native controls other than the row button retain their own key behavior.
    if (event.target !== root && !(event.target instanceof HTMLButtonElement)) return;

    const current = focusedIndex ?? rowIndexAtOffset(offsets, scrollTop);
    let index: number;
    switch (event.key) {
      case 'ArrowDown': index = focusedIndex === undefined ? current : current + 1; break;
      case 'ArrowUp': index = current - 1; break;
      case 'Home': index = 0; break;
      case 'End': index = items.length - 1; break;
      case 'PageDown': index = Math.max(current + 1, rowIndexAtOffset(offsets, offsets[current] + viewportHeight)); break;
      case 'PageUp': index = Math.min(current - 1, rowIndexAtOffset(offsets, offsets[current] - viewportHeight)); break;
      default: return;
    }

    event.preventDefault();
    index = Math.max(0, Math.min(items.length - 1, index));
    focusedKey = keys[index];
    const top = offsets[index];
    const bottom = offsets[index + 1];
    if (top < scrollTop || bottom - top > viewportHeight) {
      await scrollTo(top);
    } else if (bottom > scrollTop + viewportHeight) {
      await scrollTo(bottom - viewportHeight);
    } else {
      await tick();
    }
    root?.querySelector<HTMLButtonElement>(`[data-virtual-index="${index}"] button`)?.focus({ preventScroll: true });
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (The scrollable list offers keyboard access to unmounted rows.) -->
<div
  class="virtual-list"
  bind:this={root}
  role="list"
  aria-label={label}
  aria-keyshortcuts="ArrowUp ArrowDown Home End PageUp PageDown"
  tabindex="0"
  onscroll={handleScroll}
  onfocusin={handleFocusIn}
  onfocusout={handleFocusOut}
  onkeydown={handleKeydown}
  data-testid="virtual-list"
>
  <div class="virtual-list-spacer" role="presentation" style:height={`${totalHeight}px`}>
    {#each visibleIndexes as index (keys[index])}
      <div
        class="virtual-list-row"
        role="listitem"
        aria-posinset={index + 1}
        aria-setsize={items.length}
        data-virtual-index={index}
        style:inset-block-start={`${offsets[index]}px`}
        use:measureRow={keys[index]}
      >
        {@render children(items[index], index)}
      </div>
    {/each}
  </div>
</div>

<style>
  .virtual-list {
    flex: 1;
    min-height: 80px;
    overflow-y: auto;
    overflow-x: hidden;
    overflow-anchor: none;
    scrollbar-gutter: stable;
  }

  .virtual-list:focus-visible {
    outline-offset: -2px;
  }

  .virtual-list-spacer {
    position: relative;
    inline-size: 100%;
  }

  .virtual-list-row {
    position: absolute;
    inset-inline: 0;
    padding-block-end: var(--space-3);
  }
</style>
