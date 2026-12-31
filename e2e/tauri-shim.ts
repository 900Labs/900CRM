import { expect, test as base } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readSchemaVersion } from '../scripts/ci/schema-version.mjs';

const appVersion = JSON.parse(readFileSync(new URL('../apps/desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8')).version;
const schemaVersion = readSchemaVersion();

type InvokeArgs = Record<string, unknown> | undefined;

declare global {
  interface Window {
    __crmSmokeCalls: string[];
    __TAURI_INTERNALS__?: {
      invoke: (cmd: string, args?: InvokeArgs) => Promise<unknown>;
      transformCallback: (callback: (...args: unknown[]) => unknown) => number;
      unregisterCallback: (_id: number) => void;
      convertFileSrc: (filePath: string) => string;
      metadata: {
        currentWindow: { label: string };
        currentWebview: { label: string };
      };
    };
  }
}

type BrowserSmokeFixtures = {
  assertNoConsoleErrors: () => Promise<void>;
};

export const test = base.extend<BrowserSmokeFixtures>({
  assertNoConsoleErrors: async ({ page }, use) => {
    const consoleErrors = collectConsoleErrors(page);
    await installTauriShim(page);

    await use(async () => {
      const unexpected = consoleErrors.filter(
        (entry) => !entry.includes('favicon.ico') && !entry.includes('[vite]'),
      );
      if (unexpected.length > 0) {
        throw new Error(`Unexpected browser console errors:\n${unexpected.join('\n')}`);
      }
    });
  },
});

export { expect };

function collectConsoleErrors(page: Page): string[] {
  const consoleErrors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    consoleErrors.push(error.message);
  });

  return consoleErrors;
}

