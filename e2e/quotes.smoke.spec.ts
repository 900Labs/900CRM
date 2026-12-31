import { expect, loadHashRoute, test } from './tauri-shim';

test.use({ timezoneId: 'America/Los_Angeles' });

test('creates, edits, and prints the saved quote for one deal', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-14T03:00:00Z'));
  await loadHashRoute(page, '/pipeline');
  const ids = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__!.invoke;
    const organization = await invoke('create_organization', { name: 'Atlas Systems' }) as { id: string };
    const deal = await invoke('create_deal', {
      title: 'Warehouse installation',
      currency: 'USD',
      organization_id: organization.id,
    }) as { id: string };
    const other = await invoke('create_deal', { title: 'Second deal' }) as { id: string };
    return { deal: deal.id, other: other.id };
  });

  const route = `/deals/${ids.deal}`;
  await loadHashRoute(page, route);
  const card = page.getByRole('region', { name: 'Quote', exact: true });
  await card.getByRole('button', { name: 'Create quote' }).click();
  await expect(card.getByLabel('Quote date')).toHaveValue('2026-12-13');
  await expect(card.getByLabel('Prepared for', { exact: true })).toHaveValue('Atlas Systems');
  await card.getByLabel('Prepared by', { exact: true }).fill('Field Services');
  await card.getByLabel('Seller address and contact details').fill('29 Test Street\nEvergreen');
  await card.getByLabel('Valid until').fill('2026-12-31');
  await card.getByLabel('Notes and terms').fill('Installation within four weeks.');

  const firstItem = card.getByRole('group', { name: 'Item 1' });
  await firstItem.getByLabel('Description').fill('Installation');
  await firstItem.getByLabel('Quantity').fill('1.5');
  await firstItem.getByLabel('Unit price').fill('10.99');
  await card.getByRole('button', { name: 'Add line item' }).click();
  const secondItem = card.getByRole('group', { name: 'Item 2' });
  await expect(secondItem.getByLabel('Description')).toBeFocused();
  await secondItem.getByLabel('Description').fill('Site materials');
  await secondItem.getByLabel('Unit price').fill('0.01');
  await card.getByLabel('Tax rate').fill('8.25');
  const save = card.getByRole('button', { name: 'Save quote' });
  await card.getByLabel('Currency code', { exact: true }).fill('US1');
  await save.click();
  await expect(card.getByRole('alert')).toHaveText('Use a three-letter code, such as USD or SEK.');
  expect(await page.evaluate(() => window.__crmSmokeCalls)).not.toContain('save_deal_quote');
  await card.getByLabel('Currency code', { exact: true }).fill('usd');
  await expect(card.getByTestId('quote-live-totals')).toContainText(/USD\s17\.86/);
  await save.click();
  await expect(card.getByText('Quote saved.')).toBeVisible();

  await loadHashRoute(page, `/deals/${ids.other}`);
  await expect(card.getByRole('button', { name: 'Create quote' })).toBeVisible();
  await loadHashRoute(page, route);
  await card.getByRole('button', { name: 'Edit quote' }).click();
  await expect(secondItem.getByLabel('Description')).toHaveValue('Site materials');
  await expect(card.getByLabel('Currency code', { exact: true })).toHaveValue('USD');
  await expect(card.getByLabel('Seller address and contact details')).toHaveValue('29 Test Street\nEvergreen');
  await secondItem.getByRole('button', { name: 'Remove item 2' }).click();
  await card.getByRole('button', { name: 'Save quote' }).click();
  await expect(card).toContainText(/USD\s17\.85/);

  await page.evaluate(() => {
    window.print = () => document.body.setAttribute('data-print-called', 'true');
  });
  await card.getByRole('button', { name: 'Preview quote' }).click();
  const preview = page.getByRole('dialog', { name: 'Preview quote' });
  await expect(preview.getByRole('table', { name: 'Line items' })).toContainText('Installation');
  await expect(preview.getByText('Site materials')).toHaveCount(0);
  await preview.getByRole('button', { name: 'Print or save PDF' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-print-called', 'true');

  const printDocument = page.locator('body > .quote-print-portal');
  await expect(printDocument).toBeHidden();
  const root = page.locator('html');
  const originalTheme = await root.getAttribute('data-theme');
  try {
    for (const theme of ['light', 'dark']) {
      await root.evaluate((element, value) => element.setAttribute('data-theme', value), theme);
      const screenScheme = await root.evaluate((element) => getComputedStyle(element).colorScheme);
      if (theme === 'dark') expect(screenScheme).toBe('dark');
      await page.emulateMedia({ media: 'print' });
      await expect(printDocument).toBeVisible();
      await expect(printDocument).toContainText('Atlas Systems');
      await expect(printDocument).toContainText(/USD\s17\.85/);
      await expect(page.locator('.app-shell')).toBeHidden();
      for (const element of [root, page.locator('body')]) {
        await expect(element).toHaveCSS('color-scheme', 'light');
        await expect(element).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      }
      await page.emulateMedia({ media: 'screen' });
      await expect(root).toHaveCSS('color-scheme', screenScheme);
      await expect(root).toHaveAttribute('data-theme', theme);
    }
  } finally {
    await page.emulateMedia({ media: 'screen' });
    await root.evaluate((element, value) => {
      if (value === null) element.removeAttribute('data-theme');
      else element.setAttribute('data-theme', value);
    }, originalTheme);
  }
  await preview.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(printDocument).toHaveCount(0);
  await assertNoConsoleErrors();
});

