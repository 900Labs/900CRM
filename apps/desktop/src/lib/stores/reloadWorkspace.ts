import { resetActivityReminderHistory } from '$lib/services/activityReminders';
import { activityStore } from './activities';
import { contactStore } from './contacts';
import { dealStore } from './deals';
import { organizationStore } from './organizations';
import { settingsStore } from './settings';
import { reviewCountsStore } from './reviewCounts';

/** Refresh all cached views after an import, undo, restore or folder merge. */
export async function reloadWorkspaceAfterDataReplace(): Promise<void> {
  resetActivityReminderHistory();
  activityStore.resetAfterDataReplace();
  contactStore.selectedContact = null;
  dealStore.selectedDeal = null;
  organizationStore.selectedOrganization = null;

  const refreshes = [
    settingsStore.loadSettings({ requireFresh: true }),
    contactStore.loadContacts(),
    dealStore.loadDeals(),
    dealStore.loadPipelineBoard(),
    dealStore.loadPipelineSummary({ requireFresh: true }),
    activityStore.loadActivities(),
    activityStore.loadUpcoming({ requireFresh: true }),
    organizationStore.loadOrganizations(),
    reviewCountsStore.refresh({ requireFresh: true }),
  ];

  // The write already succeeded. Finish every read before offering a retry.
  const results = await Promise.allSettled(refreshes);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}
