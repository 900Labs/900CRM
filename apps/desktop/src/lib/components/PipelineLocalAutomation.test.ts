// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deal, DealsByStage } from '$lib/api/deals';
import type { Activity, ActivityLink } from '$lib/api/activities';
import * as pipelineMetrics from '$lib/utils/pipelineMetrics';

const {
  dealFixture,
  createSavedViewMock,
  listSavedViewsMock,
  dealStoreMock,
  emptyStagesFixture,
  listActivitiesForDealsMock,
  listDealsMock,
  loadActivityLinkIndexMock,
  loadActivityRelationshipLookupsMock,
  loadDealRelationshipLookupsMock,
  listCustomFieldDefinitionsMock,
  listCustomFieldValuesForEntityTypeMock,
  moveDealStageMock,
  openModalMock,
  selectDealMock,
} = vi.hoisted(() => {
  const moveDealStageMock = vi.fn();
  const selectDealMock = vi.fn();
  const dealFixture = {
    id: 'deal-automation',
    name: 'Automation rollout',
    value: 10000,
    currency: 'USD',
    stage: 'lead',
    probability: 25,
    expectedCloseDate: '2026-08-01',
    contactId: 'contact-1',
    organizationId: 'organization-1',
    contactName: null,
    description: null,
    tags: [],
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-08T00:00:00Z',
  };
  const emptyStagesFixture = {
    lead: [],
    qualified: [],
    proposal: [],
    negotiation: [],
    closedWon: [],
    closedLost: [],
  };

  return {
    dealFixture,
    createSavedViewMock: vi.fn(),
    listSavedViewsMock: vi.fn(),
    emptyStagesFixture,
    dealStoreMock: {
      deals: [dealFixture],
      dealsByStage: {
        ...emptyStagesFixture,
        lead: [dealFixture],
      },
      isLoading: false,
      loadPipelineBoard: vi.fn().mockResolvedValue(undefined),
      moveDealStage: moveDealStageMock,
      selectDeal: selectDealMock,
    },
    listActivitiesForDealsMock: vi.fn(),
    listDealsMock: vi.fn(),
    loadActivityLinkIndexMock: vi.fn(),
    loadActivityRelationshipLookupsMock: vi.fn(),
    loadDealRelationshipLookupsMock: vi.fn(),
    listCustomFieldDefinitionsMock: vi.fn(),
    listCustomFieldValuesForEntityTypeMock: vi.fn(),
    moveDealStageMock,
    openModalMock: vi.fn(),
    selectDealMock,
  };
});

const deal = dealFixture as Deal;
const emptyStages = emptyStagesFixture as DealsByStage;
const pipelineDealStore = dealStoreMock as unknown as {
  deals: Deal[];
  dealsByStage: DealsByStage;
  isLoading: boolean;
  loadPipelineBoard: ReturnType<typeof vi.fn>;
  moveDealStage: ReturnType<typeof vi.fn>;
  selectDeal: ReturnType<typeof vi.fn>;
};

vi.mock('$lib/i18n', () => ({
  getLocale: () => 'en-US',
  t: (key: string, params?: Record<string, string | number>) => {
    if (key === 'localAutomation.pipeline.description') {
      return `${params?.deal} moved to ${params?.stage}`;
    }
    if (key === 'deals.board.moved') {
      return `Moved ${params?.deal} to ${params?.stage}`;
    }
    if (key === 'deals.board.dropToStage') {
      return `Drop to move to ${params?.stage}`;
    }
    if (key === 'deals.board.alreadyInStage') {
      return `Already in ${params?.stage}`;
    }
    return key;
  },
}));

vi.mock('$lib/api/activities', () => ({
  listActivitiesForDeals: listActivitiesForDealsMock,
}));

vi.mock('$lib/api/deals', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/api/deals')>();
  return {
    ...actual,
    listDeals: listDealsMock,
  };
});

vi.mock('$lib/api/customFields', () => ({
  listCustomFieldDefinitions: listCustomFieldDefinitionsMock,
  listCustomFieldValuesForEntityType: listCustomFieldValuesForEntityTypeMock,
}));

