export function keyedItems<T>(items: readonly T[]) {
  const seenIds = new Set<string>();
  const duplicateIds = new Set<string>();
  const ids = items.map((item) => {
    const id = item !== null && typeof item === 'object' ? (item as { id?: unknown }).id : undefined;
    if (typeof id !== 'string' && typeof id !== 'number') return undefined;

    const key = `id:${typeof id}:${id}`;
    if (seenIds.has(key)) duplicateIds.add(key);
    seenIds.add(key);
    return key;
  });

  const usedKeys = new Set<unknown>();
  return items.map((item, index) => {
    const id = ids[index];
    const fallback = typeof item === 'string' || typeof item === 'number'
      ? `value:${typeof item}:${item}`
      : item;
    const identity = id !== undefined && !duplicateIds.has(id) ? id : fallback;

    // Repeated references or values have no separate identity to preserve.
    const key = usedKeys.has(identity) ? Symbol() : identity;
    usedKeys.add(identity);
    return { item, key };
  });
}
