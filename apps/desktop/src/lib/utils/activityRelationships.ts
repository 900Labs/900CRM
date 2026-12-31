import type { Activity, ActivityLink, ActivityRelationshipRecords } from '$lib/api/activities';
import { listActivityLinksForActivities } from '$lib/api/activities';
import type { Contact } from '$lib/api/contacts';
import { listAllContacts, MAX_LIST_CONTACTS_PAGE_SIZE } from '$lib/api/contacts';
import type { Deal } from '$lib/api/deals';
import { listAllDeals } from '$lib/api/deals';
import type { Organization } from '$lib/api/organizations';
import { listOrganizations } from '$lib/api/organizations';
import { activityDueTimestamp } from '$lib/utils/activityDue';
import { contactDisplayName } from '$lib/utils/dealRelationships';

export const ACTIVITY_RELATIONSHIP_CONTACT_PAGE_SIZE = MAX_LIST_CONTACTS_PAGE_SIZE;

export interface ActivityRelationshipLookups {
  contacts: Contact[];
  organizations: Organization[];
  deals: Deal[];
}

export interface ActivityRelationshipItem {
  id: string;
  label: string;
}

export interface ActivityRelationshipLabels {
  contacts: ActivityRelationshipItem[];
  organizations: ActivityRelationshipItem[];
  deals: ActivityRelationshipItem[];
}

export interface ActivityRelationshipSelection {
  contactId?: string | null;
  organizationId?: string | null;
  dealId?: string | null;
}

export type ActivityLinkIndex = Record<string, ActivityLink[]>;

function uniqueIds(ids: (string | null | undefined)[]): string[] {
  return Array.from(
    new Set(
      ids
        .map((id) => id?.trim())
        .filter((id): id is string => Boolean(id))
    )
  );
}

function linkedIds(
  links: ActivityLink[],
  entityType: ActivityLink['entityType'],
): string[] {
  return links
    .filter((link) => link.entityType === entityType && !link.deletedAt)
    .map((link) => link.entityId);
}

function normalizeId(id: string | null | undefined): string | null {
  const normalized = id?.trim();
  return normalized ? normalized : null;
}

function hasActiveLink(
  links: ActivityLink[],
  entityType: ActivityLink['entityType'],
  entityId: string,
): boolean {
  return links.some(
    (link) =>
      link.entityType === entityType &&
      link.entityId === entityId &&
      !link.deletedAt,
  );
}

export function deriveActivityRelationshipLabels(
  activity: Pick<Activity, 'contactId' | 'contactName' | 'dealId' | 'dealName'>,
  links: ActivityLink[],
  lookups: ActivityRelationshipRecords,
): ActivityRelationshipLabels {
  return resolveActivityRelationshipLabels(activity, links, {
    contact: (id) => lookups.contacts.find((record) => record.id === id),
    organization: (id) => lookups.organizations.find((record) => record.id === id),
    deal: (id) => lookups.deals.find((record) => record.id === id),
  });
}

function resolveActivityRelationshipLabels(
  activity: Pick<Activity, 'contactId' | 'contactName' | 'dealId' | 'dealName'>,
  links: ActivityLink[],
  get: {
    contact: (id: string) => ActivityRelationshipRecords['contacts'][number] | undefined;
    organization: (id: string) => ActivityRelationshipRecords['organizations'][number] | undefined;
    deal: (id: string) => ActivityRelationshipRecords['deals'][number] | undefined;
  },
): ActivityRelationshipLabels {
  const contactIds = uniqueIds([...linkedIds(links, 'contact'), activity.contactId]);
  const organizationIds = uniqueIds(linkedIds(links, 'organization'));
  const dealIds = uniqueIds([...linkedIds(links, 'deal'), activity.dealId]);

  return {
    contacts: contactIds.map((id) => {
      const contact = get.contact(id);
      return {
        id,
        label: contact ? contactDisplayName(contact) : activity.contactId === id ? activity.contactName ?? id : id,
      };
    }),
    organizations: organizationIds.map((id) => {
      const organization = get.organization(id);
      return {
        id,
        label: organization?.name.trim() || id,
      };
    }),
    deals: dealIds.map((id) => {
      const deal = get.deal(id);
      return {
        id,
        label: deal?.name.trim() || (activity.dealId === id ? activity.dealName ?? id : id),
      };
    }),
  };
}

