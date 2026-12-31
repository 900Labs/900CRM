import { expect, loadHashRoute, test } from './tauri-shim';

for (const mode of ['contacts', 'leads'] as const) {
  for (const action of ['Enter', 'Space', 'name click', 'other cell click'] as const) {
    test(`${mode} exposes native table rows and opens exactly once with ${action}`, async ({ browserName, page, assertNoConsoleErrors }) => {
      await loadHashRoute(page, '/reports');
      await page.evaluate(async () => {
        const { invoke } = window.__TAURI_INTERNALS__!;
        await invoke('create_contact', { first_name: 'Fixture', last_name: 'Alpha', org_name: 'Fixture Org A', lifecycle: 'lead' });
        await invoke('create_contact', { first_name: 'Fixture', last_name: 'Beta', org_name: 'Fixture Org B', lifecycle: 'lead' });
      });
      await loadHashRoute(page, `/${mode}`);
      const table = page.locator('.contacts-table').getByRole('table');
      const body = table.locator('tbody');
      const rows = body.getByRole('row');
      await expect(rows).toHaveCount(2);
      const row = rows.filter({ hasText: 'Fixture Alpha' });
      const cells = row.getByRole('cell');
      expect(await cells.count()).toBeGreaterThan(1);
      const button = cells.first().getByRole('button', { name: 'Fixture Alpha', exact: true });
      await expect(button).toHaveJSProperty('tagName', 'BUTTON');
      await expect(row).not.toHaveAttribute('role');
      await expect(row).not.toHaveAttribute('tabindex');
      await expect(row.locator('button, a[href], input, select, textarea, [tabindex]')).toHaveCount(1);

      // macOS WebKit uses Option+Tab to include native buttons in keyboard navigation.
      const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
      await table.locator('thead button').last().focus();
      await page.keyboard.press(tab);
      await expect(button).toBeFocused();
      await page.keyboard.press(tab);
      await expect(rows.nth(1).getByRole('button', { name: 'Fixture Beta', exact: true })).toBeFocused();

      // navigateHash invokes this synchronously for each activation, even if a
      // second activation would set the same hash and not emit hashchange.
      await page.evaluate(() => {
        const routeWindow = window as Window & { __900crmSyncHashRoute?: () => void; __testRouteCalls?: number };
        const sync = routeWindow.__900crmSyncHashRoute;
        routeWindow.__testRouteCalls = 0;
        routeWindow.__900crmSyncHashRoute = () => { routeWindow.__testRouteCalls! += 1; sync?.(); };
      });
      if (action === 'name click') await button.click();
      else if (action === 'other cell click') await cells.last().click();
      else {
        await button.focus();
        await page.keyboard.press(action);
      }
      await expect(page.getByRole('heading', { name: 'Fixture Alpha', exact: true })).toBeVisible();
      expect(await page.evaluate(() => (window as Window & { __testRouteCalls?: number }).__testRouteCalls)).toBe(1);
      await assertNoConsoleErrors();
    });
  }

  test(`${mode} keeps retained rows inert during a pending filter`, async ({ page, assertNoConsoleErrors }) => {
    await loadHashRoute(page, '/reports');
    await page.evaluate(async () => {
      await window.__TAURI_INTERNALS__!.invoke('create_contact', { first_name: 'Fixture', last_name: 'Alpha', lifecycle: 'lead' });
    });
    await loadHashRoute(page, `/${mode}`);
    const table = page.locator('.contacts-table table.data-table');
    const button = table.locator('tbody button').filter({ hasText: 'Fixture Alpha' });
    await expect(button).toBeEnabled();
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 2000));
    await page.getByPlaceholder(mode === 'contacts' ? 'Search contacts…' : 'Search leads…').fill('F');
    await expect(table).toHaveAttribute('aria-busy', 'true');
    await expect(table.locator('tbody')).toHaveAttribute('inert', '');
    await expect(button).toBeDisabled();
    await button.dispatchEvent('click');
    await expect(page).toHaveURL(new RegExp(`#/${mode}$`));
    await page.clock.runFor(51);
    await expect(table).toHaveAttribute('aria-busy', 'false');
    await expect(button).toBeEnabled();
    await assertNoConsoleErrors();
  });
}
