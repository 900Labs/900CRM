/**
 * src/lib/stores/deals.svelte.ts — Deal/pipeline state management for 900CRM.
 *
 * @module stores/deals
 */

import {
  listAllDeals,
  listDealsByStage,
  createDeal,
  updateDeal,
  moveDealStage,
  deleteDeal,
  getPipelineSummary,
  DEAL_STAGES,
} from '$lib/api/deals';
import { t } from '$lib/i18n';
import type {
  Deal,
  CreateDealPayload,
  UpdateDealPayload,
  DealsByStage,
  DealStage,
  PipelineSummary,
  ListDealsParams,
} from '$lib/api/deals';
import { uiStore } from './ui';

// ─────────────────────────────────────────────────────────────────────────────
// DealStore
// ─────────────────────────────────────────────────────────────────────────────

class DealStore {
  // ── State ───────────────────────────────────────────────────────────────────

  /** Flat list of all deals (for list views). */
  deals = $state<Deal[]>([]);

  /** Deals grouped by stage (for Kanban). Replace the board when it changes. */
  dealsByStage = $state.raw<DealsByStage>({
    lead: [],
    qualified: [],
    proposal: [],
    negotiation: [],
    closedWon: [],
    closedLost: [],
  });

  /** Currently selected deal. */
  selectedDeal = $state<Deal | null>(null);

  /** Pipeline summary stats. */
  summary = $state<PipelineSummary | null>(null);

  /** Whether the pipeline is loading. */
  isLoading = $state<boolean>(false);

  /** Whether a save/move is in progress. */
  isSaving = $state<boolean>(false);

  // ── Actions ─────────────────────────────────────────────────────────────────

  /**
   * Load all deals and group them by stage.
   */
  async loadDeals(params: ListDealsParams = {}): Promise<void> {
    this.isLoading = true;
    try {
      this.deals = await listAllDeals(params);
    } catch (err) {
      uiStore.toastError(t('errors.loadNamed', { name: t('entities.deal') }));
      throw err;
    } finally {
      this.isLoading = false;
    }
  }

  /**
   * Load deals grouped by pipeline stage (for Kanban board).
   */
  async loadPipelineBoard(): Promise<void> {
    this.isLoading = true;
    try {
      this.dealsByStage = await listDealsByStage();
    } catch (err) {
      uiStore.toastError(t('errors.loadNamed', { name: t('deals.title') }));
      throw err;
    } finally {
      this.isLoading = false;
    }
  }

  /**
   * Load pipeline summary statistics.
   */
  async loadPipelineSummary({ requireFresh = false } = {}): Promise<void> {
    try {
      this.summary = await getPipelineSummary();
    } catch (err) {
      if (requireFresh) throw err;
      console.error('[deals] Failed to load summary:', err);
    }
  }

  /**
   * Create a new deal.
   *
   * @param data  Deal creation payload
   * @returns     The created Deal
   */
  async createDeal(data: CreateDealPayload): Promise<Deal> {
    this.isSaving = true;
    try {
      const deal = await createDeal(data);

      // Insert optimistically into the right stage column
      this.dealsByStage = {
        ...this.dealsByStage,
        [deal.stage]: [...this.dealsByStage[deal.stage], deal],
      };
      this.deals = [...this.deals, deal];

      uiStore.toastSuccess(t('toasts.created', { name: t('entities.deal') }));
      return deal;
    } catch (err) {
      uiStore.toastError(t('errors.createNamed', { name: t('entities.deal') }));
      throw err;
    } finally {
      this.isSaving = false;
    }
  }

  /**
   * Update an existing deal.
   *
   * @param id    Deal UUID
   * @param data  Fields to update
   */
  async updateDeal(id: string, data: UpdateDealPayload): Promise<Deal> {
    this.isSaving = true;
    try {
      const deal = await updateDeal(id, data);

      this.deals = this.deals.map((d) => (d.id === id ? deal : d));

      if (this.selectedDeal?.id === id) {
        this.selectedDeal = deal;
      }

      // Refresh stage grouping
      await this.loadPipelineBoard();

      uiStore.toastSuccess(t('toasts.updated', { name: t('entities.deal') }));
      return deal;
    } catch (err) {
      uiStore.toastError(t('errors.updateNamed', { name: t('entities.deal') }));
      throw err;
    } finally {
      this.isSaving = false;
    }
  }

  /**
   * Move a deal to a different stage (optimistic, then backend sync).
   *
   * @param id       Deal UUID
   * @param toStage  Destination stage
   */
  async moveDealStage(id: string, toStage: DealStage): Promise<Deal> {
    const boardDeal = Object.values(this.dealsByStage).flat().find((deal) => deal.id === id);
    if (boardDeal && boardDeal.stage !== toStage) {
      this.replaceBoardDeal({ ...boardDeal, stage: toStage });
    }

    try {
      const updatedDeal = await moveDealStage(id, toStage);
      this.replaceBoardDeal(updatedDeal);
      this.deals = this.deals.map((deal) => deal.id === id ? updatedDeal : deal);
      if (this.selectedDeal?.id === id) this.selectedDeal = updatedDeal;
      return updatedDeal;
    } catch (err) {
      if (boardDeal && boardDeal.stage !== toStage) this.replaceBoardDeal(boardDeal);
      uiStore.toastError(t('errors.moveNamed', { name: t('entities.deal') }));
      throw err;
    }
  }

  private replaceBoardDeal(deal: Deal): void {
    const board = this.dealsByStage;
    const fromStage = DEAL_STAGES.find((stage) => board[stage].some((row) => row.id === deal.id));
    if (!fromStage) return;

    this.dealsByStage = fromStage === deal.stage
      ? { ...board, [fromStage]: board[fromStage].map((row) => row.id === deal.id ? deal : row) }
      : {
          ...board,
          [fromStage]: board[fromStage].filter((row) => row.id !== deal.id),
          [deal.stage]: [...board[deal.stage], deal],
        };
  }

  /**
   * Delete a deal.
   *
   * @param id  Deal UUID
   */
  async deleteDeal(id: string): Promise<void> {
    try {
      await deleteDeal(id);
      this.deals = this.deals.filter((d) => d.id !== id);

      // Remove from stage grouping
      const updated = { ...this.dealsByStage };
      for (const stage of Object.keys(updated) as DealStage[]) {
        updated[stage] = updated[stage].filter((d) => d.id !== id);
      }
      this.dealsByStage = updated;

      if (this.selectedDeal?.id === id) {
        this.selectedDeal = null;
      }

      uiStore.toastSuccess(t('toasts.deleted', { name: t('entities.deal') }));
    } catch (err) {
      uiStore.toastError(t('errors.deleteNamed', { name: t('entities.deal') }));
      throw err;
    }
  }

  /** Set the selected deal. */
  selectDeal(deal: Deal | null): void {
    this.selectedDeal = deal;
  }
}

/** Singleton deals store. */
export const dealStore = new DealStore();
