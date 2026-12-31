import type { Page } from '@playwright/test';
import { expect, loadHashRoute, test } from './tauri-shim';

const sourceFile = '900crm-merge-33976d71-f795-465c-9a94-0e91df89511c.json';
const exportedFile = '900crm-merge-4fcc7d05-bd4b-49dd-a3af-912af8e80cac.json';
const callLog = 'folder-merge.smoke.calls';
const refreshCommands = ['list_organizations', 'get_pipeline_summary', 'list_upcoming_activities'] as const;

async function installFolderFixture(
  page: Page,
  scenario?: 'retry' | 'many-conflicts' | 'preview-errors',
  refreshCommand: typeof refreshCommands[number] = 'list_organizations',
) {
  await loadHashRoute(page, '/settings/data');
  await page.evaluate(({ sourceFile, exportedFile, callLog, scenario, refreshCommand }) => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    let previewCount = 0;
    let exported = false;
    let merged = false;
    let failedRefresh = false;
    const calls: { command: string; args: Record<string, unknown> | undefined }[] = [];

    bridge.invoke = async (command, args) => {
      if (command === 'pick_local_file' && args?.operation === 'folder_merge') {
        return { grant_id: 'chosen-transfer-folder', display_path: '/mock/USB' };
      }

      if (command.startsWith('folder_merge_') || (merged && command === refreshCommand)) {
        calls.push({ command, args });
        sessionStorage.setItem(callLog, JSON.stringify(calls));
      }

      if (scenario === 'retry' && merged && command === refreshCommand && !failedRefresh) {
        failedRefresh = true;
        throw new Error('Fixture workspace reload interrupted');
      }

      if (command.startsWith('folder_merge_') && args?.grant_id !== 'chosen-transfer-folder') {
        throw new Error('Expected the opaque folder grant');
      }

      switch (command) {
        case 'folder_merge_list':
          return (
            exported ? [{ file_name: exportedFile, modified_at: '2026-12-14T12:00:00Z' }] : []
          ).concat({ file_name: sourceFile, modified_at: '2026-12-13T12:00:00Z' });
        case 'folder_merge_export':
          if (args?.allow_unencrypted !== true) throw new Error('Expected plaintext consent');
          exported = true;
          return { file_name: exportedFile, exported_at: '2026-12-14T12:00:00Z', record_count: 7 };
        case 'folder_merge_preview': {
          if (args?.file_name !== sourceFile) throw new Error('Expected the selected transfer file');
          previewCount++;
          if (scenario === 'preview-errors') {
            if (previewCount === 1) throw 'Invalid input: folder_merge_package_invalid: Malformed file';
            if (previewCount === 2) throw 'Invalid input: folder_merge_limit: Too many conflicts';
            if (previewCount === 3) throw 'folder_merge_grant_invalid: Choose the folder again';
          }
          return {
            file_name: sourceFile,
            exported_at: '2026-12-13T12:00:00Z',
            preview_token: 'preview-' + previewCount,
            new_count: 1,
            unchanged_count: 4,
            skipped_count: 1,
            conflicts: [
              {
                id: 'organization:northwind',
                kind: 'organization',
                label: 'Northwind',
                fields: [{ name: 'email', local: 'local@example.test', incoming: 'incoming@example.test' }],
              },
              ...Array.from({ length: scenario === 'many-conflicts' ? 11 : 0 }, (_, index) => ({
                id: 'deal:other-' + index,
                kind: 'deal',
                label: 'Deal record ' + index,
                fields: [{ name: 'title', local: 'Local record', incoming: 'Incoming record' }],
              })),
              {
                id: 'deal:renewal',
                kind: 'deal',
                label: 'Renewal',
                fields: [{ name: 'title', local: 'Existing renewal', incoming: 'Incoming renewal' }],
              },
            ],
          };
        }
        case 'folder_merge_apply': {
          if (args?.file_name !== sourceFile || args?.preview_token !== 'preview-' + previewCount) {
            throw new Error('Expected the current preview of the selected transfer file');
          }
          if (scenario === 'retry' && previewCount === 1) {
            throw 'Invalid input: folder_merge_preview_stale: Transfer file changed';
          }
          merged = true;
          return { inserted_count: 1, updated_count: 1, kept_local_count: 1, unchanged_count: 4, skipped_count: 1 };
        }
      }

      return invoke(command, args);
    };
  }, { sourceFile, exportedFile, callLog, scenario, refreshCommand });

  const folder = page.getByRole('region', { name: 'Folder and USB merge' });
  await folder.getByRole('button', { name: 'Choose transfer folder' }).click();
  await expect(folder.getByText('/mock/USB')).toBeVisible();
  return folder;
}