test('a deal opened from search moves stage without losing its unsaved deal edits', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/activities');
  const { id } = await page.evaluate(async () =>
    await window.__TAURI_INTERNALS__!.invoke('create_deal', {
      title: 'Searchable road works', value: 100, currency: 'USD',
    }) as { id: string });

  const search = page.getByRole('combobox', { name: 'Search', exact: true });
  await search.fill('Searchable road');
  await page.getByRole('option', { name: /^Searchable road works\b/ }).click();
  await expect(page).toHaveURL(new RegExp(`/deals/${id}$`));

  const fields = page.getByRole('region', { name: 'Edit deal' });
  const value = fields.getByLabel('Value', { exact: true });
  await value.fill('124.50');
  await fields.getByLabel('Stage', { exact: true }).selectOption('qualified');
  await expect(page.locator('.stage-badge')).toHaveText('Qualified');
  await expect(value).toHaveValue(/^124\.50?$/);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to pipeline' }).click();
  const qualified = page.getByTestId('pipeline-column-qualified');
  await expect(qualified.getByRole('button', { name: /Searchable road works/ })).toBeVisible();
  await expect(qualified.locator('.col-total-value')).toHaveText('$124.5');
  await assertNoConsoleErrors();
});

test('workspace shortcuts leave an active quote draft open when focus is on a form button', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/');
  const { id } = await page.evaluate(async () =>
    await window.__TAURI_INTERNALS__!.invoke('create_deal', {
      title: 'Depot rewiring', currency: 'USD',
    }) as { id: string });
  await loadHashRoute(page, `/deals/${id}`);
  const card = page.getByRole('region', { name: 'Quote', exact: true });
  await card.getByRole('button', { name: 'Create quote' }).click();
  await card.getByLabel('Quote title').fill('Rewiring proposal');
  await card.getByRole('button', { name: 'Add line item' }).focus();
  await page.keyboard.press('6');
  await expect(page).toHaveURL(new RegExp(`/deals/${id}$`));
  await expect(card.getByLabel('Quote title')).toHaveValue('Rewiring proposal');
  await card.getByRole('button', { name: 'Cancel' }).click();
  await page.keyboard.press('6');
  await expect(page).toHaveURL(/#\/activities$/);
  await assertNoConsoleErrors();
});