vi.mock('$lib/api/savedViews', () => ({
  listSavedViews: listSavedViewsMock,
  createSavedView: createSavedViewMock,
  deleteSavedView: vi.fn(),
  filtersMatch: () => false,
}));

vi.mock('$lib/stores/deals', () => ({
  dealStore: dealStoreMock,
}));

vi.mock('$lib/stores/activities', () => ({
  activityStore: {
    relationshipRefreshVersion: 0,
  },
}));

vi.mock('$lib/stores/ui', () => ({
  uiStore: {
    activeModal: null,
    openModal: openModalMock,
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
  },
}));

vi.mock('$lib/stores/settings', () => ({
  settingsStore: {
    currency: 'USD',
    dateFormat: 'MMM D, YYYY',
    language: 'en',
  },
}));

vi.mock('$lib/utils/activityRelationships', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/utils/activityRelationships')>();
  return {
    ...actual,
    loadActivityLinkIndex: loadActivityLinkIndexMock,
    loadActivityRelationshipLookups: loadActivityRelationshipLookupsMock,
  };
});

vi.mock('$lib/utils/dealRelationships', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/utils/dealRelationships')>();
  return {
    ...actual,
    loadDealRelationshipLookups: loadDealRelationshipLookupsMock,
  };
});

import Pipeline from '../../routes/Pipeline.svelte';

function dragData() {
  return {
    effectAllowed: '',
    dropEffect: '',
    setData: vi.fn(),
  };
}

