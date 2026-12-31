import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activityStore } from './activities';
import { contactStore } from './contacts';
import { dealStore } from './deals';
import { organizationStore } from './organizations';
import { settingsStore } from './settings';
import { reviewCountsStore } from './reviewCounts';
import { reloadWorkspaceAfterDataReplace } from './reloadWorkspace';

describe('workspace refresh after a committed change', () => {
  beforeEach(() => {
    vi.spyOn(settingsStore, 'loadSettings').mockResolvedValue();
    vi.spyOn(contactStore, 'loadContacts').mockResolvedValue();
    vi.spyOn(dealStore, 'loadDeals').mockResolvedValue();
    vi.spyOn(dealStore, 'loadPipelineBoard').mockResolvedValue();
    vi.spyOn(dealStore, 'loadPipelineSummary').mockResolvedValue();
    vi.spyOn(activityStore, 'loadActivities').mockResolvedValue();
    vi.spyOn(activityStore, 'loadUpcoming').mockResolvedValue();
    vi.spyOn(organizationStore, 'loadOrganizations').mockResolvedValue();
    vi.spyOn(reviewCountsStore, 'refresh').mockResolvedValue();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('requires fresh summaries and badges as well as record lists', async () => {
    await reloadWorkspaceAfterDataReplace();
    for (const refresh of [settingsStore.loadSettings, dealStore.loadPipelineSummary,
      activityStore.loadUpcoming, reviewCountsStore.refresh]) {
      expect(refresh).toHaveBeenCalledWith({ requireFresh: true });
    }
  });

  it('waits for other reads before reporting a failure and allowing a retry', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const slowRead = vi.fn();
    vi.mocked(activityStore.loadUpcoming).mockReturnValueOnce(pending.then(slowRead));
    const error = new Error('Refresh interrupted');
    vi.mocked(dealStore.loadPipelineSummary).mockRejectedValueOnce(error);
    const settled = vi.fn();
    const result = reloadWorkspaceAfterDataReplace().then(settled, settled);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).not.toHaveBeenCalled();
    finish();
    await result;
    expect(slowRead).toHaveBeenCalledOnce();
    expect(settled).toHaveBeenCalledWith(error);
    await reloadWorkspaceAfterDataReplace();
    expect(activityStore.loadUpcoming).toHaveBeenCalledTimes(2);
  });
});
