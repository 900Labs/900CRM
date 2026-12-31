import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect } from '@playwright/test';
import { withPicker } from './windows-dialog.mjs';

// Run in a fresh installed-app profile containing one unrelated Day task.
export async function runContacts(page) {
  const evidence = process.env.CRM_EVIDENCE_DIR;
  if (!evidence || !path.isAbsolute(evidence)) throw new Error('CRM_EVIDENCE_DIR must be absolute');
  const taskTitle = (await readFile(path.join(evidence, 'windows-candidate-task.txt'), 'utf8')).trim();
  if (!/^Synthetic Windows task [0-9a-f-]{36}$/i.test(taskTitle)) throw new Error('Invalid task sentinel');
  const invoke = (command) => page.evaluate(async (name) => {
    const bridge = globalThis.__TAURI_INTERNALS__?.invoke;
    if (!bridge) throw new Error('Native Tauri bridge unavailable');
    return bridge(name, {});
  }, command);
  const [contacts, organizations, activities, deals] = await Promise.all([
    invoke('list_contacts'), invoke('list_organizations'), invoke('list_activities'), invoke('list_deals'),
  ]);
  if (contacts.contacts.length || organizations.length || deals.length || activities.length !== 1 ||
      activities[0].title !== taskTitle || activities[0].activity_type?.toLowerCase() !== 'task') {
    throw new Error('Contacts acceptance requires a fresh profile with one synthetic task');
  }
  const dir = await mkdtemp(path.join(tmpdir(), '900crm-contacts-'));
  const cases = [
    { entity: 'contacts', headers: 'first_name,last_name,email', rows: [
      ['Ada', 'Sample', 'ada-contact@example.test'],
      ['Ben', 'Sample', 'ben-contact@example.test'],
      ['Cleo', 'Sample', 'cleo-contact@example.test'],
    ] },
    { entity: 'organizations', headers: 'name,email', rows: [
      ['Alpha Sample', 'alpha-org@example.test'],
      ['Beta Sample', 'beta-org@example.test'],
      ['Gamma Sample', 'gamma-org@example.test'],
    ] },
  ];
  await page.evaluate(() => { globalThis.location.hash = '/settings'; });
  await page.locator('#settings-tab-data').click();
  for (const item of cases) {
    const input = path.join(dir, `${item.entity}-input.csv`);
    await writeFile(input, `${item.headers}\n${item.rows.map((row) => row.join(',')).join('\n')}\n`);
    await page.getByRole('button', { name: 'Import Data' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import / Export' });
    await dialog.locator('.tab-bar').getByRole('button', { name: 'Import', exact: true }).click();
    await dialog.locator('#import-entity').selectOption(item.entity);
    await withPicker(page, input, () => dialog.getByRole('button', { name: 'Choose File' }).click());
    await expect(dialog.getByText('3 rows found')).toBeVisible();
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await dialog.getByRole('button', { name: 'Detect duplicates' }).click();
    await expect(dialog.getByText('Ready to import 3 rows.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Confirm import' }).click();
    const summary = dialog.locator('.summary-grid > div');
    await expect(summary.nth(0).locator('strong')).toHaveText('3');
    await expect(summary.nth(1).locator('strong')).toHaveText('0');
    await expect(summary.nth(2).locator('strong')).toHaveText('0');
    await expect(summary.nth(3).locator('strong')).toHaveText('0');
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  }
  for (const item of cases) {
    const output = path.join(dir, `${item.entity}-export.csv`);
    await page.getByRole('button', { name: 'Import Data' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import / Export' });
    await dialog.locator('.tab-bar').getByRole('button', { name: 'Export', exact: true }).click();
    await dialog.locator('#export-entity').selectOption(item.entity);
    await dialog.locator('#export-format').selectOption('csv');
    await withPicker(page, output, () => dialog.locator('.modal-footer').getByRole('button', { name: 'Export', exact: true }).click());
    await expect.poll(async () => {
      const contents = await readFile(output, 'utf8').catch(() => '');
      return item.rows.every((row) => contents.includes(row.at(-1)));
    }, { timeout: 15_000 }).toBe(true);
    const contents = await readFile(output, 'utf8');
    for (const row of item.rows) {
      const email = row.at(-1);
      if (contents.split(email).length !== 2) throw new Error(`Expected exactly one exported occurrence of ${email}`);
    }
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  const remaining = await invoke('list_activities');
  if (remaining.length !== 1 || remaining[0].title !== taskTitle) throw new Error('Synthetic task did not survive imports');
  return ['UI: imported three contacts and three organizations with explicit confirmation',
    'UI: exported both CSVs and verified all six synthetic email addresses',
    'Native IPC: unrelated Day task remained present'];
}