async function installTauriShim(page: Page) {
  await page.addInitScript(({ appVersion, schemaVersion }) => {
    type BackendContact = {
      id: string;
      contact_type: string;
      first_name: string;
      last_name: string;
      org_name: string;
      email: string;
      phone: string;
      address: string;
      city: string;
      country: string;
      org_id: string | null;
      organization_id: string | null;
      notes: string;
      lifecycle: string;
      owner: string | null;
      created_at: string;
      updated_at: string;
      deleted_at: string | null;
    };

    type BackendOrganization = {
      id: string;
      name: string;
      email: string | null;
      phone: string | null;
      website: string | null;
      address_line1: string | null;
      address_line2: string | null;
      city: string | null;
      region: string | null;
      country: string | null;
      postal_code: string | null;
      source: string | null;
      description: string | null;
      owner: string | null;
      created_at: string;
      updated_at: string;
      deleted_at: string | null;
      device_id: string;
    };

    type BackendDeal = {
      id: string;
      title: string;
      value: number;
      currency: string;
      stage: string;
      probability: number;
      expected_close: string | null;
      contact_id: string | null;
      organization_id: string | null;
      notes: string;
      owner: string | null;
      created_at: string;
      updated_at: string;
      deleted_at?: string | null;
    };

    type BackendActivity = {
      id: string;
      activity_type: string;
      title: string;
      description: string;
      due_date: string | null;
      completed: boolean;
      contact_id: string | null;
      deal_id: string | null;
      created_at: string;
      updated_at: string;
      deleted_at?: string | null;
    };

    type BackendActivityLink = {
      id: string;
      activity_id: string;
      entity_type: 'contact' | 'organization' | 'deal';
      entity_id: string;
      created_at: string;
      deleted_at: string | null;
      device_id: string;
    };

    type BackendEntityLink = {
      id: string;
      entity_type: string;
      entity_id: string;
      title: string;
      kind: string;
      target: string;
      created_at: string;
      updated_at: string;
      deleted_at: string | null;
      device_id: string;
    };

    type BackendGlobalSearchResult = {
      entity_type: 'contact' | 'organization' | 'deal' | 'activity' | 'note' | 'tag';
      entity_id: string;
      title: string;
      subtitle: string;
      match_field: string;
    };

    const timestamp = '2026-06-24T12:00:00.000Z';
    const stateStorageKey = '900crm.browser-smoke.state';
    const storedState = (() => {
      try {
        const raw = window.localStorage.getItem(stateStorageKey);
        const parsed = raw ? JSON.parse(raw) : null;
        if (
          parsed &&
          Array.isArray(parsed.contacts) &&
          Array.isArray(parsed.organizations) &&
          Array.isArray(parsed.deals) &&
          Array.isArray(parsed.activities) &&
          Array.isArray(parsed.activityLinks)
        ) {
          return parsed;
        }
      } catch {
        // Fall back to a clean state if prior smoke data is malformed.
      }
      return null;
    })();
    const state = storedState ?? {
      nextId: 1,
      contacts: [] as BackendContact[],
      organizations: [] as BackendOrganization[],
      deals: [] as BackendDeal[],
      activities: [] as BackendActivity[],
      activityLinks: [] as BackendActivityLink[],
      entityLinks: [] as BackendEntityLink[],
      savedViews: [] as Array<{
        id: string;
        entity_type: string;
        name: string;
        filters_json: string;
        created_at: string;
        updated_at: string;
        deleted_at: string | null;
      }>,
    };
    if (!Array.isArray(state.entityLinks)) {
      state.entityLinks = [];
    }
    if (!Array.isArray(state.savedViews)) {
      state.savedViews = [];
    }

    // Older fixtures begin at the stage we can observe. Keep actual paths
    // separate from current stage counts, including across page reloads.
    const paths: Record<string, string[]> = state.stagePaths ?? {};
    state.stagePaths = paths;
    for (const deal of state.deals) paths[deal.id] ??= [deal.stage];

    // Test double only. The native tests exercise persistence and SQLCipher.
    // Store command names without arguments so tests can assert startup order.
    window.__crmSmokeCalls = [];
    const pocketLogIds = new Set<string>();
    const protectionKey = '900crm.browser-smoke.protection';
    const protection: { code?: string; workspace?: string; backup?: string; locked?: boolean } =
      JSON.parse(sessionStorage.getItem(protectionKey) ?? '{}');
    function protectionStatus() {
      return {
        workspace_encrypted: Boolean(protection.workspace),
        app_lock_enabled: Boolean(protection.code),
        locked: Boolean(protection.locked),
      };
    }
    function saveProtection() {
      sessionStorage.setItem(protectionKey, JSON.stringify(protection));
      return protectionStatus();
    }
    async function fixtureDigest(value: string) {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
      return Array.from(new Uint8Array(bytes)).join('.');
    }

    type QuoteInput = {
      taxBasisPoints: number;
      lines: { quantityMillis: number; unitPriceMinor: number }[];
    };
    const quotes: Record<string, QuoteInput & { createdAt: string; updatedAt: string }> = state.quotes ?? {};
    state.quotes = quotes;
    function saveQuote(args: InvokeArgs) {
      const dealId = stringArg(args, 'deal_id');
      getDeal({ id: dealId });
      const previous = quotes[dealId];
      if (args?.expected_updated_at !== (previous?.updatedAt ?? null)) throw new Error('quote_conflict');
      const draft = args?.draft as QuoteInput;
      const lineTotalsMinor = draft.lines.map(({ quantityMillis, unitPriceMinor }) =>
        Number((BigInt(quantityMillis) * BigInt(unitPriceMinor) + 500n) / 1000n));
      const subtotalMinor = lineTotalsMinor.reduce((sum, item) => sum + item, 0);
      const taxMinor = Number((BigInt(subtotalMinor) * BigInt(draft.taxBasisPoints) + 5000n) / 10000n);
      const updatedAt = new Date(Date.parse(previous?.updatedAt ?? timestamp) + 1).toISOString();
      const quote = {
        ...draft, dealId, createdAt: previous?.createdAt ?? updatedAt, updatedAt,
        totals: { lineTotalsMinor, subtotalMinor, taxMinor, totalMinor: subtotalMinor + taxMinor },
      };
      quotes[dealId] = quote;
      persistState();
      return quote;
    }

    function changeStage(deal: BackendDeal, stage: string) {
      if (!stage || stage === deal.stage) return;
      paths[deal.id].push(stage);
      deal.stage = stage;
    }

    function persistState(): void {
      window.localStorage.setItem(stateStorageKey, JSON.stringify(state));
    }

    function nextId(prefix: string): string {
      const id = `${prefix}-${state.nextId}`;
      state.nextId += 1;
      return id;
    }

    function stringArg(args: InvokeArgs, key: string, fallback = ''): string {
      const value = args?.[key];
      return typeof value === 'string' ? value : fallback;
    }

    function stringArrayArg(args: InvokeArgs, key: string): string[] {
      const value = args?.[key];
      if (!Array.isArray(value)) {
        return [];
      }
      return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    }

    function nullableStringArg(args: InvokeArgs, key: string): string | null {
      const value = stringArg(args, key).trim();
      return value.length > 0 ? value : null;
    }

    function numberArg(args: InvokeArgs, key: string, fallback = 0): number {
      const value = args?.[key];
      return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    }

    function windowRows<T>(rows: T[], args: InvokeArgs): T[] {
      const start = numberArg(args, 'offset');
      return rows.slice(start, start + numberArg(args, 'limit', rows.length));
    }

    function listActivities(args: InvokeArgs): BackendActivity[] {
      const type = stringArg(args, 'related_entity_type');
      const id = stringArg(args, 'related_entity_id');
      if (!id) return windowRows(state.activities, args);
      const links = new Set(state.activityLinks
        .filter((link) => link.entity_type === type && link.entity_id === id && !link.deleted_at)
        .map((link) => link.activity_id));
      return windowRows(state.activities.filter((row) =>
        links.has(row.id) || (type === 'contact' && row.contact_id === id)
        || (type === 'deal' && row.deal_id === id)), args);
    }

    function pageArgs(args: InvokeArgs): Record<string, unknown> {
      const params = args?.params;
      return params && typeof params === 'object' ? params as Record<string, unknown> : {};
    }

    function matchesText(fields: (string | null | undefined)[], query: string | undefined): boolean {
      const normalized = query?.trim().toLowerCase();
      if (!normalized) return true;
      return fields.some((field) => field?.toLowerCase().includes(normalized));
    }

    function listContacts(args: InvokeArgs) {
      const params = pageArgs(args);
      const page = typeof params.page === 'number' ? params.page : 1;
      const perPage = typeof params.per_page === 'number' ? params.per_page : 50;
      const filterType = typeof params.filter_type === 'string' ? params.filter_type : undefined;
      const filterLifecycle = typeof params.filter_lifecycle === 'string' ? params.filter_lifecycle : undefined;
      const filterOwner = typeof params.filter_owner === 'string' ? params.filter_owner.trim().toLowerCase() : '';
      const searchQuery = typeof params.search_query === 'string' ? params.search_query : undefined;

      let contacts = state.contacts.filter((contact) => !contact.deleted_at);
      if (filterType) {
        contacts = contacts.filter((contact) => contact.contact_type === filterType);
      }
      if (filterLifecycle) {
        contacts = contacts.filter((contact) => (contact.lifecycle || 'customer') === filterLifecycle);
      }
      if (filterOwner) {
        contacts = contacts.filter((contact) => (contact.owner ?? '').trim().toLowerCase() === filterOwner);
      }
      contacts = contacts.filter((contact) =>
        matchesText(
          [
            contact.first_name,
            contact.last_name,
            contact.org_name,
            contact.email,
            contact.phone,
          ],
          searchQuery,
        )
      );
      if (!searchQuery?.trim()) {
        const key = params.sort_by;
        const column = key === 'org_name' || key === 'contact_type' || key === 'lifecycle' ||
          key === 'created_at' || key === 'updated_at' ? key : 'first_name';
        const direction = params.sort_dir === 'desc' ? -1 : 1;
        contacts.sort((left, right) => {
          if (left[column] === right[column]) return left.id.localeCompare(right.id);
          return left[column] < right[column] ? -direction : direction;
        });
      }

      const start = (page - 1) * perPage;
      return {
        contacts: contacts.slice(start, start + perPage),
        total: contacts.length,
        page,
        per_page: perPage,
      };
    }

    function createContact(args: InvokeArgs): BackendContact {
      const organizationId = nullableStringArg(args, 'organization_id') ?? nullableStringArg(args, 'org_id');
      const contact: BackendContact = {
        id: nextId('contact'),
        contact_type: stringArg(args, 'contact_type') === 'organization' ? 'organization' : 'person',
        first_name: stringArg(args, 'first_name'),
        last_name: stringArg(args, 'last_name'),
        org_name: stringArg(args, 'org_name'),
        email: stringArg(args, 'email'),
        phone: stringArg(args, 'phone'),
        address: stringArg(args, 'address'),
        city: stringArg(args, 'city'),
        country: stringArg(args, 'country'),
        org_id: nullableStringArg(args, 'org_id'),
        organization_id: organizationId,
        notes: stringArg(args, 'notes'),
        lifecycle: stringArg(args, 'lifecycle') === 'lead' ? 'lead' : 'customer',
        owner: nullableStringArg(args, 'owner'),
        created_at: timestamp,
        updated_at: timestamp,
        deleted_at: null,
      };
      state.contacts.push(contact);
      persistState();
      return contact;
    }

    function linkContactToOrganization(args: InvokeArgs): BackendContact {
      const contactId = stringArg(args, 'contact_id');
      const organizationId = nullableStringArg(args, 'organization_id');
      const contact = state.contacts.find((candidate) => candidate.id === contactId);
      if (!contact) {
        throw new Error(`Contact not found: ${contactId}`);
      }

      const organization = organizationId
        ? state.organizations.find((candidate) => candidate.id === organizationId && !candidate.deleted_at)
        : null;

      if (organizationId && !organization) {
        throw new Error(`Organization not found: ${organizationId}`);
      }

      contact.org_id = null;
      contact.organization_id = organization?.id ?? null;
      contact.org_name = organization?.name ?? '';
      contact.updated_at = timestamp;
      persistState();
      return contact;
    }

    function createOrganization(args: InvokeArgs): BackendOrganization {
      const organization: BackendOrganization = {
        id: nextId('organization'),
        name: stringArg(args, 'name'),
        email: nullableStringArg(args, 'email'),
        phone: nullableStringArg(args, 'phone'),
        website: nullableStringArg(args, 'website'),
        address_line1: nullableStringArg(args, 'address_line1'),
        address_line2: nullableStringArg(args, 'address_line2'),
        city: nullableStringArg(args, 'city'),
        region: nullableStringArg(args, 'region'),
        country: nullableStringArg(args, 'country'),
        postal_code: nullableStringArg(args, 'postal_code'),
        source: 'manual',
        description: nullableStringArg(args, 'description'),
        owner: nullableStringArg(args, 'owner'),
        created_at: timestamp,
        updated_at: timestamp,
        deleted_at: null,
        device_id: 'browser-smoke-device',
      };
      state.organizations.push(organization);
      persistState();
      return organization;
    }

    function createDeal(args: InvokeArgs): BackendDeal {
      const deal: BackendDeal = {
        id: nextId('deal'),
        title: stringArg(args, 'title'),
        value: numberArg(args, 'value'),
        currency: stringArg(args, 'currency', 'USD'),
        stage: stringArg(args, 'stage', 'Lead'),
        probability: numberArg(args, 'probability', 10),
        expected_close: nullableStringArg(args, 'expected_close'),
        contact_id: nullableStringArg(args, 'contact_id'),
        organization_id: nullableStringArg(args, 'organization_id'),
        notes: stringArg(args, 'notes'),
        owner: nullableStringArg(args, 'owner'),
        created_at: timestamp,
        updated_at: timestamp,
      };
      state.deals.push(deal);
      paths[deal.id] = [deal.stage];
      persistState();
      return deal;
    }

    function getDeal(args: InvokeArgs): BackendDeal {
      const id = stringArg(args, 'id');
      const deal = state.deals.find((candidate) => candidate.id === id);
      if (!deal) {
        throw new Error(`Deal not found: ${id}`);
      }
      return deal;
    }

    function updateDeal(args: InvokeArgs): BackendDeal {
      const deal = getDeal(args);
      const title = stringArg(args, 'title');
      if (title) deal.title = title;
      if (typeof args?.value === 'number') deal.value = args.value;
      const currency = stringArg(args, 'currency');
      if (currency) deal.currency = currency;
      const stage = stringArg(args, 'stage');
      changeStage(deal, stage);
      if (typeof args?.probability === 'number') deal.probability = args.probability;
      if (Object.prototype.hasOwnProperty.call(args ?? {}, 'expected_close')) {
        deal.expected_close = nullableStringArg(args, 'expected_close');
      }
      if (args?.reset_expected_close === true) {
        deal.expected_close = null;
      }
      if (Object.prototype.hasOwnProperty.call(args ?? {}, 'contact_id')) {
        deal.contact_id = nullableStringArg(args, 'contact_id');
      }
      if (args?.reset_contact_id === true) {
        deal.contact_id = null;
      }
      if (Object.prototype.hasOwnProperty.call(args ?? {}, 'organization_id')) {
        deal.organization_id = nullableStringArg(args, 'organization_id');
      }
      if (args?.reset_organization_id === true) {
        deal.organization_id = null;
      }
      if (Object.prototype.hasOwnProperty.call(args ?? {}, 'notes')) {
        deal.notes = stringArg(args, 'notes');
      }
      if (args?.reset_owner === true) {
        deal.owner = null;
      } else if (Object.prototype.hasOwnProperty.call(args ?? {}, 'owner')) {
        deal.owner = nullableStringArg(args, 'owner');
      }
      deal.updated_at = timestamp;
      persistState();
      return deal;
    }

    function moveDealStage(args: InvokeArgs): BackendDeal {
      const deal = getDeal(args);
      const stage = stringArg(args, 'stage');
      if (stage) {
        changeStage(deal, stage);
        deal.updated_at = timestamp;
        persistState();
      }
      return deal;
    }

    function deleteDeal(args: InvokeArgs): void {
      const id = stringArg(args, 'id');
      state.deals = state.deals.filter((deal) => deal.id !== id);
      persistState();
    }

    function updateContact(args: InvokeArgs): BackendContact {
      const id = stringArg(args, 'id');
      const contact = state.contacts.find((candidate) => candidate.id === id && !candidate.deleted_at);
      if (!contact) {
        throw new Error(`Contact not found: ${id}`);
      }
      if (typeof args?.first_name === 'string') {
        contact.first_name = args.first_name;
      }
      if (typeof args?.last_name === 'string') {
        contact.last_name = args.last_name;
      }
      if (typeof args?.email === 'string') {
        contact.email = args.email;
      }
      if (typeof args?.phone === 'string') {
        contact.phone = args.phone;
      }
      if (typeof args?.org_name === 'string') {
        contact.org_name = args.org_name;
      }
      if (typeof args?.address === 'string') {
        contact.address = args.address;
      }
      if (typeof args?.city === 'string') {
        contact.city = args.city;
      }
      if (typeof args?.country === 'string') {
        contact.country = args.country;
      }
      if (typeof args?.notes === 'string') {
        contact.notes = args.notes;
      }
      if (args?.reset_owner === true) {
        contact.owner = null;
      } else if (typeof args?.owner === 'string') {
        contact.owner = nullableStringArg(args, 'owner');
      }
      contact.updated_at = timestamp;
      persistState();
      return contact;
    }

    function setContactLifecycle(args: InvokeArgs): BackendContact {
      const id = stringArg(args, 'id');
      const contact = state.contacts.find((candidate) => candidate.id === id && !candidate.deleted_at);
      if (!contact) {
        throw new Error(`Contact not found: ${id}`);
      }
      const lifecycle = stringArg(args, 'lifecycle') === 'lead' ? 'lead' : 'customer';
      contact.lifecycle = lifecycle;
      contact.updated_at = timestamp;
      persistState();
      return contact;
    }

    function listEntityLinks(args: InvokeArgs): BackendEntityLink[] {
      const entityType = stringArg(args, 'entity_type');
      const entityId = stringArg(args, 'entity_id');
      return state.entityLinks.filter((link) =>
        !link.deleted_at && link.entity_type === entityType && link.entity_id === entityId
      );
    }

    function createEntityLink(args: InvokeArgs): BackendEntityLink {
      const kind = stringArg(args, 'kind') === 'path' ? 'path' : 'url';
      const target = stringArg(args, 'target');
      const title = nullableStringArg(args, 'title')
        ?? (kind === 'path' ? target.split(/[\\/]/).pop() || target : target);
      const link: BackendEntityLink = {
        id: nextId('link'),
        entity_type: stringArg(args, 'entity_type'),
        entity_id: stringArg(args, 'entity_id'),
        title,
        kind,
        target,
        created_at: timestamp,
        updated_at: timestamp,
        deleted_at: null,
        device_id: 'browser-smoke-device',
      };
      state.entityLinks.unshift(link);
      persistState();
      return link;
    }

    function deleteEntityLink(args: InvokeArgs): void {
      const id = stringArg(args, 'id');
      const link = state.entityLinks.find((candidate) => candidate.id === id);
      if (!link) {
        throw new Error(`Link not found: ${id}`);
      }
      link.deleted_at = timestamp;
      persistState();
    }

    function createActivity(args: InvokeArgs): BackendActivity {
      const created = new Date().toISOString();
      const activity: BackendActivity = {
        id: nextId('activity'),
        activity_type: stringArg(args, 'activity_type', 'task'),
        title: stringArg(args, 'title'),
        description: stringArg(args, 'description'),
        due_date: nullableStringArg(args, 'due_date'),
        completed: args?.completed === true,
        contact_id: nullableStringArg(args, 'contact_id'),
        deal_id: nullableStringArg(args, 'deal_id'),
        created_at: created,
        updated_at: created,
      };
      const organization = nullableStringArg(args, 'organization_id');
      if (organization && !state.organizations.some((row) => row.id === organization && !row.deleted_at)) {
        throw new Error('Organization not found');
      }
      state.activities.unshift(activity);
      for (const [type, id] of [
        ['organization', organization], ['contact', activity.contact_id], ['deal', activity.deal_id],
      ] as const) {
        if (id) addActivityLink({ activity_id: activity.id, entity_type: type, entity_id: id }, false);
      }
      persistState();
      return activity;
    }

    function updateActivity(args: InvokeArgs): BackendActivity {
      const id = stringArg(args, 'id');
      const activity = state.activities.find((candidate) => candidate.id === id);
      if (!activity) {
        throw new Error(`Activity not found: ${id}`);
      }

      if (typeof args?.activity_type === 'string') {
        activity.activity_type = args.activity_type;
      }
      if (typeof args?.title === 'string') {
        activity.title = args.title;
      }
      if (typeof args?.description === 'string') {
        activity.description = args.description;
      }
      if (args?.reset_due_date === true) {
        activity.due_date = null;
      } else if (typeof args?.due_date === 'string') {
        activity.due_date = args.due_date.trim() || null;
      }
      if (args?.reset_contact_id === true) {
        activity.contact_id = null;
      } else if (typeof args?.contact_id === 'string') {
        activity.contact_id = args.contact_id.trim() || null;
      }
      if (args?.reset_deal_id === true) {
        activity.deal_id = null;
      } else if (typeof args?.deal_id === 'string') {
        activity.deal_id = args.deal_id.trim() || null;
      }
      activity.updated_at = new Date().toISOString();
      persistState();
      return activity;
    }

    function markActivityComplete(args: InvokeArgs): BackendActivity {
      const activity = updateActivity({ id: stringArg(args, 'id') });
      activity.completed = true;
      activity.updated_at = new Date().toISOString();
      persistState();
      return activity;
    }

    function markActivityIncomplete(args: InvokeArgs): BackendActivity {
      const activity = updateActivity({ id: stringArg(args, 'id') });
      activity.completed = false;
      activity.updated_at = new Date().toISOString();
      persistState();
      return activity;
    }

    function addActivityLink(args: InvokeArgs, persist = true): BackendActivityLink {
      const existing = state.activityLinks.find((link) =>
        !link.deleted_at && link.activity_id === args?.activity_id &&
        link.entity_type === args?.entity_type && link.entity_id === args?.entity_id);
      if (existing) return existing;
      const link: BackendActivityLink = {
        id: nextId('activity-link'),
        activity_id: stringArg(args, 'activity_id'),
        entity_type: stringArg(args, 'entity_type') as BackendActivityLink['entity_type'],
        entity_id: stringArg(args, 'entity_id'),
        created_at: timestamp,
        deleted_at: null,
        device_id: 'browser-smoke-device',
      };
      state.activityLinks.push(link);
      if (persist) persistState();
      return link;
    }

    function listActivityLinks(args: InvokeArgs): BackendActivityLink[] {
      const activityId = stringArg(args, 'activity_id');
      return state.activityLinks.filter((link) => link.activity_id === activityId && !link.deleted_at);
    }

    function listActivitiesForDeals(args: InvokeArgs): BackendActivity[] {
      const dealIds = new Set(stringArrayArg(args, 'deal_ids'));
      if (dealIds.size === 0) {
        return [];
      }
      const linkedActivityIds = new Set(
        state.activityLinks
          .filter((link) => link.entity_type === 'deal' && dealIds.has(link.entity_id) && !link.deleted_at)
          .map((link) => link.activity_id),
      );
      return state.activities.filter(
        (activity) =>
          (activity.deal_id && dealIds.has(activity.deal_id)) || linkedActivityIds.has(activity.id),
      );
    }

    function listActivityLinksForActivities(args: InvokeArgs): BackendActivityLink[] {
      const activityIds = new Set(stringArrayArg(args, 'activity_ids'));
      if (activityIds.size === 0) {
        return [];
      }
      return state.activityLinks.filter((link) => activityIds.has(link.activity_id) && !link.deleted_at);
    }

    function getActivityDayLabels(args: InvokeArgs) {
      const ids = args?.activity_ids;
      if (!Array.isArray(ids) || ids.length > 15) throw new Error('Invalid Day page');
      const selected = new Set(ids);
      const activities: BackendActivity[] = state.activities;
      const contacts: BackendContact[] = state.contacts;
      const organizations: BackendOrganization[] = state.organizations;
      const deals: BackendDeal[] = state.deals;
      const rows = activities.filter(({ id, deleted_at }) => selected.has(id) && !deleted_at);
      const linkedIds = { contact: new Set<string>(), organization: new Set<string>(), deal: new Set<string>() };
      for (const { contact_id, deal_id } of rows) {
        if (contact_id) linkedIds.contact.add(contact_id);
        if (deal_id) linkedIds.deal.add(deal_id);
      }
      const links = listActivityLinksForActivities({ activity_ids: rows.map(({ id }) => id) });
      for (const { entity_type, entity_id } of links) linkedIds[entity_type].add(entity_id);
      return {
        contacts: contacts.filter(({ id, deleted_at }) => !deleted_at && linkedIds.contact.has(id))
          .map(({ id, first_name, last_name, email }) => ({ id, first_name, last_name, email })),
        organizations: organizations.filter(({ id, deleted_at }) => !deleted_at && linkedIds.organization.has(id))
          .map(({ id, name }) => ({ id, name })),
        deals: deals.filter(({ id, deleted_at }) => !deleted_at && linkedIds.deal.has(id))
          .map(({ id, title }) => ({ id, name: title })),
      };
    }

    function globalSearch(args: InvokeArgs): BackendGlobalSearchResult[] {
      const query = stringArg(args, 'query').toLowerCase();
      const limit = numberArg(args, 'limit', 8);
      if (!query.trim()) {
        return [];
      }

      const results: BackendGlobalSearchResult[] = [];
      for (const contact of state.contacts) {
        if (matchesText([contact.first_name, contact.last_name, contact.email], query)) {
          results.push({
            entity_type: 'contact',
            entity_id: contact.id,
            title: [contact.first_name, contact.last_name].filter(Boolean).join(' ') || contact.email || contact.id,
            subtitle: contact.email || contact.org_name || 'Contact',
            match_field: 'contact',
          });
        }
      }
      for (const organization of state.organizations) {
        if (matchesText([organization.name, organization.email, organization.website], query)) {
          results.push({
            entity_type: 'organization',
            entity_id: organization.id,
            title: organization.name,
            subtitle: organization.email || organization.website || 'Organization',
            match_field: 'organization',
          });
        }
      }
      for (const deal of state.deals) {
        if (matchesText([deal.title, deal.notes], query)) {
          results.push({
            entity_type: 'deal',
            entity_id: deal.id,
            title: deal.title,
            subtitle: `${deal.stage} deal`,
            match_field: 'deal',
          });
        }
      }
      for (const activity of state.activities) {
        if (matchesText([activity.title, activity.description], query)) {
          results.push({
            entity_type: 'activity',
            entity_id: activity.id,
            title: activity.title,
            subtitle: activity.activity_type,
            match_field: 'activity',
          });
        }
      }

      return results.slice(0, limit);
    }

    function listUpcomingActivities(args: InvokeArgs): BackendActivity[] {
      const limit = numberArg(args, 'limit', 10);
      return state.activities
        .filter((activity) => !activity.completed)
        .sort((left, right) =>
          (Date.parse(left.due_date ?? '') || Number.MAX_SAFE_INTEGER) -
          (Date.parse(right.due_date ?? '') || Number.MAX_SAFE_INTEGER)
        )
        .slice(0, limit);
    }

    function getDashboardStats() {
      const activeContacts = state.contacts.filter(
        (contact) => !contact.deleted_at && contact.contact_type !== 'organization',
      );
      const activeOrganizations = state.organizations.filter((organization) => !organization.deleted_at);
      const activeDeals = state.deals.filter(
        (deal) => deal.stage !== 'Closed Won' && deal.stage !== 'Closed Lost',
      );
      const pendingActivities = state.activities.filter((activity) => !activity.completed);
      const now = Date.now();

      const buckets = new Map<string, { currency: string; total_value: number; deal_count: number }>();
      for (const deal of activeDeals) {
        const currency = deal.currency || 'USD';
        const bucket = buckets.get(currency) ?? { currency, total_value: 0, deal_count: 0 };
        bucket.total_value += deal.value;
        bucket.deal_count += 1;
        buckets.set(currency, bucket);
      }

      return {
        total_contacts: activeContacts.length,
        total_organizations: activeOrganizations.length,
        active_deals: activeDeals.length,
        pipeline_value: activeDeals.reduce((sum, deal) => sum + deal.value, 0),
        pipeline_value_by_currency: [...buckets.values()],
        upcoming_activities: pendingActivities.length,
        overdue_activities: pendingActivities.filter((activity) => {
          const dueTs = Date.parse(activity.due_date ?? '');
          return Number.isFinite(dueTs) && dueTs < now;
        }).length,
      };
    }

    function getPipelineConversionReport() {
      const totalDeals = state.deals.length;
      const closedWon = state.deals.filter((deal) => deal.stage === 'Closed Won').length;
      const closedLost = state.deals.filter((deal) => deal.stage === 'Closed Lost').length;
      const closedTotal = closedWon + closedLost;
      const stages = ['Lead', 'Qualified', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost'];

      return {
        generated_at: timestamp,
        total_deals: totalDeals,
        open_deals: state.deals.filter((deal) => deal.stage !== 'Closed Won' && deal.stage !== 'Closed Lost').length,
        closed_won: closedWon,
        closed_lost: closedLost,
        overall_win_rate: closedTotal > 0 ? closedWon / closedTotal : 0,
        stage_metrics: stages.map((stage) => {
          const deals = state.deals.filter((deal) => deal.stage === stage);
          const totalValue = deals.reduce((sum, deal) => sum + deal.value, 0);
          return {
            stage,
            count: deals.length,
            total_value: totalValue,
            weighted_value: deals.reduce((sum, deal) => sum + deal.value * (deal.probability / 100), 0),
            stage_share: totalDeals > 0 ? deals.length / totalDeals : 0,
          };
        }),
        transition_metrics: [
          ['Lead', 'Qualified'], ['Qualified', 'Proposal'], ['Proposal', 'Negotiation'],
          ['Negotiation', 'Closed Won'], ['Negotiation', 'Closed Lost'],
        ].map(([from_stage, to_stage]) => {
          const observed = state.deals.map((deal: BackendDeal) => paths[deal.id]) as string[][];
          const from_count = observed.filter((path) => path.includes(from_stage)).length;
          const to_count = observed.filter((path) => path.some((stage, i) =>
            stage === from_stage && path[i + 1] === to_stage)).length;
          return { from_stage, to_stage, from_count, to_count, ratio: from_count ? to_count / from_count : 0 };
        }),
      };
    }

    function getActivityFunnelReport() {
      const totalActivities = state.activities.length;
      const completedActivities = state.activities.filter((activity) => activity.completed).length;
      const pendingActivities = state.activities.filter((activity) => !activity.completed).length;
      const now = Date.now();
      const overdueActivities = state.activities.filter((activity) => {
        const dueTs = Date.parse(activity.due_date ?? '');
        return !activity.completed && Number.isFinite(dueTs) && dueTs < now;
      }).length;
      const activityTypes = ['task', 'call', 'meeting', 'email'];

      return {
        generated_at: timestamp,
        total_activities: totalActivities,
        completed_activities: completedActivities,
        pending_activities: pendingActivities,
        overdue_activities: overdueActivities,
        completion_rate: totalActivities > 0 ? completedActivities / totalActivities : 0,
        overdue_rate: totalActivities > 0 ? overdueActivities / totalActivities : 0,
        by_type: activityTypes.map((activity_type) => {
          const activities = state.activities.filter((activity) => activity.activity_type === activity_type);
          const completed = activities.filter((activity) => activity.completed).length;
          return {
            activity_type,
            total: activities.length,
            completed,
            pending: activities.length - completed,
            completion_rate: activities.length > 0 ? completed / activities.length : 0,
          };
        }).filter((metric) => metric.total > 0),
        due_buckets: {
          overdue: overdueActivities,
          due_today: 0,
          due_next_7_days: pendingActivities,
          due_later: 0,
          no_due_date: state.activities.filter((activity) => !activity.due_date).length,
        },
      };
    }

    const staticResponses: Record<string, unknown> = {
      get_settings: {
        language: 'en',
        currency: 'USD',
        theme: 'system',
        date_format: 'MMM D, YYYY',
        sync_enabled: 'false',
        sync_url: '',
        notifications_enabled: 'false',
        reminder_lead_minutes: '30',
        email_integration_enabled: 'false',
        smtp_host: '',
        smtp_port: '587',
        smtp_username: '',
        smtp_from: '',
        imap_host: '',
        imap_port: '993',
        imap_username: '',
      },
      get_dashboard_stats: {
        total_contacts: 0,
        total_organizations: 0,
        active_deals: 0,
        pipeline_value: 0,
        pipeline_value_by_currency: [],
        upcoming_activities: 0,
        overdue_activities: 0,
      },
      get_pipeline_conversion_report: {
        generated_at: '2026-06-24T00:00:00Z',
        total_deals: 0,
        open_deals: 0,
        closed_won: 0,
        closed_lost: 0,
        overall_win_rate: 0,
        stage_metrics: [],
        transition_metrics: [],
      },
      get_activity_funnel_report: {
        generated_at: '2026-06-24T00:00:00Z',
        total_activities: 0,
        completed_activities: 0,
        pending_activities: 0,
        overdue_activities: 0,
        completion_rate: 0,
        overdue_rate: 0,
        by_type: [],
        due_buckets: {
          overdue: 0,
          due_today: 0,
          due_next_7_days: 0,
          due_later: 0,
          no_due_date: 0,
        },
      },
      list_upcoming_activities: [],
      get_seller_rules: [],
      list_seller_rule_drafts: [],
      list_contact_duplicate_candidates: [],
      list_contact_duplicate_page: { candidates: [], total: 0 },
      list_custom_field_defs: [],
      list_custom_field_values: [],
      list_custom_field_values_for_type: [],
      list_notes_for_entity: [],
      list_tags_for_entity: [],
      list_tags: [],
      list_recent_audit_log: [],
      list_pending_proposed_actions: [],
      list_external_clients: [],
      'plugin:notification|is_permission_granted': false,
    };

    let callbackId = 0;
    const callbacks = new Map<number, (...args: unknown[]) => unknown>();
    const lockListeners = new Set<number>();
    Object.assign(window, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: {
        unregisterListener: (_event: string, id: number) => callbacks.delete(id),
      },
    });

    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args?: InvokeArgs) => {
        window.__crmSmokeCalls.push(cmd);
        if (sessionStorage.getItem('900crm.browser-smoke.lock-events') === 'yes' && args?.event === 'workspace-locked') {
          if (cmd === 'plugin:event|listen' && typeof args.handler === 'number') {
            lockListeners.add(args.handler);
            return args.handler;
          }
          if (cmd === 'plugin:event|unlisten' && typeof args.eventId === 'number') {
            lockListeners.delete(args.eventId);
            return;
          }
        }
        if (cmd === 'get_protection_status') {
          if (sessionStorage.getItem('900crm.browser-smoke.fail-protection') === 'yes') {
            throw new Error('workspace_status_unavailable');
          }
          return protectionStatus();
        }
        if (cmd === 'unlock_workspace') {
          if ((protection.code && await fixtureDigest(stringArg(args, 'app_lock_code')) !== protection.code)
              || (protection.workspace && await fixtureDigest(stringArg(args, 'passphrase')) !== protection.workspace)) {
            throw new Error('unlock_failed');
          }
          protection.locked = false;
          return saveProtection();
        }
        if (protection.locked) throw new Error('workspace_locked');
        switch (cmd) {
          case 'enable_workspace_encryption':
            protection.workspace = await fixtureDigest(stringArg(args, 'passphrase'));
            return saveProtection();
          case 'enable_app_lock':
            protection.code = await fixtureDigest(stringArg(args, 'app_lock_code'));
            return saveProtection();
          case 'disable_app_lock':
            if (await fixtureDigest(stringArg(args, 'app_lock_code')) !== protection.code) {
              throw new Error('app_lock_rejected');
            }
            delete protection.code;
            return saveProtection();
          case 'lock_workspace': {
            if (!protection.code && !protection.workspace) throw new Error('not_protected');
            protection.locked = true;
            const status = saveProtection();
            for (const id of lockListeners) {
              callbacks.get(id)?.({ event: 'workspace-locked', id, payload: null });
            }
            return status;
          }
          case 'save_deal_quote':
            return saveQuote(args);
          case 'get_deal_quote':
            return quotes[stringArg(args, 'deal_id')] ?? null;
          case 'list_contacts':
            return listContacts(args);
          case 'create_contact':
            return createContact(args);
          case 'update_contact':
            return updateContact(args);
          case 'set_contact_lifecycle':
            return setContactLifecycle(args);
          case 'list_entity_links':
            return listEntityLinks(args);
          case 'create_entity_link':
            return createEntityLink(args);
          case 'delete_entity_link':
            deleteEntityLink(args);
            return;
          case 'update_entity_link':
            throw new Error('update_entity_link is not used in browser smoke tests');
          case 'list_saved_views': {
            const entityType = stringArg(args, 'entity_type');
            return state.savedViews.filter((view) => !view.deleted_at && view.entity_type === entityType);
          }
          case 'create_saved_view': {
            const name = stringArg(args, 'name').trim();
            const entityType = stringArg(args, 'entity_type');
            if (!name) {
              throw new Error('Saved view name is required');
            }
            if (state.savedViews.some((view) =>
              !view.deleted_at
              && view.entity_type === entityType
              && view.name.toLowerCase() === name.toLowerCase()
            )) {
              throw new Error(`A saved view named '${name}' already exists`);
            }
            const view = {
              id: nextId('view'),
              entity_type: entityType,
              name,
              filters_json: stringArg(args, 'filters_json') || '{}',
              created_at: timestamp,
              updated_at: timestamp,
              deleted_at: null,
            };
            state.savedViews.push(view);
            persistState();
            return view;
          }
          case 'update_saved_view': {
            const id = stringArg(args, 'id');
            const view = state.savedViews.find((row) => row.id === id && !row.deleted_at);
            if (!view) throw new Error('Saved view not found: ' + id);
            view.name = stringArg(args, 'name');
            view.filters_json = stringArg(args, 'filters_json');
            persistState();
            return view;
          }
          case 'delete_saved_view': {
            const id = stringArg(args, 'id');
            const view = state.savedViews.find((candidate) => candidate.id === id);
            if (!view) {
              throw new Error(`Saved view not found: ${id}`);
            }
            view.deleted_at = timestamp;
            persistState();
            return;
          }
          case 'get_contact': {
            const id = stringArg(args, 'id');
            const contact = state.contacts.find((candidate) => candidate.id === id && !candidate.deleted_at);
            if (!contact) {
              throw new Error(`Contact not found: ${id}`);
            }
            return contact;
          }
          case 'list_organizations':
            return state.organizations.filter((organization) => !organization.deleted_at);
          case 'get_organization': {
            const id = stringArg(args, 'id');
            const organization = state.organizations.find((candidate) => candidate.id === id && !candidate.deleted_at);
            if (!organization) {
              throw new Error(`Organization not found: ${id}`);
            }
            return organization;
          }
          case 'create_organization':
            return createOrganization(args);
          case 'link_contact_to_organization':
            return linkContactToOrganization(args);
          case 'list_deals':
            return windowRows(state.deals, args);
          case 'create_deal':
            return createDeal(args);
          case 'get_deal':
            return getDeal(args);
          case 'update_deal':
            return updateDeal(args);
          case 'move_deal_stage':
            return moveDealStage(args);
          case 'delete_deal':
            deleteDeal(args);
            return;
          case 'get_pipeline_summary':
            return [];
          case 'list_contact_insights': {
            const ids = new Set(stringArrayArg(args, 'contact_ids'));
            const linksByActivity = new Map<string, Set<string>>();
            for (const link of state.activityLinks) {
              if (!link.deleted_at && link.entity_type === 'contact' && ids.has(link.entity_id)) {
                const related = linksByActivity.get(link.activity_id) ?? new Set<string>();
                related.add(link.entity_id);
                linksByActivity.set(link.activity_id, related);
              }
            }
            const pending = state.activities.filter((activity) => !activity.completed)
              .flatMap((activity) => {
                const related = new Set(linksByActivity.get(activity.id));
                if (activity.contact_id && ids.has(activity.contact_id)) related.add(activity.contact_id);
                return [...related].map((contact_id) => ({ contact_id, activity_id: activity.id, title: activity.title, due_date: activity.due_date, created_at: activity.created_at }));
              });
            const cursor = args?.cursor;
            if (cursor != null && (typeof cursor !== 'string' || !/^\d+$/.test(cursor))) throw new Error('Invalid contact insight cursor');
            const start = cursor == null ? 0 : Number(cursor);
            const limit = numberArg(args, 'limit', 500);
            const page = pending.slice(start, start + limit);
            const open_deal_contact_ids = cursor == null
              ? [...new Set(state.deals.filter((deal) => deal.contact_id && ids.has(deal.contact_id) && !['closed won', 'closedwon', 'closed lost', 'closedlost'].includes(deal.stage.trim().toLowerCase())).map((deal) => deal.contact_id!))]
              : [];
            return { open_deal_contact_ids, pending: page, next_cursor: start + limit < pending.length ? String(start + limit) : null };
          }
          case 'list_activities':
            return listActivities(args);
          case 'list_activity_day_schedule': {
            const compare = (left: string, right: string) => left < right ? -1 : Number(left > right);
            return state.activities.map(({ id, due_date, completed, created_at, updated_at }) =>
              ({ id, due_date, completed, created_at, updated_at })).sort((left, right) => {
              const due = left.due_date === null
                ? Number(right.due_date !== null)
                : right.due_date === null ? -1 : compare(left.due_date, right.due_date);
              return due || compare(right.created_at, left.created_at) || compare(left.id, right.id);
            });
          }
          case 'get_activity_day_rows': {
            const ids = args?.activity_ids;
            if (!Array.isArray(ids) || ids.length > 15) throw new Error('Invalid Day page');
            const selected = new Set(ids);
            return state.activities.filter(({ id }) => selected.has(id));
          }
          case 'get_activity_day_labels':
            return getActivityDayLabels(args);
          case 'list_reminder_activities':
            return windowRows(state.activities.filter((row) =>
              !row.completed && row.due_date && row.due_date.length > 10
              && Date.parse(row.due_date) > Date.parse(stringArg(args, 'after'))
              && Date.parse(row.due_date) <= Date.parse(stringArg(args, 'before'))), args);
          case 'list_activities_for_deals':
            return windowRows(listActivitiesForDeals(args), args);
          case 'list_activity_links_for_activities':
            return windowRows(listActivityLinksForActivities(args), args);
          case 'list_caldav_publish_candidates': {
            const query = stringArg(args, 'query').toLowerCase();
            return state.activities
              .filter((a) => !a.completed && a.due_date && a.title.toLowerCase().includes(query))
              .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)) || a.id.localeCompare(b.id))
              .slice(0, 50)
              .map(({ id, title, due_date }) => ({ id, title, due_date }));
          }
          case 'get_pocket_snapshot': {
            const ids = args?.contact_ids as string[];
            const contacts = state.contacts.filter((c) => !c.deleted_at && ids.includes(c.id));
            if (contacts.length !== ids.length || ids.length > 25) throw new Error('Invalid selection');
            return {
              format: '900crm-pocket-v1', workspaceId: 'smoke-workspace',
              contacts: contacts.map((c) => ({ id: c.id, name: [c.first_name, c.last_name].join(' ').trim() || c.org_name.trim() || c.id, phone: c.phone })),
              activities: state.activities.filter((a) => !a.completed && a.contact_id && ids.includes(a.contact_id))
                .slice(0, 50).map((a) => ({ contactId: a.contact_id, title: a.title, dueDate: a.due_date })),
            };
          }
          case 'preview_pocket_logs': {
            const packet = args?.packet as { workspaceId: string; logs: Record<string, string>[] };
            if (packet.workspaceId !== 'smoke-workspace') throw new Error('pocket_wrong_workspace');
            const ids = new Set(packet.logs.map((log) => log.contactId));
            const contacts = state.contacts.filter((c) => !c.deleted_at && ids.has(c.id));
            if (contacts.length !== ids.size || ids.size > 25) throw new Error('Invalid logs');
            return contacts.map((c) => ({ id: c.id, name: [c.first_name, c.last_name].join(' ').trim() || c.org_name.trim() || c.id, phone: c.phone }));
          }
          case 'import_pocket_logs': {
            const packet = args?.packet as { workspaceId: string; logs: Record<string, string>[] };
            if (packet.workspaceId !== 'smoke-workspace') throw new Error('Wrong workspace');
            let created = 0;
            for (const log of packet.logs) {
              if (pocketLogIds.has(log.id)) continue;
              createActivity({ activity_type: log.type, title: log.title, description: log.notes,
                contact_id: log.contactId, completed: true, due_date: log.at });
              pocketLogIds.add(log.id);
              created++;
            }
            return { created, skipped: packet.logs.length - created };
          }
          case 'create_activity_series': {
            const input = stringArg(args, 'due_date');
            const [year, month, day] = input.slice(0, 10).split('-').map(Number);
            const count = Number(args?.count);
            if (count < 2 || count > 52 || !Number.isInteger(count)) throw new Error('Invalid series');
            return Array.from({ length: count }, (_, index) => {
              const date = new Date(Date.UTC(year, month - 1, day));
              if (args?.frequency === 'monthly') {
                const last = new Date(Date.UTC(year, month + index, 0)).getUTCDate();
                date.setUTCMonth(month - 1 + index, Math.min(last, day));
              } else {
                date.setUTCDate(day + index * (args?.frequency === 'weekly' ? 7 : 1));
              }
              const due = date.toISOString().slice(0, 10) + input.slice(10);
              return createActivity({ ...args, due_date: due.length === 10 ? due : new Date(due).toISOString() });
            });
          }
          case 'delete_activity': {
            const id = stringArg(args, 'id');
            state.activities = state.activities.filter((a) => a.id !== id);
            state.activityLinks = state.activityLinks.filter((link) => link.activity_id !== id);
            persistState();
            return;
          }
          case 'create_activity':
            return createActivity(args);
          case 'update_activity':
            return updateActivity(args);
          case 'mark_activity_complete':
            return markActivityComplete(args);
          case 'mark_activity_incomplete':
            return markActivityIncomplete(args);
          case 'list_upcoming_activities':
            return listUpcomingActivities(args);
          case 'get_dashboard_stats':
            return getDashboardStats();
          case 'get_pipeline_conversion_report':
            return getPipelineConversionReport();
          case 'get_activity_funnel_report':
            return getActivityFunnelReport();
          case 'list_activity_links':
            return listActivityLinks(args);
          case 'add_activity_link':
            return addActivityLink(args);
          case 'global_search':
            return globalSearch(args);
          case 'pick_local_bookmark':
            return null;
          case 'open_local_bookmark': {
            const linkId = stringArg(args, 'link_id');
            if (!listEntityLinks(args).some((link) => link.id === linkId && link.kind === 'path')) {
              throw new Error('Local file bookmark not found');
            }
            return undefined;
          }
          case 'pick_local_file': {
            const operation = stringArg(args, 'operation');
            if (operation !== 'backup_create' && operation !== 'backup_restore') return null;
            return { grant_id: 'chosen-' + operation, display_path: '/mock/' + operation };
          }
          case 'create_local_backup':
          case 'restore_local_backup_to_app_data':
          case 'validate_local_backup': {
            const operation = cmd === 'create_local_backup' ? 'backup_create' : 'backup_restore';
            if (args?.grant_id !== 'chosen-' + operation || args?.backup_dir !== undefined) {
              throw new Error('Expected the matching picker selection');
            }
            const passphrase = stringArg(args, 'passphrase');
            const key = passphrase ? await fixtureDigest(passphrase) : protection.workspace;
            if (operation === 'backup_create') {
              protection.backup = key;
              saveProtection();
            } else if (protection.backup && key !== protection.backup) {
              throw new Error(passphrase ? 'backup_passphrase_rejected' : 'backup_passphrase_required');
            }
            if (cmd === 'restore_local_backup_to_app_data') {
              if (!args?.confirm_destructive_restore) throw new Error('Confirmation required');
              return { database_path: '/mock/restored.db', restored_at: timestamp };
            }
            return {
              backup_dir: '/mock/' + operation,
              metadata: { created_at: timestamp, schema_version: schemaVersion, app_version: appVersion, device_id: 'mock', encrypted: Boolean(protection.backup) },
            };
          }
          default:
            if (Object.prototype.hasOwnProperty.call(staticResponses, cmd)) {
              return staticResponses[cmd];
            }
            throw new Error(`Unmocked Tauri invoke in browser smoke test: ${cmd}`);
        }
      },
      transformCallback: (callback) => {
        callbackId += 1;
        callbacks.set(callbackId, callback);
        return callbackId;
      },
      unregisterCallback: (id) => { callbacks.delete(id); },
      convertFileSrc: (filePath: string) => filePath,
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main' },
      },
    };
  }, { appVersion, schemaVersion });
}

export async function loadAppRoot(page: Page, url = '/') {
  await page.goto(url);
  await page.waitForFunction(() => '__900crmSyncHashRoute' in window);
}

let routeLoad = 0;

export async function loadHashRoute(page: Page, route: string) {
  // A hash-only goto can race an immediate reload and reopen the previous
  // record. Request one fresh document so the shim reads its latest data.
  await loadAppRoot(page, `/?smoke=${++routeLoad}#${route}`);
  await expect(page).toHaveURL(new RegExp(`#${route}$`));
}
