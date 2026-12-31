#!/usr/bin/env node
/* global fetch, window, document */

import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readSchemaVersion } from './ci/schema-version.mjs';

const BASE_URL = 'http://127.0.0.1:1420';
const ASSET_DIR = 'docs/assets/readme';
const VIEWPORT = { width: 1600, height: 1000 };
const { version: appVersion } = JSON.parse(
  await readFile(new URL('../apps/desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
);
const schemaVersion = readSchemaVersion();

const shots = [
  {
    route: '/settings/data',
    file: '900crm-data-management.png',
    viewport: { width: 960, height: 1254 },
    waitFor: 'Settings',
    waitForText: 'Backup & Restore',
    scrollTo: 'Backup & Restore',
  },
  {
    route: '/contacts',
    file: '900crm-contacts.png',
    waitFor: 'Contacts',
    waitForText: 'Leila Abebe',
  },
  {
    route: '/pipeline',
    file: '900crm-pipeline.png',
    viewport: { width: 1980, height: 1540 },
    waitFor: 'Pipeline',
    waitForText: 'Market inventory rollout',
  },
  {
    route: '/activities',
    file: '900crm-activities.png',
    viewport: { width: 1440, height: 554 },
    waitFor: 'Activities',
    waitForText: 'Prepare renewal proposal',
  },
  {
    route: '/',
    file: '900crm-dashboard.png',
    viewport: { width: 1440, height: 674 },
    waitFor: 'Dashboard',
    waitForText: 'Prepare renewal proposal',
  },
];

const viteBin = join(process.cwd(), 'node_modules', '.bin', 'vite');
const server = spawn(viteBin, ['dev', '--host', '127.0.0.1'], {
  cwd: 'apps/desktop',
  stdio: ['ignore', 'pipe', 'pipe'],
});

server.stdout.on('data', (chunk) => process.stdout.write(chunk));
server.stderr.on('data', (chunk) => process.stderr.write(chunk));

try {
  await mkdir(ASSET_DIR, { recursive: true });
  await waitForServer(BASE_URL);
  await captureScreenshots();
} finally {
  server.kill('SIGTERM');
}

async function waitForServer(url) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Keep polling until Vite is ready.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function captureScreenshots() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  page.on('console', (message) => {
    if (message.type() === 'error' || process.env.DEBUG_README_SCREENSHOTS === '1') {
      console.error(`[browser:${message.type()}] ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => {
    console.error(`[browser:pageerror] ${error.message}`);
  });
  // Keep the synthetic schedule stable across capture dates.
  await page.clock.setFixedTime(new Date(2026, 6, 2, 10));
  await installScreenshotShim(page, process.env.DEBUG_README_SCREENSHOTS === '1');

  for (const shot of shots) {
    await page.setViewportSize(shot.viewport ?? VIEWPORT);
    await navigateHashRoute(page, shot.route);
    try {
      await page.getByRole('heading', { name: shot.waitFor }).first().waitFor();
    } catch (error) {
      const routeState = await page.evaluate(() => ({
        href: window.location.href,
        hash: window.location.hash,
      }));
      const mainText = await page.locator('.app-main').innerText().catch(() => '<main unavailable>');
      console.error(`Timed out waiting for heading "${shot.waitFor}" on ${shot.route}`);
      console.error(JSON.stringify(routeState));
      console.error(mainText);
      throw error;
    }
    await prepareShot(page, shot.file);
    if (shot.file === '900crm-dashboard.png') {
      await waitForDashboardReady(page);
    }
    await page.locator('.toast').waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
    try {
      await page.getByText(shot.waitForText).first().waitFor();
    } catch (error) {
      const mainText = await page.locator('.app-main').innerText().catch(() => '<main unavailable>');
      const probe = await page.evaluate(async () => {
        const internals = window.__TAURI_INTERNALS__;
        if (!internals?.invoke) return 'missing invoke';
        const result = await internals.invoke('list_contacts', { params: {} });
        return JSON.stringify(result);
      }).catch((err) => `probe failed: ${err instanceof Error ? err.message : String(err)}`);
      console.error(`Timed out waiting for "${shot.waitForText}" on ${shot.route}`);
      console.error(mainText);
      console.error(probe);
      throw error;
    }

    if (shot.scrollTo) {
      await page.getByText(shot.scrollTo).first().scrollIntoViewIfNeeded();
    } else {
      await page.evaluate(() => window.scrollTo(0, 0));
    }

    await page.locator('.page-content').first().screenshot({
      path: join(ASSET_DIR, shot.file),
      animations: 'disabled',
    });
  }

  await browser.close();
}

async function navigateHashRoute(page, route) {
  await page.goto(`${BASE_URL}/#${route}`, { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
}

async function prepareShot(page, file) {
  if (file === '900crm-contacts.png') {
    await page.locator('.page-header').getByRole('button', { name: 'Add Contact' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add Contact' });
    await dialog.getByLabel('First Name').fill('Leila');
    await dialog.getByLabel('Last Name').fill('Abebe');
    await dialog.getByLabel('Email').fill('leila.abebe@example.org');
    await dialog.getByLabel('Phone').fill('+251 911 010 606');
    await dialog.getByLabel('Organization').fill('Addis Textile Collective');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.waitFor({ state: 'hidden' });
  }

  if (file === '900crm-pipeline.png') {
    await page.getByRole('combobox', { name: 'Sort deals' }).selectOption({ label: 'Next activity' });
  }

  if (file === '900crm-activities.png') {
    await page.locator('.page-header').getByRole('button', { name: /^Add Activity$/ }).click();
    const quickAddForm = page.getByRole('form', { name: 'Add Activity' });
    await quickAddForm.getByLabel('Subject').fill('Check delivery options');
    await quickAddForm.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByText('Check delivery options', { exact: true }).waitFor();
  }
}

async function waitForDashboardReady(page) {
  await page.waitForFunction(() => document.querySelectorAll('.dashboard-page .skeleton').length === 0);
  await page.waitForFunction(() => {
    const text = document.querySelector('.dashboard-page')?.textContent ?? '';
    return !text.includes('...') && !text.includes('…') && !text.includes('No activities yet');
  });
  await page.locator('.dashboard-activity .activity-item').first().waitFor();
  await page.getByText('Prepare renewal proposal').first().waitFor();
  await page.getByText('$69,000').first().waitFor();
}

async function installScreenshotShim(page, debugEnabled) {
  await page.addInitScript(({ debug, appVersion, schemaVersion }) => {
    const timestamp = '2026-06-24T12:00:00.000Z';
    const callTime = new Date(2026, 6, 2, 14, 30).toISOString();
    if (debug) {
      console.debug('[readme-shim] installed');
    }

    const contacts = [
      contact('contact-001', 'Amina', 'Okafor', 'amina.okafor@example.org', '+234 800 010 1001', 'Kijani Market Cooperative', 'Lagos', 'Nigeria'),
      contact('contact-002', 'Daniel', 'Mensah', 'daniel.mensah@example.org', '+233 240 010 202', 'Accra School Supplies', 'Accra', 'Ghana'),
      contact('contact-003', 'Priya', 'Nair', 'priya.nair@example.org', '+91 80 5555 0142', 'Mango Health Clinic', 'Bengaluru', 'India'),
      contact('contact-004', 'Samira', 'Hassan', 'samira.hassan@example.org', '+254 700 010 404', 'Nile Field Services', 'Nairobi', 'Kenya'),
      contact('contact-005', 'Mateo', 'Silva', 'mateo.silva@example.org', '+55 11 5555 0105', 'Sol Verde Retail', 'Sao Paulo', 'Brazil'),
    ];

    const organizations = [
      organization('organization-001', 'Kijani Market Cooperative', 'ops@kijani.example.org', 'Lagos', 'Nigeria'),
      organization('organization-002', 'Accra School Supplies', 'hello@accraschools.example.org', 'Accra', 'Ghana'),
      organization('organization-003', 'Mango Health Clinic', 'admin@mangohealth.example.org', 'Bengaluru', 'India'),
    ];

    const deals = [
      deal('deal-001', 'Market inventory rollout', 18400, 'USD', 'Lead', 20, '2026-07-14', 'contact-001', 'organization-001'),
      deal('deal-002', 'School supplies renewal', 9200, 'USD', 'Qualified', 45, '2026-07-20', 'contact-002', 'organization-002'),
      deal('deal-003', 'Clinic operations package', 27600, 'USD', 'Proposal', 60, '2026-08-04', 'contact-003', 'organization-003'),
      deal('deal-004', 'Field service expansion', 13800, 'USD', 'Negotiation', 75, '2026-08-16', 'contact-004', null),
      deal('deal-005', 'Retail analytics pilot', 6400, 'USD', 'Closed Won', 100, '2026-06-18', 'contact-005', null),
    ];

    const activities = [
      activity('activity-001', 'task', 'Prepare renewal proposal', 'Confirm quantities and delivery dates.', '2026-07-01', false, 'contact-002', 'deal-002'),
      activity('activity-002', 'call', 'Call Amina about inventory rollout', 'Review rollout timeline and offline import needs.', callTime, false, 'contact-001', 'deal-001'),
      activity('activity-003', 'meeting', 'Clinic onboarding review', 'Walk through contact tagging and backup plan.', '2026-07-06', false, 'contact-003', 'deal-003'),
      activity('activity-004', 'email', 'Send pilot summary', 'Share next steps and pricing summary.', '2026-06-20', true, 'contact-005', 'deal-005'),
    ];

    const activityLinks = [
      link('link-001', 'activity-001', 'contact', 'contact-002'),
      link('link-002', 'activity-001', 'deal', 'deal-002'),
      link('link-003', 'activity-002', 'contact', 'contact-001'),
      link('link-004', 'activity-002', 'deal', 'deal-001'),
      link('link-005', 'activity-003', 'organization', 'organization-003'),
      link('link-006', 'activity-003', 'deal', 'deal-003'),
    ];

    let callbackId = 0;

    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (debug) {
          console.debug(`[readme-shim] ${cmd}`);
        }
        switch (cmd) {
          case 'get_protection_status':
            return { workspace_encrypted: false, app_lock_enabled: false, locked: false };
          case 'get_deal_quote':
            return null;
          case 'get_settings':
            return {
              language: 'en',
              currency: 'USD',
              theme: 'light',
              date_format: 'MMM D, YYYY',
              sync_enabled: 'false',
              sync_url: '',
              notifications_enabled: 'true',
              reminder_lead_minutes: '30',
              email_integration_enabled: 'false',
              smtp_host: '',
              smtp_port: '587',
              smtp_username: '',
              smtp_password: '',
              smtp_from: '',
              imap_host: '',
              imap_port: '993',
              imap_username: '',
              imap_password: '',
            };
          case 'update_setting':
            return { key: args?.key ?? '', value: args?.value ?? '' };
          case 'list_contacts':
            return listContacts(args);
          case 'create_contact': {
            const created = contact(
              `contact-${contacts.length + 1}`,
              stringArg(args, 'first_name'),
              stringArg(args, 'last_name'),
              stringArg(args, 'email'),
              stringArg(args, 'phone'),
              stringArg(args, 'org_name'),
              '',
              '',
            );
            contacts.push(created);
            return created;
          }
          case 'list_organizations':
            return organizations;
          case 'list_deals':
            return deals;
          case 'get_pipeline_summary':
            return pipelineSummary();
          case 'list_activities':
            return activities;
          case 'list_activity_day_schedule':
            return activities.map(({ id, due_date, completed, created_at, updated_at }) =>
              ({ id, due_date, completed, created_at, updated_at }));
          case 'get_activity_day_rows':
            return activities.filter((row) => args.activity_ids.includes(row.id));
          case 'get_activity_day_labels': {
            if (!Array.isArray(args?.activity_ids) || args.activity_ids.length > 15) {
              throw new Error('Invalid Day page');
            }
            const requested = new Set(args.activity_ids);
            const visible = activities.filter(({ id, deleted_at }) => requested.has(id) && !deleted_at);
            const visibleIds = new Set(visible.map(({ id }) => id));
            const relatedIds = { contact: new Set(), organization: new Set(), deal: new Set() };
            for (const { contact_id, deal_id } of visible) {
              if (contact_id) relatedIds.contact.add(contact_id);
              if (deal_id) relatedIds.deal.add(deal_id);
            }
            for (const { activity_id, entity_type, entity_id, deleted_at } of activityLinks) {
              if (visibleIds.has(activity_id) && !deleted_at) relatedIds[entity_type].add(entity_id);
            }
            return {
              contacts: contacts.filter(({ id, deleted_at }) => relatedIds.contact.has(id) && !deleted_at)
                .map(({ id, first_name, last_name, email }) => ({ id, first_name, last_name, email })),
              organizations: organizations.filter(({ id, deleted_at }) => relatedIds.organization.has(id) && !deleted_at)
                .map(({ id, name }) => ({ id, name })),
              deals: deals.filter(({ id, deleted_at }) => relatedIds.deal.has(id) && !deleted_at)
                .map(({ id, title }) => ({ id, name: title })),
            };
          }
          case 'list_contact_duplicate_page':
            return { candidates: [], total: 0 };
          case 'list_contact_insights': {
            const ids = new Set(args.contact_ids);
            const open = deals.filter((deal) => ids.has(deal.contact_id) && !['Closed Won', 'Closed Lost'].includes(deal.stage));
            const pending = activities.filter((row) => !row.completed).flatMap((row) => {
              const related = new Set(activityLinks
                .filter((link) => link.activity_id === row.id && link.entity_type === 'contact' && !link.deleted_at)
                .map((link) => link.entity_id));
              related.add(row.contact_id);
              return [...related].filter((id) => ids.has(id)).map((contact_id) => ({
                contact_id, activity_id: row.id, title: row.title, due_date: row.due_date, created_at: row.created_at,
              }));
            });
            return { open_deal_contact_ids: [...new Set(open.map((deal) => deal.contact_id))], pending, next_cursor: null };
          }
          case 'create_activity': {
            const created = activity(
              `activity-${activities.length + 1}`,
              stringArg(args, 'activity_type', 'task'),
              stringArg(args, 'title'),
              stringArg(args, 'description'),
              nullableStringArg(args, 'due_date'),
              false,
              nullableStringArg(args, 'contact_id'),
              nullableStringArg(args, 'deal_id'),
            );
            activities.unshift(created);
            return created;
          }
          case 'list_upcoming_activities':
            return activities.filter((item) => !item.completed).slice(0, 10);
          case 'list_activities_for_deals': {
            const ids = new Set(args.deal_ids);
            const linked = activityLinks.filter((link) => link.entity_type === 'deal' && ids.has(link.entity_id));
            return activities.filter((row) => ids.has(row.deal_id) || linked.some((link) => link.activity_id === row.id));
          }
          case 'list_activity_links_for_activities':
            return activityLinks.filter((link) => args.activity_ids.includes(link.activity_id));
          case 'list_saved_views':
          case 'list_reminder_activities':
            return [];
          case 'list_activity_links':
            return activityLinks.filter((item) => item.activity_id === args?.activity_id);
          case 'list_custom_field_defs':
          case 'list_custom_field_values_for_type':
          case 'get_seller_rules':
          case 'list_seller_rule_drafts':
          case 'list_contact_duplicate_candidates':
          case 'list_recent_audit_log':
          case 'list_pending_proposed_actions':
          case 'list_external_clients':
            return [];
          case 'get_dashboard_stats':
            return dashboardStats();
          case 'get_pipeline_conversion_report':
            return pipelineConversionReport();
          case 'get_activity_funnel_report':
            return activityFunnelReport();
          case 'create_local_backup':
            return { backup_dir: 'Selected backup folder', created_at: timestamp };
          case 'validate_local_backup':
            return {
              backup_dir: args?.backup_dir ?? 'Selected backup folder',
              created_at: timestamp,
              app_version: appVersion,
              schema_version: schemaVersion,
              encrypted: false,
              device_id: 'readme-screenshot-device',
            };
          case 'restore_local_backup_to_app_data':
            return { database_path: 'App data database', restored_at: timestamp };
          case 'plugin:notification|is_permission_granted':
            return true;
          default:
            throw new Error(`Unmocked screenshot invoke: ${cmd}`);
        }
      },
      transformCallback: () => {
        callbackId += 1;
        return callbackId;
      },
      unregisterCallback: () => {},
      convertFileSrc: (filePath) => filePath,
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main' },
      },
    };

    function contact(id, firstName, lastName, email, phone, orgName, city, country) {
      return {
        id,
        contact_type: 'person',
        first_name: firstName,
        last_name: lastName,
        org_name: orgName,
        email,
        phone,
        address: '',
        city,
        country,
        org_id: null,
        notes: 'Synthetic README screenshot contact.',
        created_at: timestamp,
        updated_at: timestamp,
        deleted_at: null,
      };
    }

    function organization(id, name, email, city, country) {
      return {
        id,
        name,
        email,
        phone: null,
        website: null,
        address_line1: null,
        address_line2: null,
        city,
        region: null,
        country,
        postal_code: null,
        source: 'manual',
        description: 'Synthetic README screenshot organization.',
        created_at: timestamp,
        updated_at: timestamp,
        deleted_at: null,
        device_id: 'readme-screenshot-device',
      };
    }

    function deal(id, title, value, currency, stage, probability, expectedClose, contactId, organizationId) {
      return {
        id,
        title,
        value,
        currency,
        stage,
        probability,
        expected_close: expectedClose,
        contact_id: contactId,
        organization_id: organizationId,
        notes: 'Synthetic README screenshot deal.',
        created_at: timestamp,
        updated_at: timestamp,
      };
    }

    function activity(id, type, title, description, dueDate, completed, contactId, dealId) {
      return {
        id,
        activity_type: type,
        title,
        description,
        due_date: dueDate,
        completed,
        contact_id: contactId,
        deal_id: dealId,
        created_at: timestamp,
        updated_at: timestamp,
      };
    }

    function link(id, activityId, entityType, entityId) {
      return {
        id,
        activity_id: activityId,
        entity_type: entityType,
        entity_id: entityId,
        created_at: timestamp,
        deleted_at: null,
        device_id: 'readme-screenshot-device',
      };
    }

    function pageArgs(args) {
      return args?.params && typeof args.params === 'object' ? args.params : {};
    }

    function stringArg(args, key, fallback = '') {
      const value = args?.[key];
      return typeof value === 'string' ? value : fallback;
    }

    function nullableStringArg(args, key) {
      const value = stringArg(args, key).trim();
      return value.length > 0 ? value : null;
    }

    function listContacts(args) {
      const params = pageArgs(args);
      const filterType = typeof params.filter_type === 'string' ? params.filter_type : undefined;
      const searchQuery = typeof params.search_query === 'string' ? params.search_query.toLowerCase() : '';
      let rows = contacts;
      if (filterType) rows = rows.filter((item) => item.contact_type === filterType);
      if (searchQuery) {
        rows = rows.filter((item) => [
          item.first_name,
          item.last_name,
          item.org_name,
          item.email,
          item.phone,
        ].some((value) => value.toLowerCase().includes(searchQuery)));
      }
      return {
        contacts: rows,
        total: rows.length,
        page: 1,
        per_page: 50,
      };
    }

    function dashboardStats() {
      const openDeals = deals.filter((item) => item.stage !== 'Closed Won' && item.stage !== 'Closed Lost');
      const pipelineValue = openDeals.reduce((sum, item) => sum + item.value, 0);
      return {
        total_contacts: contacts.length,
        total_organizations: organizations.length,
        active_deals: openDeals.length,
        pipeline_value: pipelineValue,
        pipeline_value_by_currency: [
          { currency: 'USD', total_value: pipelineValue, deal_count: openDeals.length },
        ],
        upcoming_activities: activities.filter((item) => !item.completed).length,
        overdue_activities: 1,
      };
    }

    function pipelineSummary() {
      return ['Lead', 'Qualified', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost'].map((stage) => {
        const stageDeals = deals.filter((item) => item.stage === stage);
        return {
          stage,
          count: stageDeals.length,
          total_value: stageDeals.reduce((sum, item) => sum + item.value, 0),
          weighted_value: stageDeals.reduce((sum, item) => sum + item.value * (item.probability / 100), 0),
        };
      });
    }

    function pipelineConversionReport() {
      const total = deals.length;
      const won = deals.filter((item) => item.stage === 'Closed Won').length;
      const lost = deals.filter((item) => item.stage === 'Closed Lost').length;
      return {
        generated_at: timestamp,
        total_deals: total,
        open_deals: total - won - lost,
        closed_won: won,
        closed_lost: lost,
        overall_win_rate: won / Math.max(1, won + lost),
        stage_metrics: pipelineSummary().map((item) => ({
          stage: item.stage,
          count: item.count,
          total_value: item.total_value,
          weighted_value: item.weighted_value,
          stage_share: item.count / total,
        })),
        transition_metrics: [],
      };
    }

    function activityFunnelReport() {
      const completed = activities.filter((item) => item.completed).length;
      const pending = activities.length - completed;
      return {
        generated_at: timestamp,
        total_activities: activities.length,
        completed_activities: completed,
        pending_activities: pending,
        overdue_activities: 0,
        completion_rate: completed / activities.length,
        overdue_rate: 0,
        by_type: ['task', 'call', 'meeting', 'email'].map((type) => {
          const rows = activities.filter((item) => item.activity_type === type);
          const done = rows.filter((item) => item.completed).length;
          return {
            activity_type: type,
            total: rows.length,
            completed: done,
            pending: rows.length - done,
            overdue: 0,
            completion_rate: rows.length === 0 ? 0 : done / rows.length,
          };
        }),
        due_buckets: {
          overdue: 0,
          due_today: 0,
          due_next_7_days: pending,
          due_later: 0,
          no_due_date: 0,
        },
      };
    }
  }, { debug: debugEnabled, appVersion, schemaVersion });
}