async function folderCalls(page: Page, command: string) {
  const calls = await page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '[]'), callLog) as
    { command: string; args: Record<string, unknown> }[];
  return calls.filter((entry) => entry.command === command).map((entry) => entry.args);
}

test('exports with plaintext consent and merges a reviewed selection using explicit record choices', async ({
  page, assertNoConsoleErrors,
}) => {
  const folder = await installFolderFixture(page);
  const exportButton = folder.getByRole('button', { name: 'Export transfer file' });
  const consent = folder.getByRole('checkbox', { name: 'I agree to export an unencrypted transfer file.' });
  await expect(folder.getByText('Anyone who can access the file can read it.', { exact: false })).toBeVisible();
  await expect(exportButton).toBeDisabled();
  await consent.check();
  await exportButton.click();
  await expect(folder.getByText('Exported ' + exportedFile + ' (7 records).')).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(exportButton).toBeDisabled();
  expect(await folderCalls(page, 'folder_merge_export')).toEqual([
    { grant_id: 'chosen-transfer-folder', allow_unencrypted: true },
  ]);

  const file = folder.getByRole('combobox', { name: 'Transfer file' });
  await expect(file.getByRole('option', { name: /Modified.+900crm-merge-4fcc7d05/ })).toBeAttached();
  await file.selectOption(sourceFile);
  await folder.getByRole('button', { name: 'Preview merge' }).click();
  await expect(folder.getByRole('heading', { name: 'Review merge' })).toBeFocused();
  await expect(folder.getByText('Skipped records are archived here', { exact: false })).toBeVisible();

  const organization = folder.getByRole('group', { name: /Organization.*Northwind/ });
  const deal = folder.getByRole('group', { name: /Deal.*Renewal/ });
  await expect(organization.getByRole('row', { name: 'Email local@example.test incoming@example.test' })).toBeVisible();
  const review = folder.getByRole('button', { name: 'Review and apply' });
  await expect(review).toBeDisabled();
  await organization.getByRole('radio', { name: 'Use the transfer file’s version' }).check();
  await expect(review).toBeDisabled();
  await deal.getByRole('radio', { name: 'Keep this workspace’s version' }).check();
  await review.click();

  const confirmation = page.getByRole('dialog', { name: 'Apply changes to this workspace?' });
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmation).toBeHidden();
  expect(await folderCalls(page, 'folder_merge_apply')).toEqual([]);

  await review.click();
  await confirmation.getByRole('button', { name: 'Apply merge' }).click();
  await expect(folder.getByText('Merge finished. Added 1, updated 1, kept 1, unchanged 4, skipped 1.')).toBeFocused();
  await expect(folder.getByRole('heading', { name: 'Review merge' })).toBeHidden();
  expect(await folderCalls(page, 'folder_merge_apply')).toEqual([{
    grant_id: 'chosen-transfer-folder',
    file_name: sourceFile,
    preview_token: 'preview-1',
    resolutions: [
      { id: 'organization:northwind', choice: 'incoming' },
      { id: 'deal:renewal', choice: 'local' },
    ],
  }]);
  expect(await folderCalls(page, 'list_organizations')).toHaveLength(1);
  await assertNoConsoleErrors();
});

