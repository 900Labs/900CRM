// @vitest-environment jsdom

import { flushSync } from 'svelte';
import { toStore } from 'svelte/store';
import { expect, it } from 'vitest';
import { uiStore } from './ui.svelte';

it('keeps the loading indicator active until every flag has cleared', () => {
  const states: boolean[] = [];
  const unsubscribe = toStore(() => uiStore.isLoading).subscribe((loading) => states.push(loading));

  try {
    flushSync(() => uiStore.setLoading('contacts'));
    expect(states).toEqual([false, true]);

    flushSync(() => uiStore.setLoading('deals'));
    flushSync(() => uiStore.clearLoading('contacts'));
    expect(states).toEqual([false, true]);

    flushSync(() => uiStore.clearLoading('deals'));
    expect(states).toEqual([false, true, false]);
  } finally {
    unsubscribe();
    uiStore.clearLoading('contacts');
    uiStore.clearLoading('deals');
  }
});
