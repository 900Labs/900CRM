import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { expect as playwrightExpect } from '@playwright/test';

const expect = playwrightExpect.configure({ timeout: 12_000 });
const firstName = 'Synthetic Windows';
const lastName = 'Upgrade Sentinel';
const contactName = `${firstName} ${lastName}`;
const dealTitle = 'Synthetic Upgrade Deal';
const callTitle = 'Synthetic Upgrade Call';
const dueDate = '2027-01-15T14:00:00Z';

function manifestPath() {
  const directory = process.env.CRM_EVIDENCE_DIR ?? '';
  assert(isAbsolute(directory), 'CRM_EVIDENCE_DIR is required for the upgrade sentinel IDs.');
  return join(directory, 'windows-upgrade-sentinels.json');
}

function invoke(page, command, args = {}) {
  return page.evaluate(({ command, args }) => {
    const bridge = globalThis.__TAURI_INTERNALS__?.invoke;
    if (!bridge) throw new Error('Native Tauri bridge unavailable');
    return bridge(command, args);
  }, { command, args });
}

function verifyRelationships(contact, deal, call, ids) {
  expect(contact).toMatchObject({ id: ids.contact, first_name: firstName, last_name: lastName });
  expect(deal).toMatchObject({ id: ids.deal, title: dealTitle, value: 123.45, currency: 'EUR', contact_id: ids.contact });
  expect(call).toMatchObject({
    id: ids.call,
    title: callTitle,
    activity_type: 'call',
    completed: false,
    due_date: dueDate,
    deal_id: ids.deal,
    contact_id: ids.contact,
  });
}

async function verifySearch(page, ids) {
  const results = await invoke(page, 'global_search', { query: 'Upgrade' });
  expect(results).toEqual(expect.arrayContaining([
    expect.objectContaining({ entity_type: 'contact', entity_id: ids.contact, title: contactName }),
    expect.objectContaining({ entity_type: 'deal', entity_id: ids.deal, title: dealTitle }),
    expect.objectContaining({ entity_type: 'activity', entity_id: ids.call, title: callTitle }),
  ]));
}

export async function seedUpgrade(page) {
  const { contacts } = await invoke(page, 'list_contacts');
  const sentinels = contacts.filter((contact) => contact.first_name === firstName && contact.last_name === lastName);
  assert(sentinels.length <= 1, 'Expected a single upgrade contact in the disposable baseline.');

  // The draft's Tauri commands use camelCase arguments. Use the native API
  // because its archived frontend sends snake_case keys for contact creation.
  const contact = sentinels[0] ?? await invoke(page, 'create_contact', {
    contactType: 'person', firstName, lastName,
  });
  const deal = await invoke(page, 'create_deal', {
    title: dealTitle, value: 123.45, currency: 'EUR', stage: 'Lead', contactId: contact.id,
  });
  const call = await invoke(page, 'create_activity', {
    activityType: 'call', title: callTitle, dueDate, dealId: deal.id, contactId: contact.id,
  });
  const ids = { contact: contact.id, deal: deal.id, call: call.id };
  for (const id of Object.values(ids)) assert.match(id, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
  verifyRelationships(contact, deal, call, ids);
  await verifySearch(page, ids);
  console.log('PASS 0.9.0 native IPC created the linked deal and scheduled call and indexed all three synthetic records.');

  await invoke(page, 'update_setting', { key: 'language', value: 'fr' });
  assert.equal((await invoke(page, 'get_settings')).language, 'fr');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await writeFile(manifestPath(), `${JSON.stringify(ids)}\n`, 'utf8');
  console.log('PASS 0.9.0 saved French and rendered it after a WebView reload.');
}

export async function checkUpgrade(page) {
  try {
    assert.equal((await invoke(page, 'get_settings')).language, 'fr');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    console.log('PASS 0.10.0 opened in the saved French language.');

    const ids = JSON.parse(await readFile(manifestPath(), 'utf8'));
    const [contact, deal, call, links] = await Promise.all([
      invoke(page, 'get_contact', { id: ids.contact }),
      invoke(page, 'get_deal', { id: ids.deal }),
      invoke(page, 'get_activity', { id: ids.call }),
      invoke(page, 'list_activity_links', { activity_id: ids.call }),
    ]);
    verifyRelationships(contact, deal, call, ids);
    expect(links).toEqual(expect.arrayContaining([
      expect.objectContaining({ entity_type: 'contact', entity_id: ids.contact }),
      expect.objectContaining({ entity_type: 'deal', entity_id: ids.deal }),
    ]));
    console.log('PASS 0.10.0 preserved all three IDs, the deal and call links, and the original call timestamp.');

    await verifySearch(page, ids);
    await page.getByRole('combobox', { name: 'Rechercher', exact: true }).fill('Upgrade');
    const results = page.getByRole('listbox', { name: 'Résultats de recherche', exact: true });
    for (const name of [contactName, dealTitle, callTitle]) {
      await expect(results.getByText(name, { exact: true })).toBeVisible();
    }
    await results.getByRole('option').filter({ hasText: contactName }).click();
    await expect(page.getByRole('heading', { name: contactName, exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/contacts/${ids.contact}$`));
    console.log('PASS 0.10.0 displayed all three migrated records in French search and opened the original contact.');
  } finally {
    // The following lifecycle checks use English labels.
    await invoke(page, 'update_setting', { key: 'language', value: 'en' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('combobox', { name: 'Search', exact: true })).toBeVisible();
  }
}