for (const refreshCommand of refreshCommands) {
  test(`requires a new preview after stale data and retries the failed ${refreshCommand} refresh`, async ({
    page, assertNoConsoleErrors,
  }) => {
    const folder = await installFolderFixture(page, 'retry', refreshCommand);
    await folder.getByRole('combobox', { name: 'Transfer file' }).selectOption(sourceFile);
    const preview = folder.getByRole('button', { name: 'Preview merge' });
    const review = folder.getByRole('button', { name: 'Review and apply' });
    const apply = page.getByRole('dialog').getByRole('button', { name: 'Apply merge' });

    for (let attempt = 0; attempt < 2; attempt++) {
      await preview.click();
      await expect(review).toBeDisabled();
      await folder.getByRole('group', { name: /Organization.*Northwind/ })
        .getByRole('radio', { name: 'Use the transfer file’s version' }).check();
      await folder.getByRole('group', { name: /Deal.*Renewal/ })
        .getByRole('radio', { name: 'Keep this workspace’s version' }).check();
      await review.click();
      await apply.click();
      if (attempt === 0) {
        await expect(folder.getByRole('alert')).toHaveText('The workspace or transfer file changed after the preview. Preview the file again.');
        await expect(review).toBeHidden();
      }
    }

    await expect(folder.getByRole('alert')).toContainText('The merge was saved, but the display could not refresh.');
    await expect(preview).toBeDisabled();
    await folder.getByRole('button', { name: 'Reload workspace' }).click();
    await expect(folder.getByRole('alert')).toBeHidden();
    await expect(folder.getByText('Merge finished.', { exact: false })).toBeVisible();
    expect(await folderCalls(page, 'folder_merge_apply')).toHaveLength(2);
    expect(await folderCalls(page, refreshCommand)).toHaveLength(2);
    await assertNoConsoleErrors();
  });
}

test('preserves explicit choices across pages of conflicts', async ({ page, assertNoConsoleErrors }) => {
  const folder = await installFolderFixture(page, 'many-conflicts');
  await folder.getByRole('combobox', { name: 'Transfer file' }).selectOption(sourceFile);
  await folder.getByRole('button', { name: 'Preview merge' }).click();
  const navigation = folder.getByRole('navigation', { name: 'Conflicts' });
  const review = folder.getByRole('button', { name: 'Review and apply' });
  const chooseIncoming = folder.getByRole('radio', { name: 'Use the transfer file’s version' });
  await expect(navigation.getByRole('status')).toHaveText('Conflicts 1 to 12 of 13');
  const firstPageChoices = await chooseIncoming.all();
  expect(firstPageChoices).toHaveLength(12);
  for (const choice of firstPageChoices) {
    await choice.check();
  }
  await expect(review).toBeDisabled();
  await navigation.getByRole('button', { name: 'Next' }).click();
  await expect(navigation.getByRole('status')).toHaveText('Conflicts 13 to 13 of 13');
  await expect(chooseIncoming).toHaveCount(1);
  await expect(chooseIncoming).not.toBeChecked();
  await chooseIncoming.check();
  await expect(review).toBeEnabled();
  await navigation.getByRole('button', { name: 'Previous' }).click();
  await expect(chooseIncoming.first()).toBeChecked();
  await expect(review).toBeEnabled();
  await assertNoConsoleErrors();
});

test('reports unusable packages and resets an expired folder selection', async ({ page, assertNoConsoleErrors }) => {
  const folder = await installFolderFixture(page, 'preview-errors');
  const file = folder.getByRole('combobox', { name: 'Transfer file' });
  const preview = folder.getByRole('button', { name: 'Preview merge' });
  const error = folder.getByRole('alert');
  await file.selectOption(sourceFile);

  await preview.click();
  await expect(error).toContainText('unsupported 900CRM transfer format');
  await expect(file).toHaveValue(sourceFile);

  await preview.click();
  await expect(error).toHaveText('This transfer exceeds the size, record or conflict limit.');
  await expect(file).toHaveValue(sourceFile);

  await preview.click();
  await expect(error).toContainText('The transfer folder selection expired');
  await expect(file).toBeHidden();
  await expect(folder.getByRole('button', { name: 'Export transfer file' })).toBeDisabled();
  await folder.getByRole('button', { name: 'Choose transfer folder' }).click();
  await file.selectOption(sourceFile);
  await preview.click();
  await expect(folder.getByRole('heading', { name: 'Review merge' })).toBeFocused();
  await expect(error).toBeHidden();
  await assertNoConsoleErrors();
});
