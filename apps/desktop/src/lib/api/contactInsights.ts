import { invoke } from '@tauri-apps/api/core';
import { activityDueTimestamp, isActivityOverdue } from '$lib/utils/activityDue';
import { deriveContactHealth, type ContactHealth } from '$lib/utils/contactWorkspace';

interface PendingRow {
  contact_id: string;
  activity_id: string;
  title: string;
  due_date: string | null;
  created_at: string;
}
interface InsightPage {
  open_deal_contact_ids: string[];
  pending: PendingRow[];
  next_cursor: string | null;
}
export interface ListContactInsight {
  health: ContactHealth;
  nextActivity: { subject: string; dueDate: string | null } | null;
}

// Restore the old database order when parsed timestamps are equal.
function compareLegacyRows(a: PendingRow, b: PendingRow): number {
  const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
  if (a.due_date === null && b.due_date !== null) return 1;
  if (b.due_date === null && a.due_date !== null) return -1;
  return compare(a.due_date ?? '', b.due_date ?? '') || compare(b.created_at, a.created_at) || compare(a.activity_id, b.activity_id);
}

// Keep only the best candidates for each contact, even when a contact has many activities.
export async function listContactInsights(ids: string[], shouldContinue = () => true): Promise<Record<string, ListContactInsight>> {
  const uniqueIds = [...new Set(ids)];
  const result: Record<string, ListContactInsight> = {};
  for (let start = 0; start < uniqueIds.length; start += 100) {
    const contact_ids = uniqueIds.slice(start, start + 100);
    const open = new Set<string>();
    type Candidate = { row: PendingRow; legacyTime: number; nextTime: number };
    const best = new Map<string, { next: Candidate; overdue?: Candidate }>();
    let cursor: string | null = null;
    const seenCursors = new Set<string>();
    for (;;) {
      if (!shouldContinue()) throw new Error('Contact insight request cancelled');
      const page: InsightPage = await invoke<InsightPage>('list_contact_insights', { contact_ids, cursor, limit: 500 });
      if (!shouldContinue()) throw new Error('Contact insight request cancelled');
      for (const id of page.open_deal_contact_ids) open.add(id);
      for (const row of page.pending) {
        const parsed = Date.parse(row.due_date ?? '');
        const candidate: Candidate = { row, legacyTime: activityDueTimestamp(row.due_date) ?? 0,
          nextTime: Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER };
        const overdue = isActivityOverdue(row.due_date, false);
        const existing = best.get(row.contact_id);
        if (!existing) {
          best.set(row.contact_id, { next: candidate, overdue: overdue ? candidate : undefined });
          continue;
        }
        if (candidate.nextTime < existing.next.nextTime ||
            (candidate.nextTime === existing.next.nextTime &&
              (candidate.legacyTime < existing.next.legacyTime ||
               (candidate.legacyTime === existing.next.legacyTime && compareLegacyRows(row, existing.next.row) < 0)))) {
          existing.next = candidate;
        }
        if (overdue && (!existing.overdue || (candidate.legacyTime < existing.overdue.legacyTime ||
              (candidate.legacyTime === existing.overdue.legacyTime && compareLegacyRows(row, existing.overdue.row) < 0)))) {
          existing.overdue = candidate;
        }
      }
      if (page.next_cursor === null) break;
      if (typeof page.next_cursor !== 'string' || !page.next_cursor || seenCursors.has(page.next_cursor)) {
        throw new Error('Invalid or non-progressing contact insight cursor');
      }
      seenCursors.add(page.next_cursor);
      cursor = page.next_cursor;
    }
    for (const id of contact_ids) {
      const candidate = best.get(id);
      const nextActivity = candidate ? { subject: candidate.next.row.title, dueDate: candidate.next.row.due_date } : null;
      const overdue = candidate?.overdue ? { subject: candidate.overdue.row.title } : null;
      result[id] = {
        health: deriveContactHealth({ isLoading: false, openDealCount: open.has(id) ? 1 : 0,
          pendingActivities: nextActivity ? [nextActivity] : [], overdueActivities: overdue ? [overdue] : [], nextActivity }),
        nextActivity,
      };
    }
  }
  return result;
}
