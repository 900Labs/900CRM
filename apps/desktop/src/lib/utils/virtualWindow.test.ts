import { describe, expect, it } from 'vitest';

import { measuredWindow, rowIndexAtOffset, rowOffsets, visibleWindow } from './virtualWindow';

describe('visibleWindow', () => {
  it('returns an empty window for an empty list', () => {
    expect(visibleWindow(0, 0, 400, 100, 4)).toEqual({
      start: 0,
      end: 0,
      paddingTop: 0,
      paddingBottom: 0,
      visibleCount: 0,
    });
  });

  it('windows a long column so only a slice is in the DOM range', () => {
    const window = visibleWindow(2000, 8000, 400, 100, 4);

    expect(window.start).toBe(76);
    expect(window.end).toBe(88);
    expect(window.visibleCount).toBe(12);
    expect(window.paddingTop).toBe(7600);
    expect(window.paddingBottom).toBe((2000 - 88) * 100);
    expect(window.visibleCount).toBeLessThan(2000);
  });

  it('clamps the last page to the item count', () => {
    const window = visibleWindow(10, 900, 400, 100, 2);
    expect(window.end).toBe(10);
    expect(window.start).toBeGreaterThanOrEqual(0);
    expect(window.start).toBeLessThanOrEqual(window.end);
  });

  it('covers the partial trailing row and clamps stale offsets after a filter', () => {
    expect(visibleWindow(501, 39, 100, 100, 0)).toMatchObject({ start: 0, end: 2 });
    expect(visibleWindow(501, 999_999, 400, 100, 4)).toMatchObject({ start: 493, end: 501 });
    expect(visibleWindow(3, 999_999, 400, 100, 0)).toMatchObject({ start: 0, end: 3 });
  });
});

describe('measuredWindow', () => {
  it('fits bounded ranges around rows with uneven heights', () => {
    const ids = Array.from({ length: 501 }, (_, index) => String(index));
    const offsets = rowOffsets(ids, new Map([['0', 180], ['1', 86], ['500', 190]]), 120);

    expect(offsets.slice(0, 4)).toEqual([0, 180, 266, 386]);
    expect(rowIndexAtOffset(offsets, 179)).toBe(0);
    expect(rowIndexAtOffset(offsets, 180)).toBe(1);
    expect(measuredWindow(offsets, 179, 100, 0)).toEqual({ start: 0, end: 3 });
    expect(measuredWindow(offsets, 999_999, 250, 1)).toEqual({ start: 498, end: 501 });
    expect(measuredWindow([0, 180, 266], 999_999, 250, 1)).toEqual({ start: 0, end: 2 });
  });
});
