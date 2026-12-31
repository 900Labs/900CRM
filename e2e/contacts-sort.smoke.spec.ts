import { expect, loadHashRoute, test } from './tauri-shim';

for (const mode of ['contacts', 'leads'] as const) {
  test(`${mode} keeps the table card unshadowed while filtering`, async ({ page, assertNoConsoleErrors }) => {
    await loadHashRoute(page, '/reports');
    await page.evaluate(async () => {
      const { invoke } = window.__TAURI_INTERNALS__!;
      await invoke('create_contact', { first_name: 'Ada', last_name: 'Demo', lifecycle: 'lead' });
      await invoke('create_contact', { first_name: 'Ben', last_name: 'Demo', lifecycle: 'lead' });
    });
    await loadHashRoute(page, `/${mode}`);
    const card = page.locator('.contacts-table');
    const table = card.locator('table.data-table');
    const names = table.locator('tbody tr td:first-child');
    await expect(names).toHaveText(['Ada Demo', 'Ben Demo']);
    // A blurred shadow on this card delayed key delivery in installed WebKitGTK.
    await expect(card).toHaveCSS('box-shadow', 'none');

    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 2000));
    await page.evaluate(() => { window.__crmSmokeCalls.length = 0; });
    await page.getByPlaceholder(mode === 'contacts' ? 'Search contacts…' : 'Search leads…').fill('A');
    await expect(table).toHaveAttribute('aria-busy', 'true');
    await expect(table.locator('tbody')).toHaveAttribute('inert', '');
    await expect(names).toHaveText(['Ada Demo', 'Ben Demo']);
    expect(await page.evaluate(() => window.__crmSmokeCalls.filter((command) => command === 'list_contacts'))).toEqual([]);
    await expect(card).toHaveCSS('box-shadow', 'none');
    await page.clock.runFor(51);
    await expect(table).toHaveAttribute('aria-busy', 'false');
    await expect(table.locator('tbody')).not.toHaveAttribute('inert');
    await expect(names).toHaveText(['Ada Demo']);
    await expect(card).toHaveCSS('box-shadow', 'none');
    await table.getByRole('button', { name: /Ada Demo/ }).press('Enter');
    await expect(page.getByRole('heading', { name: 'Ada Demo' })).toBeVisible();
    await assertNoConsoleErrors();
  });
}

test('sorts the entire Leads list from page two and keeps the selected order', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    for (let i = 0; i <= 100; i++) {
      await invoke('create_contact', {
        first_name: 'Person ' + String(i).padStart(3, '0'),
        last_name: 'Demo',
        org_name: 'Org ' + String(100 - i).padStart(3, '0'),
        lifecycle: 'lead',
      });
    }
    await invoke('create_contact', { first_name: 'Customer', org_name: 'AAA' });
  });
  await loadHashRoute(page, '/leads');
  const table = page.locator('table.data-table');
  const firstName = table.locator('tbody tr td:first-child').first();
  const next = page.locator('.pagination-controls').getByRole('button', { name: 'Next' });
  await expect(firstName).toHaveText('Person 000 Demo');
  await next.press('Enter');
  await expect(firstName).toHaveText('Person 050 Demo');
  await expect(next).toBeFocused();

  const column = table.getByRole('columnheader', { name: 'Organization' });
  const button = column.getByRole('button');
  await button.press('Enter');
  await expect(column).toHaveAttribute('aria-sort', 'ascending');
  await expect(page.locator('.pagination-info')).toHaveText('1–50 / 101');
  await expect(firstName).toHaveText('Person 100 Demo');
  await expect(button).toBeFocused();
  await next.click();
  await expect(firstName).toHaveText('Person 050 Demo');
  await expect(table.locator('tbody tr td:first-child').nth(1)).toHaveText('Person 049 Demo');
  await next.click();
  await expect(firstName).toHaveText('Person 000 Demo');

  await button.press('Space');
  await expect(column).toHaveAttribute('aria-sort', 'descending');
  await expect(page.locator('.pagination-info')).toHaveText('1–50 / 101');
  await expect(firstName).toHaveText('Person 000 Demo');
  await assertNoConsoleErrors();
});

