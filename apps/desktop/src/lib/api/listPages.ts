export async function collectPages<Row extends { id: string }>(
  pageSize: number,
  loadPage: (offset: number, limit: number) => Promise<Row[]>,
  signal?: AbortSignal,
): Promise<Row[]> {
  const rows: Row[] = [];
  const seen = new Set<string>();
  const checkCancelled = () => {
    if (signal?.aborted) throw new DOMException('List load cancelled', 'AbortError');
  };
  checkCancelled();
  for (let offset = 0; ; offset += pageSize) {
    const page = await loadPage(offset, pageSize);
    checkCancelled();
    if (page.length > pageSize) {
      throw new Error('List response exceeded the requested page size');
    }
    for (const row of page) {
      if (seen.has(row.id)) {
        throw new Error('List returned overlapping pages; reload to get the complete list');
      }
      seen.add(row.id);
      rows.push(row);
    }
    if (page.length < pageSize) {
      return rows;
    }
  }
}
