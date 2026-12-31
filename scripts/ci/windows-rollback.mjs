import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect } from '@playwright/test';
import { withImportConfirmation, withPicker } from './windows-dialog.mjs';

// The caller starts this in a fresh installed profile with one persisted Day task.
export async function runRollback(page) {
  const checks = [];
  const evidence = process.env.CRM_EVIDENCE_DIR;
  if (!evidence || !path.isAbsolute(evidence)) throw new Error('CRM_EVIDENCE_DIR must be absolute');
  const taskTitle = (await readFile(path.join(evidence, 'windows-candidate-task.txt'), 'utf8')).trim();
  if (!/^Synthetic Windows task [0-9a-f-]{36}$/i.test(taskTitle)) throw new Error('Invalid task sentinel');
  const dir = await mkdtemp(path.join(tmpdir(), '900crm-rollback-'));
  const csv = path.join(dir, 'deals.csv');
  await writeFile(csv, 'title,value,currency,stage\nSynthetic rollback one,15,USD,Lead\nSynthetic rollback two,25,USD,Lead\n');
  const invoke = (command) => page.evaluate(async (name) => {
    const bridge = globalThis.__TAURI_INTERNALS__?.invoke;
    if (!bridge) throw new Error('Native Tauri bridge unavailable');
    return bridge(name, {});
  }, command);
  const assertState = async (count) => {
    const [deals, activities] = await Promise.all([invoke('list_deals'), invoke('list_activities')]);
    if (deals.length !== count || deals.reduce((sum, deal) => sum + deal.value, 0) !== count * 20 ||
        activities.length !== 1 || activities[0].title !== taskTitle ||
        activities[0].activity_type?.toLowerCase() !== 'task') {
      throw new Error(`Unexpected workspace state: ${JSON.stringify({ deals, activities })}`);
    }
  };
  const checkPipeline = async () => {
    await page.evaluate(() => { globalThis.location.hash = '/pipeline'; });
    const lead = page.getByTestId('pipeline-column-lead');
    await expect(lead.getByText('0 deals', { exact: true })).toBeAttached();
    await expect(lead.getByRole('list', { name: 'Total Value' })).toHaveCount(0);
    await page.evaluate(() => { globalThis.location.hash = '/activities'; });
    await expect(page.getByText(taskTitle, { exact: true })).toBeVisible();
  };
  await assertState(0);
  await checkPipeline();
  for (const operation of ['rollback', 'restore']) {
    await page.evaluate(() => { globalThis.location.hash = '/settings'; });
    await page.locator('#settings-tab-data').click();
    await page.getByRole('button', { name: 'Import Data' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import / Export' });
    await dialog.locator('#import-entity').selectOption('deals');
    await withPicker(page, csv, () => dialog.getByRole('button', { name: 'Choose File' }).click());
    await expect(dialog.getByText('2 rows found')).toBeVisible();
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await dialog.getByRole('button', { name: 'Detect duplicates' }).click();
    await expect(dialog.getByText('Ready to import 2 rows.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Confirm import' }).click();
    await expect(dialog.locator('.summary-grid > div').first().locator('strong')).toHaveText('2');
    await expect(dialog.locator('.summary-grid > div').last().locator('strong')).toHaveText('0');
    await assertState(2);
    const button = dialog.getByRole('button', { name: operation === 'rollback' ? 'Rollback imported rows' : 'Restore pre-import backup', exact: true });
    await withImportConfirmation(page, operation, false, () => button.click());
    await expect(dialog.getByText(operation === 'rollback' ? 'Row rollback cancelled' : 'Pre-import backup restore cancelled')).toBeVisible();
    await assertState(2);
    await withImportConfirmation(page, operation, true, () => button.click());
    await expect(dialog.getByText(operation === 'rollback' ? 'Row rollback complete: 2 rolled back, 0 skipped, 0 row errors.' : /^Pre-import backup restored to /)).toBeVisible();
    await assertState(0);
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await checkPipeline();
    checks.push(`UI and native IPC: ${operation} cancelled without changes, then approved with the task retained`);
  }
  return checks;
}