test('sorts Contacts by lifecycle and restores ordering after a ranked search', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    await invoke('create_contact', { first_name: 'Ada', last_name: 'Demo', lifecycle: 'lead' });
    await invoke('create_contact', { first_name: 'Zoe', last_name: 'Demo', lifecycle: 'customer' });
  });
  await loadHashRoute(page, '/contacts');
  const table = page.locator('table.data-table');
  const names = table.locator('tbody tr td:first-child');
  const lifecycle = table.getByRole('columnheader', { name: 'Lifecycle' });
  await expect(names).toHaveText(['Ada Demo', 'Zoe Demo']);
  await lifecycle.getByRole('button').click();
  await expect(names).toHaveText(['Zoe Demo', 'Ada Demo']);

  const search = page.getByPlaceholder('Search contacts…');
  await search.fill('Ada');
  await expect(names).toHaveText(['Ada Demo']);
  await expect(table.locator('[aria-sort]')).toHaveCount(0);
  await expect(lifecycle.getByRole('button')).toHaveCount(0);
  // Fail one clear, then retry. The old ranked rows should still match the input.
  await page.evaluate(() => {
    const api = window.__TAURI_INTERNALS__!;
    const invoke = api.invoke;
    api.invoke = async (command, args) => {
      if (command === 'list_contacts') {
        api.invoke = invoke;
        throw new Error('Temporary list failure');
      }
      return invoke(command, args);
    };
  });
  await search.clear();
  await expect(search).toHaveValue('Ada');
  await expect(names).toHaveText(['Ada Demo']);
  await expect(table.locator('[aria-sort]')).toHaveCount(0);
  await search.clear();
  await expect(names).toHaveText(['Zoe Demo', 'Ada Demo']);
  await expect(lifecycle).toHaveAttribute('aria-sort', 'ascending');
  await table.getByRole('button', { name: /Zoe Demo/ }).press('Space');
  await expect(page).toHaveURL(/#\/contacts\/[^/]+$/);
  await expect(page.getByRole('heading', { name: 'Zoe Demo' })).toBeVisible();
  await assertNoConsoleErrors();
});

test('reviews a dense duplicate group in bounded pages and resets the merge direction for each new pair', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    let merged = false;
    bridge.invoke = async (command, args) => {
      if (command === 'merge_contacts') {
        if (args?.source_id !== 's50' || args?.target_id !== 't') throw new Error('Wrong pair');
        merged = true;
        return invoke('create_contact', { first_name: 'Original' });
      }
      if (command === 'list_contact_duplicate_candidates') throw new Error('Unbounded duplicate request');
      if (command !== 'list_contact_duplicate_page') return invoke(command, args);
      const { offset, limit } = args as { offset: number; limit: number };
      if (limit !== 50 || ![0, 50].includes(offset)) throw new Error('Unexpected page');
      const start = merged && offset === 50 ? 51 : offset;
      const candidates = Array.from({ length: limit }, (_, index) => ({
        source_id: 's' + (start + index), source_display_label: 'Source ' + (start + index),
        target_id: 't', target_display_label: 'Original', match_type: 'phone',
        matched_value: '555', reason: 'Same phone number: 555',
      }));
      return { total: merged ? 124251 : 124750, candidates };
    };
    window.location.hash = '#/contacts';
  });
  const review = page.locator('.duplicate-warning');
  const pages = review.getByRole('group', { name: 'Duplicate match' });
  const select = review.getByRole('combobox');
  await expect(select.locator('option')).toHaveCount(50);
  await expect(pages).toContainText('1–50 / 124750');
  await expect(pages.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await review.getByRole('button', { name: 'Swap source and target' }).click();
  const source = review.locator('.duplicate-merge-preview strong').first();
  await expect(source).toHaveText('Original');
  await pages.getByRole('button', { name: 'Next' }).click();
  await expect(pages).toContainText('51–100 / 124750');
  await expect(select).toBeFocused();
  await expect(select.locator('option')).toHaveCount(50);
  await expect(source).toHaveText('Source 50');
  await review.getByRole('button', { name: 'Merge selected' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Merge Source 50 into Original?');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(pages).toContainText('51–100 / 124251');
  await expect(source).toHaveText('Source 51');
  await pages.getByRole('button', { name: 'Previous' }).click();
  await expect(source).toHaveText('Source 0');
  await expect(select).toBeFocused();
  await assertNoConsoleErrors();
});

test('Contacts combines rapid edits across fields and cancels pending work on navigation', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    await invoke('create_contact', { first_name: 'Ada', last_name: 'Demo', owner: 'Jo' });
    await invoke('create_contact', { first_name: 'Amy', last_name: 'Demo', owner: 'Jo' });
    await invoke('create_contact', { first_name: 'Adam', last_name: 'Demo', owner: 'Lee' });
  });
  await loadHashRoute(page, '/contacts');
  const names = page.locator('table.data-table tbody tr td:first-child');
  await expect(names).toHaveCount(3);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  const search = page.getByPlaceholder('Search contacts…');
  const owner = page.locator('.owner-filter-wrap input');
  const requests = () => page.evaluate(() => window.__crmSmokeCalls.filter((cmd) => cmd === 'list_contacts').length);
  await page.evaluate(() => { window.__crmSmokeCalls.length = 0; });
  await search.fill('A');
  await search.fill('Ad');
  await owner.fill('J');
  await owner.fill('Jo');
  expect(await requests()).toBe(0);
  const table = page.locator('table.data-table');
  await expect(table).toHaveAttribute('aria-busy', 'true');
  await expect(table.locator('tbody')).toHaveAttribute('inert', '');
  await expect(names).toHaveCount(3);
  await page.clock.runFor(51);
  await expect(names).toHaveText(['Ada Demo']);
  await expect(table).toHaveAttribute('aria-busy', 'false');
  await expect(table.locator('tbody')).not.toHaveAttribute('inert');
  expect(await requests()).toBe(1);

  // The pending search must be included exactly once in the immediate clear.
  await search.fill('Ada');
  await owner.clear();
  await expect(names).toHaveText(['Ada Demo', 'Adam Demo']);
  await page.clock.runFor(301);
  expect(await requests()).toBe(2);

  await search.fill('Adam');
  await page.evaluate(() => { window.location.hash = '#/reports'; });
  await expect(search).toHaveCount(0);
  await page.clock.runFor(301);
  expect(await requests()).toBe(2);
  await assertNoConsoleErrors();
});

