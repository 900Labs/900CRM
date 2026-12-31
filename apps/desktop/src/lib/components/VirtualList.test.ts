// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import VirtualList from './VirtualList.svelte';

const items = Array.from({ length: 501 }, (_, index) => ({ id: `Deal ${index + 1}` }));
const DealList = VirtualList<typeof items[number]>;
const itemKey = (item: { id: string }) => item.id;
const children = createRawSnippet<[typeof items[number], number]>((item) => ({
  render: () => `<button type="button">${item().id}</button>`,
}));
const baseProps = { items, itemKey, label: 'Lead', children, resetKey: 'all' };

function findRow(index: number) {
  return document.querySelector<HTMLElement>(`[data-virtual-index="${index}"]`)!;
}

describe('VirtualList', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('positions rendered rows using measurements instead of a fixed card height', async () => {
    let notify: ResizeObserverCallback | undefined;
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) { notify = callback; }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    const { unmount } = render(DealList, baseProps);
    const frame = vi.fn((_callback: FrameRequestCallback) => 73);
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', frame);
    vi.stubGlobal('cancelAnimationFrame', cancel);

    const root = screen.getByRole('list', { name: 'Lead' });
    const before = findRow(2).style.insetBlockStart;
    const entries = [
      { target: root, contentRect: { width: 250, height: 300 } },
      { target: findRow(0), borderBoxSize: [{ blockSize: 175 }] },
      { target: findRow(1), borderBoxSize: [{ blockSize: 86 }] },
    ];
    notify?.(entries as unknown as ResizeObserverEntry[], {} as ResizeObserver);
    notify?.([{ target: findRow(0), borderBoxSize: [{ blockSize: 180 }] }] as unknown as ResizeObserverEntry[], {} as ResizeObserver);
    await tick();
    expect(frame).toHaveBeenCalledTimes(1);
    expect(findRow(2).style.insetBlockStart).toBe(before);
    frame.mock.calls[0][0](0);
    await tick();
    expect(findRow(2).style.insetBlockStart).toBe('266px');
    expect(findRow(2).getAttribute('aria-posinset')).toBe('3');
    expect(findRow(2).getAttribute('aria-setsize')).toBe('501');
    expect(screen.getAllByRole('listitem').length).toBeLessThan(20);
    notify?.(entries as unknown as ResizeObserverEntry[], {} as ResizeObserver);
    unmount();
    expect(cancel).toHaveBeenCalledWith(73);
  });

  it('keeps focus and drag identity on scroll and resets to the filtered result', async () => {
    const { rerender } = render(DealList, { ...baseProps, pinnedKey: 'Deal 2' });
    const root = screen.getByRole('list', { name: 'Lead' });
    const first = screen.getByRole('button', { name: /^Deal 1$/ });
    const dragged = screen.getByRole('button', { name: /^Deal 2$/ });
    first.focus();
    root.scrollTop = 100_000;
    await fireEvent.scroll(root);

    expect(await screen.findByRole('button', { name: 'Deal 501' })).toBeTruthy();
    expect(document.activeElement).toBe(first);
    expect(screen.getByRole('button', { name: /^Deal 2$/ })).toBe(dragged);
    expect(screen.getAllByRole('listitem').length).toBeLessThan(20);

    await rerender({ items: items.slice(99, 101), pinnedKey: null, resetKey: 'filtered' });
    expect(root.scrollTop).toBe(0);
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Deal 100', 'Deal 101']);
  });

  it('reaches unmounted cards by keyboard and moves back to the first card', async () => {
    render(DealList, baseProps);
    const root = screen.getByRole('list', { name: 'Lead' });
    root.focus();
    await fireEvent.keyDown(root, { key: 'End' });
    const last = await screen.findByRole('button', { name: 'Deal 501' });
    await waitFor(() => expect(document.activeElement).toBe(last));

    await fireEvent.keyDown(last, { key: 'ArrowUp' });
    const previous = screen.getByRole('button', { name: 'Deal 500' });
    await waitFor(() => expect(document.activeElement).toBe(previous));

    await fireEvent.keyDown(previous, { key: 'Home' });
    const first = await screen.findByRole('button', { name: /^Deal 1$/ });
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it('clamps the scroll when records are removed without changing filters', async () => {
    const { rerender } = render(DealList, baseProps);
    const root = screen.getByRole('list', { name: 'Lead' });
    root.scrollTop = 100_000;
    await fireEvent.scroll(root);
    expect(await screen.findByRole('button', { name: 'Deal 501' })).toBeTruthy();

    await rerender({ items: items.slice(0, 3) });
    expect(root.scrollTop).toBe(0);
    expect(screen.getAllByRole('listitem').length).toBe(3);
  });
});