export function activityMatchesRelationship(
  activity: Pick<Activity, 'contactId' | 'dealId'>,
  links: ActivityLink[],
  selection: ActivityRelationshipSelection,
): boolean {
  const contactId = normalizeId(selection.contactId);
  if (
    contactId &&
    (normalizeId(activity.contactId) === contactId || hasActiveLink(links, 'contact', contactId))
  ) {
    return true;
  }

  const organizationId = normalizeId(selection.organizationId);
  if (organizationId && hasActiveLink(links, 'organization', organizationId)) {
    return true;
  }

  const dealId = normalizeId(selection.dealId);
  if (
    dealId &&
    (normalizeId(activity.dealId) === dealId || hasActiveLink(links, 'deal', dealId))
  ) {
    return true;
  }

  return false;
}

export function filterActivitiesByRelationship(
  activities: Activity[],
  linkIndex: ActivityLinkIndex,
  selection: ActivityRelationshipSelection,
): Activity[] {
  return activities.filter((activity) =>
    activityMatchesRelationship(activity, linkIndex[activity.id] ?? [], selection)
  );
}

export function groupActivitiesByDeal(activities: Activity[], linkIndex: ActivityLinkIndex): Map<string, Activity[]> {
  const byDeal = new Map<string, Activity[]>();
  for (const activity of activities) {
    const dealIds = new Set(linkedIds(linkIndex[activity.id] ?? [], 'deal'));
    const directDealId = normalizeId(activity.dealId);
    if (directDealId) dealIds.add(directDealId);

    for (const dealId of dealIds) {
      const related = byDeal.get(dealId);
      if (related) {
        related.push(activity);
      } else {
        byDeal.set(dealId, [activity]);
      }
    }
  }
  return byDeal;
}

function parsedTime(value: string | null | undefined): number | null {
  const time = Date.parse(value ?? '');
  return Number.isFinite(time) ? time : null;
}

export function activityUpdatedTime(
  activity: Pick<Activity, 'updatedAt' | 'createdAt'>,
): number {
  return parsedTime(activity.updatedAt) ?? parsedTime(activity.createdAt) ?? 0;
}

export function sortActivitiesForDetailTimeline(activities: Activity[]): Activity[] {
  return [...activities].sort((left, right) => {
    const leftDue = activityDueTimestamp(left.dueDate);
    const rightDue = activityDueTimestamp(right.dueDate);

    if (leftDue !== null && rightDue !== null) {
      return leftDue - rightDue;
    }

    if (leftDue !== null) {
      return -1;
    }

    if (rightDue !== null) {
      return 1;
    }

    return activityUpdatedTime(right) - activityUpdatedTime(left);
  });
}

export function relationshipLabelsByActivityId(
  activities: Activity[],
  linkIndex: ActivityLinkIndex,
  lookups: ActivityRelationshipRecords,
): Record<string, ActivityRelationshipLabels> {
  if (activities.length === 0) return {};
  const contacts = new Map(lookups.contacts.map((contact) => [contact.id, contact]));
  const organizations = new Map(lookups.organizations.map((organization) => [organization.id, organization]));
  const deals = new Map(lookups.deals.map((deal) => [deal.id, deal]));
  const lookup = {
    contact: (id: string) => contacts.get(id),
    organization: (id: string) => organizations.get(id),
    deal: (id: string) => deals.get(id),
  };
  return Object.fromEntries(
    activities.map((activity) => [
      activity.id,
      resolveActivityRelationshipLabels(activity, linkIndex[activity.id] ?? [], lookup),
    ])
  );
}

export async function loadActivityRelationshipContacts(): Promise<Contact[]> {
  return listAllContacts({
    pageSize: ACTIVITY_RELATIONSHIP_CONTACT_PAGE_SIZE,
    sortBy: 'name',
    sortDir: 'asc',
  });
}

export async function loadActivityRelationshipLookups(): Promise<ActivityRelationshipLookups> {
  const [contacts, organizations, deals] = await Promise.all([
    loadActivityRelationshipContacts(),
    listOrganizations(),
    listAllDeals({ sortBy: 'name', sortDir: 'asc', pageSize: 500 }),
  ]);

  return { contacts, organizations, deals };
}

export async function loadActivityLinkIndex(activityIds: string[]): Promise<ActivityLinkIndex> {
  const uniqueActivityIds = uniqueIds(activityIds);
  const links = await listActivityLinksForActivities(uniqueActivityIds);
  const index: ActivityLinkIndex = Object.fromEntries(
    uniqueActivityIds.map((activityId) => [activityId, [] as ActivityLink[]]),
  );

  for (const link of links) {
    if (!index[link.activityId]) {
      index[link.activityId] = [];
    }
    index[link.activityId].push(link);
  }

  return index;
}