describe('Pipeline local automation prompt', () => {
  beforeEach(() => {
    listSavedViewsMock.mockReset().mockResolvedValue([]);
    createSavedViewMock.mockReset().mockImplementation(async (_type, name, filters) => ({ id: 'new-view', name, filters }));
    pipelineDealStore.deals = [deal];
    pipelineDealStore.dealsByStage = {
      ...emptyStages,
      lead: [deal],
    };
    pipelineDealStore.isLoading = false;
    pipelineDealStore.loadPipelineBoard.mockClear();
    moveDealStageMock.mockReset();
    moveDealStageMock.mockImplementation(async (id: string, toStage: string) => {
      pipelineDealStore.dealsByStage = {
        ...emptyStages,
        [toStage]: [{ ...deal, stage: toStage as Deal['stage'] }],
      };
    });
    openModalMock.mockReset();
    selectDealMock.mockReset();
    listActivitiesForDealsMock.mockReset();
    listActivitiesForDealsMock.mockResolvedValue([]);
    listDealsMock.mockReset();
    listDealsMock.mockResolvedValue([deal]);
    loadActivityLinkIndexMock.mockReset();
    loadActivityLinkIndexMock.mockResolvedValue({});
    loadActivityRelationshipLookupsMock.mockReset();
    loadActivityRelationshipLookupsMock.mockResolvedValue({ contacts: [], organizations: [], deals: [] });
    loadDealRelationshipLookupsMock.mockReset();
    loadDealRelationshipLookupsMock.mockResolvedValue({ contacts: [], organizations: [] });
    listCustomFieldDefinitionsMock.mockReset();
    listCustomFieldDefinitionsMock.mockResolvedValue([]);
    listCustomFieldValuesForEntityTypeMock.mockReset();
    listCustomFieldValuesForEntityTypeMock.mockResolvedValue([]);
  });

  it('shows a follow-up draft prompt after moving an open deal with no linked activity', async () => {
    const { container } = render(Pipeline);

    await screen.findByRole('button', { name: /Automation rollout/ });
    await waitFor(() => {
      expect(listActivitiesForDealsMock).toHaveBeenCalledWith(['deal-automation']);
    });

    const card = screen.getByRole('button', { name: /Automation rollout/ });
    const qualifiedColumn = container.querySelector('[aria-label="deals.stages.qualified"]');
    expect(qualifiedColumn).toBeTruthy();

    await fireEvent.dragStart(card, { dataTransfer: dragData() });
    await fireEvent.drop(qualifiedColumn as Element, { dataTransfer: dragData() });

    expect(await screen.findByText('localAutomation.pipeline.title')).toBeTruthy();
    expect(screen.getByText('Automation rollout moved to deals.stages.qualified')).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: 'localAutomation.pipeline.addDraft' }));

    expect(openModalMock).toHaveBeenCalledWith('addActivity', expect.objectContaining({
      dealId: 'deal-automation',
      contactId: 'contact-1',
      organizationId: 'organization-1',
      subject: 'Follow up on Automation rollout',
      type: 'task',
    }));
  });

  it('highlights another stage as a drop target and ignores a same-stage drop', async () => {
    const { container } = render(Pipeline);

    await screen.findByRole('button', { name: /Automation rollout/ });
    await waitFor(() => {
      expect(listActivitiesForDealsMock).toHaveBeenCalledWith(['deal-automation']);
    });

    const card = screen.getByRole('button', { name: /Automation rollout/ });
    await fireEvent.dragStart(card, { dataTransfer: dragData() });

    const qualifiedColumn = container.querySelector('[data-testid="pipeline-column-qualified"]');
    const leadColumn = container.querySelector('[data-testid="pipeline-column-lead"]');
    expect(qualifiedColumn).toBeTruthy();
    expect(leadColumn).toBeTruthy();

    await fireEvent.dragOver(qualifiedColumn as Element, { dataTransfer: dragData() });
    expect((qualifiedColumn as HTMLElement).className).toContain('kanban-column--drop-target');
    expect(screen.getByTestId('pipeline-drop-hint-qualified').textContent).toContain('Drop to move to');

    await fireEvent.dragOver(leadColumn as Element, { dataTransfer: dragData() });
    expect((leadColumn as HTMLElement).className).toContain('kanban-column--drop-source');

    moveDealStageMock.mockClear();
    await fireEvent.drop(leadColumn as Element, { dataTransfer: dragData() });
    expect(moveDealStageMock).not.toHaveBeenCalled();
  });

  it('keeps the late deal in counts, guidance, and the drawer without loading relationships twice', async () => {
    const records = Array.from({ length: 501 }, (_, index): Deal => ({
      ...deal,
      id: `deal-${index}`,
      name: index === 500 ? 'Last available deal' : `Other deal ${index}`,
      value: index === 500 ? 250 : 10,
      owner: index === 500 ? 'Morgan' : null,
    }));
    const activity: Activity = {
      id: 'later-page-activity',
      type: 'call',
      subject: 'Linked-only follow-up',
      notes: null,
      dueDate: '2000-01-01',
      completedAt: null,
      status: 'overdue',
      contactId: null,
      contactName: null,
      dealId: null,
      dealName: null,
      createdAt: '2000-01-01T00:00:00Z',
      updatedAt: '2000-01-01T00:00:00Z',
    };
    const linked: ActivityLink = {
      id: 'normalized-link', activityId: activity.id, entityType: 'deal', entityId: 'deal-500',
      createdAt: '2000-01-01T00:00:00Z', deletedAt: null, deviceId: 'fixture',
    };
    pipelineDealStore.dealsByStage = { ...emptyStages, lead: records };
    listActivitiesForDealsMock.mockResolvedValue([activity]);
    loadActivityLinkIndexMock.mockResolvedValue({ [activity.id]: [linked] });

    const { rerender } = render(Pipeline);

    const column = screen.getByTestId('pipeline-column-lead');
    await waitFor(() => expect(column.querySelector('.col-count')?.textContent?.trim()).toBe('501'));
    expect(column.querySelector('.col-total-value')?.textContent).toContain('$5,250');
    await waitFor(() => expect(loadActivityLinkIndexMock).toHaveBeenCalledWith([activity.id]));
    expect(listActivitiesForDealsMock).toHaveBeenCalledWith(records.map((record) => record.id));
    expect(loadDealRelationshipLookupsMock).toHaveBeenCalledTimes(1);
    expect(loadActivityRelationshipLookupsMock).not.toHaveBeenCalled();

    const order = screen.getByRole('combobox', { name: 'deals.board.sort' });
    await waitFor(() => expect((order as HTMLSelectElement).disabled).toBe(false));
    expect(column.querySelector('.deal-name')?.textContent).toBe('Other deal 0');
    await fireEvent.change(order, { target: { value: 'nextActivity' } });
    expect(column.querySelector('.deal-name')?.textContent).toBe('Last available deal');
    expect(column.querySelector('.deal-next-activity')?.textContent).toContain('Linked-only follow-up');
    expect(column.querySelector('.col-total-value')?.textContent).toContain('$5,250');
    await fireEvent.change(order, { target: { value: 'default' } });
    expect(column.querySelector('.deal-name')?.textContent).toBe('Other deal 0');
    expect(column.querySelector('.deal-next-activity')).toBeNull();
    expect(listActivitiesForDealsMock).toHaveBeenCalledTimes(1);
    expect(loadActivityLinkIndexMock).toHaveBeenCalledTimes(1);

    const search = screen.getByRole('searchbox', { name: 'deals.search' });
    await fireEvent.input(search, { target: { value: 'L' } });
    await fireEvent.input(search, { target: { value: 'La' } });
    await fireEvent.input(search, { target: { value: 'Las' } });
    expect(column.querySelector('.col-count')?.textContent?.trim()).toBe('501');
    await waitFor(() => expect(column.querySelector('.col-count')?.textContent?.trim()).toBe('1'));
    await fireEvent.input(search, { target: { value: 'Other deal 0' } });
    expect(column.querySelector('.deal-name')?.textContent).toBe('Other deal 0');
    await fireEvent.input(search, { target: { value: '' } });
    expect(column.querySelector('.col-count')?.textContent?.trim()).toBe('501');

    await fireEvent.input(screen.getByRole('searchbox', { name: 'common.filterOwner' }), { target: { value: ' MORGAN ' } });
    await waitFor(() => expect(column.querySelector('.col-count')?.textContent?.trim()).toBe('1'));
    expect(column.querySelector('.col-total-value')?.textContent).toContain('$250');
    await fireEvent.input(screen.getByRole('searchbox', { name: 'common.filterOwner' }), { target: { value: '' } });
    await fireEvent.click(screen.getByRole('button', { name: 'deals.guidance.overdue' }));
    await fireEvent.click(await screen.findByRole('button', { name: /Last available deal/ }));
    // The parent route supplies the new deal ID after the card changes the URL.
    expect(window.location.hash).toBe('#/pipeline/deal-500');
    await rerender({ dealId: 'deal-500' });
    expect((await screen.findByRole('dialog')).textContent).toContain('Linked-only follow-up');
    expect(column.querySelector('.col-count')?.textContent?.trim()).toBe('1');
    await rerender({ dealId: null });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(listActivitiesForDealsMock).toHaveBeenCalledTimes(1);
    expect(loadActivityLinkIndexMock).toHaveBeenCalledTimes(1);
  });

  it('saves live input during a burst and cancels pending input when applying a view', async () => {
    listSavedViewsMock.mockResolvedValue([{ id: 'saved', name: 'Saved', filters: { search: 'Automation' } }]);
    render(Pipeline);
    await screen.findByRole('option', { name: 'Saved' });
    const search = screen.getByRole('searchbox', { name: 'deals.search' });
    await fireEvent.input(search, { target: { value: 'A' } });
    await fireEvent.input(search, { target: { value: 'Ax' } });
    expect(screen.queryByRole('button', { name: /Automation rollout/ })).not.toBeNull();
    await fireEvent.input(screen.getByRole('textbox', { name: 'savedViews.nameLabel' }), { target: { value: 'Draft' } });
    await fireEvent.click(screen.getByRole('button', { name: 'savedViews.save' }));
    expect(createSavedViewMock).toHaveBeenCalledWith('deal', 'Draft', expect.objectContaining({ search: 'Ax' }));
    await fireEvent.change(screen.getByRole('combobox', { name: 'savedViews.selectLabel' }), { target: { value: 'saved' } });
    expect((search as HTMLInputElement).value).toBe('Automation');
    await new Promise(requestAnimationFrame);
    expect(screen.queryByRole('button', { name: /Automation rollout/ })).not.toBeNull();
  });

  it('applies a bulk replacement immediately and cancels pending single-character edits', async () => {
    render(Pipeline);
    await screen.findByRole('button', { name: /Automation rollout/ });
    const search = screen.getByRole('searchbox', { name: 'deals.search' });
    await fireEvent.input(search, { target: { value: 'A' } });
    await fireEvent.input(search, { target: { value: 'Ax' } });
    await fireEvent.input(search, { target: { value: 'no matching deal' } });
    expect(screen.queryByRole('button', { name: /Automation rollout/ })).toBeNull();
    await fireEvent.input(search, { target: { value: '' } });
    expect(screen.queryByRole('button', { name: /Automation rollout/ })).not.toBeNull();
    await new Promise(requestAnimationFrame);
    expect(screen.queryByRole('button', { name: /Automation rollout/ })).not.toBeNull();
  });

  it('updates stage forecasts only when the search changes the matching deals', async () => {
    pipelineDealStore.dealsByStage = {
      ...emptyStages,
      lead: [deal, { ...deal, id: 'renewal', name: 'Automation renewal', value: 250 }],
    };
    const buildForecast = vi.spyOn(pipelineMetrics, 'buildPipelineForecastMetrics');

    try {
      render(Pipeline);
      const sort = screen.getByRole<HTMLSelectElement>('combobox', { name: 'deals.board.sort' });
      await waitFor(() => expect(sort.disabled).toBe(false));
      buildForecast.mockClear();

      const search = screen.getByRole('searchbox', { name: 'deals.search' });
      await fireEvent.input(search, { target: { value: 'Auto' } });
      await fireEvent.input(search, { target: { value: 'Automation r' } });
      expect(buildForecast).not.toHaveBeenCalled();

      const column = screen.getByTestId('pipeline-column-lead');
      await fireEvent.input(search, { target: { value: 'rollout' } });
      expect(column.querySelector('.col-total-value')?.textContent).toBe('$10,000');
      await fireEvent.input(search, { target: { value: 'Automation renewal' } });
      expect(column.querySelector('.col-count')?.textContent).toBe('1');
      expect(column.querySelector('.col-total-value')?.textContent).toBe('$250');
      expect(column.querySelector('.deal-name')?.textContent).toBe('Automation renewal');
      expect(buildForecast).toHaveBeenCalledTimes(2);
    } finally {
      buildForecast.mockRestore();
    }
  });

  it('reuses one custom-field request while typing and after the values arrive', async () => {
    listCustomFieldDefinitionsMock.mockResolvedValue([{ id: 'custom-field', field_name: 'Region' }]);
    let resolveValues: (values: object[]) => void = () => {};
    listCustomFieldValuesForEntityTypeMock.mockImplementation(() => new Promise<object[]>((resolve) => {
      resolveValues = resolve;
    }));
    render(Pipeline);
    await screen.findByRole('option', { name: 'Region' });
    await fireEvent.change(screen.getByRole('combobox', { name: 'common.customField' }), { target: { value: 'custom-field' } });
    const filter = screen.getByRole('searchbox', { name: 'common.filterValue' });
    await fireEvent.input(filter, { target: { value: 'L' } });
    await fireEvent.input(filter, { target: { value: 'La' } });
    await waitFor(() => expect(listCustomFieldValuesForEntityTypeMock).toHaveBeenCalledTimes(1));
    resolveValues([{ field_def_id: 'custom-field', entity_id: deal.id, value: 'Lagos' }]);
    await fireEvent.input(filter, { target: { value: 'lag' } });
    await screen.findByRole('button', { name: /Automation rollout/ });
    await fireEvent.input(filter, { target: { value: 'Abuja' } });
    await waitFor(() => expect(screen.queryByRole('button', { name: /Automation rollout/ })).toBeNull());
    expect(listCustomFieldValuesForEntityTypeMock).toHaveBeenCalledTimes(1);
  });
});
