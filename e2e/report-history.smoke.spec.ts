import { readFile } from 'node:fs/promises';
import { expect, loadHashRoute, test } from './tauri-shim';

test('keeps current stage counts separate from direct moves in Reports and its CSV', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__!.invoke;
    await invoke('create_deal', { title: 'Still in Lead', stage: 'Lead' });
    await invoke('create_deal', { title: 'Started in Qualified', stage: 'Qualified' });
    const skipped = await invoke('create_deal', { title: 'Skipped Qualified', stage: 'Lead' }) as { id: string };
    await invoke('update_deal', { id: skipped.id, stage: 'Proposal' });
    const repeated = await invoke('create_deal', { title: 'Qualified twice', stage: 'Lead' }) as { id: string };
    for (const stage of ['Qualified', 'Lead', 'Qualified', 'Closed Won']) {
      await invoke('move_deal_stage', { id: repeated.id, stage });
    }
  });
  await loadHashRoute(page, '/reports');
  await page.getByRole('group', { name: 'Focus' }).getByRole('button', { name: 'Pipeline' }).click();

  const stages = page.getByRole('list', { name: 'Current Stage Distribution' });
  await expect(stages.getByRole('listitem').filter({ hasText: 'Lead' })).toContainText('1 / 25.0%');
  await expect(stages.getByRole('listitem').filter({ hasText: 'Qualified' })).toContainText('1 / 25.0%');
  const conversions = page.getByRole('list', { name: 'Direct Stage Conversion' });
  const qualified = conversions.getByRole('listitem').filter({ hasText: 'Lead to Qualified' });
  await expect(qualified).toContainText('33.3%');
  await expect(qualified).toContainText('1 / 3');
  await expect(conversions.getByRole('listitem').filter({ hasText: 'Qualified to Proposal' })).toContainText('0 / 2');
  await expect(conversions.getByText('Negotiation to Closed Won')).toHaveCount(0);

  const pendingDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download snapshot' }).click();
  const download = await pendingDownload;
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('pipeline_stage,Qualified,count,1\n');
  expect(csv).toContain('pipeline_conversion,Lead->Qualified,observed_deals,3\n');
  expect(csv).toContain('pipeline_conversion,Lead->Qualified,converted_deals,1\n');
  expect(csv).toContain('pipeline_conversion,Lead->Qualified,conversion_rate,0.333333');
  expect(csv).toContain('pipeline_conversion,Qualified->Proposal,conversion_rate,0\n');
  expect(csv).toContain('pipeline_conversion,Negotiation->Closed Won,conversion_rate,\n');
  expect(csv).not.toMatch(/pipeline_funnel|current_stage_ratio|^activity,|^stale,/m);
  await assertNoConsoleErrors();
});
