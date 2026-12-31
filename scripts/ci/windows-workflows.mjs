import { expect } from '@playwright/test';

// Runs inside the installed app's existing WebView2 CDP session. All records
// are synthetic; no bridge methods are replaced and no native dialogs are used.
export async function runWorkflows(page) {
  const checks = [];
  const suffix = `${Date.now()}`;
  const firstName = `Win${suffix}`;
  const fullName = `${firstName} Acceptance`;
  const dealTitle = `Windows acceptance ${suffix}`;
  const route = async (path) => {
    await page.evaluate((next) => { globalThis.location.hash = next; }, path);
  };

  await route('/contacts');
  await expect(page.getByRole('heading', { name: 'Contacts', exact: true })).toBeVisible();
  await page.locator('.page-header').getByRole('button', { name: 'Add Contact' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Contact' });
  await dialog.getByLabel('First Name').fill(firstName);
  await dialog.getByLabel('Last Name').fill('Acceptance');
  await dialog.getByLabel('Email').fill(`win${suffix}@example.test`);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(fullName)).toBeVisible();
  checks.push('UI: created synthetic contact');

  const search = page.getByRole('combobox', { name: 'Search', exact: true });
  await search.fill(firstName);
  const result = page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: new RegExp(`^${fullName}\\b`) });
  await expect(result).toBeVisible();
  await result.click();
  await expect(page.getByRole('heading', { name: fullName, exact: true })).toBeVisible();
  const match = new URL(page.url()).hash.match(/^#\/contacts\/([^/?]+)$/);
  if (!match) throw new Error(`Contact search did not open a contact: ${page.url()}`);
  const contactId = decodeURIComponent(match[1]);
  checks.push('UI: global search opened the new contact');

  const deal = await page.evaluate(async ({ title, contactId: id }) => {
    const invoke = globalThis.__TAURI_INTERNALS__?.invoke;
    if (!invoke) throw new Error('Native Tauri bridge unavailable');
    return await invoke('create_deal', {
      title, value: 4200, currency: 'USD', stage: 'Lead', probability: 20,
      expected_close: '', contact_id: id, organization_id: '', notes: '',
    });
  }, { title: dealTitle, contactId });
  if (!deal?.id) throw new Error('Native create_deal returned no ID');
  checks.push('Native IPC: created a deal linked to the UI-created contact');

  await route(`/deals/${deal.id}`);
  await expect(page.getByRole('heading', { name: dealTitle, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: fullName, exact: true })).toBeVisible();
  const quote = page.getByRole('region', { name: 'Quote', exact: true });
  await quote.getByRole('button', { name: 'Create quote' }).click();
  await quote.getByLabel('Prepared by', { exact: true }).fill('Synthetic Field Services');
  await expect(quote.getByLabel('Prepared for', { exact: true })).toHaveValue(fullName);
  await quote.getByRole('group', { name: 'Item 1' }).getByLabel('Description').fill('Synthetic installation');
  await quote.getByRole('group', { name: 'Item 1' }).getByLabel('Unit price').fill('25');
  await quote.getByRole('button', { name: 'Save quote' }).click();
  await expect(quote.getByText('Quote saved.')).toBeVisible();
  await route('/contacts');
  await expect(page.getByRole('heading', { name: 'Contacts', exact: true })).toBeVisible();
  await route(`/deals/${deal.id}`);
  await quote.getByRole('button', { name: 'Edit quote' }).click();
  await expect(quote.getByRole('group', { name: 'Item 1' }).getByLabel('Description')).toHaveValue('Synthetic installation');
  await quote.getByRole('button', { name: 'Cancel' }).click();
  checks.push('UI: saved and reopened a quote for the linked deal');

  await page.getByRole('button', { name: 'Back to pipeline' }).click();
  await expect(page.getByTestId('pipeline-column-lead').getByRole('button', { name: new RegExp(dealTitle) })).toBeVisible();
  checks.push('UI: linked deal appears on the pipeline board');
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Jump to' });
  const prompt = palette.getByRole('searchbox', { name: 'Go to a page or search records' });
  await expect(prompt).toBeFocused();
  await prompt.fill('Reports');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Reports', exact: true, level: 1 })).toBeVisible();
  checks.push('UI: keyboard command palette navigated to Reports');
  return checks;
}
