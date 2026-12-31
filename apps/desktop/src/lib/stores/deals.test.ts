// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deal, DealsByStage } from '$lib/api/deals';

const api = vi.hoisted(() => ({
  listDealsByStage: vi.fn(), createDeal: vi.fn(), updateDeal: vi.fn(),
  moveDealStage: vi.fn(), deleteDeal: vi.fn(),
}));
vi.mock('$lib/api/deals', async (importOriginal) => ({
  ...await importOriginal<typeof import('$lib/api/deals')>(), ...api,
}));
vi.mock('$lib/i18n', () => ({ t: (key: string) => key }));
vi.mock('$lib/stores/ui', () => ({ uiStore: { toastError: vi.fn(), toastSuccess: vi.fn() } }));

import { dealStore } from './deals.svelte';

const deal = { id: 'one', name: 'Original', stage: 'lead', value: 100 } as Deal;
const board = (): DealsByStage => ({
  lead: [deal], qualified: [], proposal: [], negotiation: [], closedWon: [], closedLost: [],
});

describe('pipeline board store', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    dealStore.dealsByStage = board();
    dealStore.deals = [deal];
    dealStore.selectedDeal = null;
    api.listDealsByStage.mockResolvedValue(board());
  });

  it('replaces the board on create, edit, and delete', async () => {
    const created = { ...deal, id: 'two', name: 'New' };
    api.createDeal.mockResolvedValue(created);
    const original = dealStore.dealsByStage;
    await dealStore.createDeal({} as never);
    expect(dealStore.dealsByStage).not.toBe(original);
    expect(dealStore.dealsByStage.lead.map((item) => item.name)).toEqual(['Original', 'New']);

    const edited = { ...deal, name: 'Edited' };
    api.updateDeal.mockResolvedValue(edited);
    api.listDealsByStage.mockResolvedValue({ ...board(), lead: [edited, created] });
    await dealStore.updateDeal(deal.id, {});
    expect(dealStore.dealsByStage.lead[0].name).toBe('Edited');

    api.deleteDeal.mockResolvedValue(undefined);
    await dealStore.deleteDeal(deal.id);
    expect(dealStore.dealsByStage.lead.map((item) => item.id)).toEqual(['two']);
  });

  it('replaces the board on an optimistic move and restores it when the move fails', async () => {
    let rejectMove!: (error: Error) => void;
    api.moveDealStage.mockReturnValue(new Promise((_resolve, reject) => { rejectMove = reject; }));
    const original = dealStore.dealsByStage;
    const pending = dealStore.moveDealStage(deal.id, 'qualified');
    expect(dealStore.dealsByStage).not.toBe(original);
    expect(dealStore.dealsByStage.lead).toEqual([]);
    expect(dealStore.dealsByStage.qualified[0].stage).toBe('qualified');
    rejectMove(new Error('offline'));
    await expect(pending).rejects.toThrow('offline');
    expect(dealStore.dealsByStage.lead).toEqual([deal]);
    expect(dealStore.dealsByStage.qualified).toEqual([]);
  });
});
