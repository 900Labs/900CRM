import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect } from '@playwright/test';
import { withPicker } from './windows-dialog.mjs';

// A fresh, disposable installed-app profile is required for this run.
export async function runTransfer(page) {
  const checks = [];
  const dir = await mkdtemp(path.join(tmpdir(), '900crm-transfer-'));
  const input = path.join(dir, 'contacts.csv');
  const output = path.join(dir, 'export.csv');
  await writeFile(input, 'first_name,last_name,email\nSynthetic,Transfer,transfer@example.test\n');
  const invoke = (command, args = {}) => page.evaluate(async ({ command, args }) => {
    const bridge = globalThis.__TAURI_INTERNALS__?.invoke;
    if (!bridge) throw new Error('Native Tauri bridge unavailable');
    return bridge(command, args);
  }, { command, args });
  const pick = (operation, selected, suggested_name) => withPicker(page, selected, () => invoke('pick_local_file', { operation, suggested_name }));
  const deals = await invoke('list_deals');
  const activities = await invoke('list_activities');
  const evidence = process.env.CRM_EVIDENCE_DIR;
  if (!evidence || !path.isAbsolute(evidence)) throw new Error('CRM_EVIDENCE_DIR must be an absolute path');
  const expectedTask = (await readFile(path.join(evidence, 'windows-candidate-task.txt'), 'utf8')).trim();
  if (!/^Synthetic Windows task [0-9a-f-]{36}$/i.test(expectedTask)) throw new Error('Invalid synthetic task sentinel');
  const task = activities[0];
  if (deals.length !== 0 || activities.length !== 1 || task.title !== expectedTask ||
      task.activity_type?.toLowerCase() !== 'task' || task.completed || task.due_date ||
      task.contact_id || task.deal_id || task.organization_id) {
    throw new Error('Transfer run requires the persisted synthetic task, with no deals or links');
  }
  checks.push('Native IPC: verified the persisted synthetic task and zero deals');
  for (const [command, args] of [
    ['preflight_contacts_csv_import', { grant_id: input }],
    ['export_contacts_csv', { grant_id: output }],
    ['folder_merge_list', { grant_id: dir }],
  ]) {
    let error;
    try { await invoke(command, args); } catch (e) { error = String(e); }
    if (!error?.includes('Choose a file or folder for this operation again')) throw new Error(`${command} did not reject an ungranted path: ${error}`);
  }
  checks.push('Native IPC: import, export and folder operations refused raw paths');
  await page.evaluate(() => { globalThis.location.hash = '/settings'; });
  await page.locator('#settings-tab-data').click();
  await page.getByRole('button', { name: 'Import Data' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import / Export' });
  await withPicker(page, input, () => dialog.getByRole('button', { name: 'Choose File' }).click());
  await expect(dialog.getByText('1 rows found')).toBeVisible();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog.getByRole('button', { name: 'Detect duplicates' }).click();
  await expect(dialog.getByText('Ready to import 1 rows.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirm import' }).click();
  await expect(dialog.locator('.summary-grid > div strong')).toHaveText(['1', '0', '0', '0']);
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  checks.push('UI: selected, reviewed and confirmed one synthetic CSV contact');
  const exported = await pick('export', output, 'export.csv');
  if (!exported?.grant_id) throw new Error('Export picker returned no grant');
  const count = await invoke('export_contacts_csv', { grant_id: exported.grant_id });
  const csv = await readFile(output, 'utf8');
  if (count !== 1 || !csv.includes('transfer@example.test')) throw new Error('CSV export did not contain the imported contact');
  checks.push('Native IPC: exported and verified the synthetic contact CSV');
  await page.evaluate(() => { globalThis.location.hash = '/settings'; });
  await page.locator('#settings-tab-data').click();
  const section = page.getByRole('region', { name: 'Folder and USB merge' });
  await withPicker(page, dir, () => section.getByRole('button', { name: 'Choose transfer folder' }).click());
  await section.getByLabel('I agree to export an unencrypted transfer file.').check();
  await section.getByRole('button', { name: 'Export transfer file' }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Exported ' })).toBeVisible();
  const select = section.getByRole('combobox', { name: 'Transfer file', exact: true });
  await expect(select.locator('option')).toHaveCount(2);
  const file = await select.locator('option').nth(1).getAttribute('value');
  await select.selectOption(file);
  await section.getByRole('button', { name: 'Preview merge' }).click();
  await expect(section.getByText('This file has no records to add or change.')).toBeVisible();
  checks.push('UI: consented to transfer export and previewed its unchanged replay');
  return checks;
}