test('a failed first Leads request never exposes a cached customer or its filters', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    await invoke('create_contact', { first_name: 'Ada', last_name: 'Lead', lifecycle: 'lead' });
    await invoke('create_contact', { first_name: 'Zoe', last_name: 'Customer', lifecycle: 'customer' });
  });
  await loadHashRoute(page, '/contacts');
  const names = page.locator('.contacts-table tbody tr td:first-child');
  await expect(names).toHaveText(['Ada Lead', 'Zoe Customer']);
  const failNextRead = () => page.evaluate(() => {
    const api = window.__TAURI_INTERNALS__!;
    const invoke = api.invoke;
    api.invoke = async (command, args) => {
      if (command === 'list_contacts') {
        api.invoke = invoke;
        throw new Error('Temporary list failure');
      }
      return invoke(command, args);
    };
  });
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const retry = page.locator('.contacts-table').getByRole('button', { name: 'Retry' });
  await failNextRead();
  await nav.getByRole('link', { name: 'Leads' }).click();
  await expect(retry).toBeVisible();
  await expect(names).toHaveCount(0);
  await retry.click();
  await expect(names).toHaveText(['Ada Lead']);
  const column = page.getByRole('columnheader', { name: 'Organization' });
  await column.getByRole('button').click();
  await expect(column).toHaveAttribute('aria-sort', 'ascending');
  await expect(names).toHaveText(['Ada Lead']);

  await failNextRead();
  await nav.getByRole('link', { name: 'Contacts' }).click();
  await expect(retry).toBeVisible();
  await expect(names).toHaveCount(0);
  await retry.click();
  await expect(names).toHaveText(['Ada Lead', 'Zoe Customer']);

  // Creating a record can refresh the store without clicking Retry.
  await failNextRead();
  await nav.getByRole('link', { name: 'Leads' }).click();
  await expect(retry).toBeVisible();
  await page.locator('.page-header').getByRole('button', { name: 'Add Lead' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Contact' });
  await dialog.getByLabel('First Name').fill('Ben');
  await dialog.getByLabel('Last Name').fill('Lead');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(names).toHaveText(['Ada Lead', 'Ben Lead']);
  await assertNoConsoleErrors();
});
