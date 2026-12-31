/**
 * Compute visible index ranges and scroll offsets without walking the list on scroll.
 */

export interface VirtualWindow {
  start: number;
  end: number;
  paddingTop: number;
  paddingBottom: number;
  visibleCount: number;
}

export function clampScrollTop(scrollTop: number, viewportHeight: number, totalHeight: number): number {
  return Math.min(Math.max(0, scrollTop), Math.max(0, totalHeight - Math.max(0, viewportHeight)));
}

export function visibleWindow(
  itemCount: number,
  scrollTop: number,
  viewportHeight: number,
  itemHeight: number,
  overscan = 6,
): VirtualWindow {
  const count = Math.max(0, Math.trunc(itemCount));
  const height = Math.max(1, itemHeight);
  const view = Math.max(1, viewportHeight);
  const extra = Math.max(0, Math.trunc(overscan));
  const top = clampScrollTop(scrollTop, view, count * height);
  const start = Math.max(0, Math.floor(top / height) - extra);
  const end = Math.min(count, Math.ceil((top + view) / height) + extra);

  return {
    start,
    end,
    paddingTop: start * height,
    paddingBottom: Math.max(0, count - end) * height,
    visibleCount: end - start,
  };
}

export function rowOffsets(keys: string[], heights: ReadonlyMap<string, number>, estimate: number): number[] {
  const offsets = [0];
  for (const key of keys) {
    offsets.push(offsets[offsets.length - 1] + Math.max(1, heights.get(key) ?? estimate));
  }
  return offsets;
}

/** Index of the first row boundary at or after the given scroll offset. */
function lowerBound(offsets: number[], value: number): number {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function rowIndexAtOffset(offsets: number[], offset: number): number {
  const boundary = lowerBound(offsets, offset);
  return Math.max(0, Math.min(offsets.length - 2, offsets[boundary] > offset ? boundary - 1 : boundary));
}

export function measuredWindow(
  offsets: number[],
  scrollTop: number,
  viewportHeight: number,
  overscan = 6,
): { start: number; end: number } {
  const count = offsets.length - 1;
  const extra = Math.max(0, Math.trunc(overscan));
  const view = Math.max(1, viewportHeight);
  const top = clampScrollTop(scrollTop, view, offsets[count]);
  return {
    start: Math.max(0, rowIndexAtOffset(offsets, top) - extra),
    end: Math.min(count, lowerBound(offsets, top + view) + extra),
  };
}
