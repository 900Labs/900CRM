import { expect, loadHashRoute, test } from './tauri-shim';

test('number shortcuts reach all seven workspaces and focus main content', async ({
  page,
  assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');

  const main = page.getByRole('main', { name: 'Main content' });
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(main.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();

  for (const [key, route, name] of [
    ['1', '/', 'Dashboard'],
    ['2', '/leads', 'Leads'],
    ['3', '/contacts', 'Contacts'],
    ['4', '/organizations', 'Organizations'],
    ['5', '/pipeline', 'Pipeline'],
    ['6', '/activities', 'Activities'],
    ['7', '/reports', 'Reports'],
  ]) {
    await page.keyboard.press(key);
    await expect(page).toHaveURL(new RegExp(`#${route}$`));
    await expect(main.getByRole('heading', { name, exact: true, level: 1 })).toBeVisible();
    await expect(navigation.getByRole('link', { name, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(navigation.locator('[aria-current="page"]')).toHaveCount(1);
    await expect(main).toBeFocused();
    await expect(page.locator('.workspace-announcement[aria-live="polite"]')).toHaveText(name);
  }

  await assertNoConsoleErrors();
});

test('sidebar links keep names, destinations and keyboard activation when collapsed', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const destinations = ['Contacts', 'Pipeline', 'Settings'];
  for (const name of destinations) {
    const link = nav.getByRole('link', { name, exact: true });
    await expect(link).toHaveAttribute('href', '#/' + name.toLowerCase());
  }
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  for (const name of destinations) {
    const link = nav.getByRole('link', { name, exact: true });
    await expect(link).toHaveAttribute('href', '#/' + name.toLowerCase());
    await link.press('Enter');
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    await expect(page.getByRole('main').getByRole('heading', { name, exact: true, level: 1 })).toBeVisible();
  }
  await assertNoConsoleErrors();
});

test('the first Tab reaches the skip link and Enter preserves the current workspace', async ({
  page,
  assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/organizations');

  const main = page.getByRole('main', { name: 'Main content' });
  const heading = main.getByRole('heading', { name: 'Organizations', level: 1 });
  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await expect(heading).toBeVisible();

  await page.keyboard.press('Tab');
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeInViewport();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/#\/organizations$/);
  await expect(main).toBeFocused();
  await expect(heading).toBeVisible();
  await assertNoConsoleErrors();
});

test('the shortcut sheet traps Tab and restores its keyboard trigger on dismissal', async ({
  page,
  assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');

  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  const trigger = navigation.getByRole('link', { name: 'Dashboard', exact: true });
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  const close = sheet.getByRole('button', { name: 'Close', exact: true });
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();

  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Shift+Slash');
  await expect(close).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.keyboard.press('Shift+Slash');
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(/#\/reports$/);
  await assertNoConsoleErrors();
});

test('Control and Meta open the palette for tabbing, route selection and dismissal', async ({
  page,
  assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');

  const main = page.getByRole('main', { name: 'Main content' });
  const palette = page.getByRole('dialog', { name: 'Jump to' });
  const prompt = palette.getByRole('searchbox', { name: 'Go to a page or search records' });
  await expect(main.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();

  await page.keyboard.press('Control+k');
  await expect(prompt).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(palette.getByRole('button', { name: /^Reports\b/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(prompt).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(palette.getByRole('button', { name: /^Dashboard\b/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(palette.getByRole('button', { name: /^Leads\b/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(/#\/leads$/);
  await expect(main).toBeFocused();

  await page.keyboard.press('Meta+k');
  await expect(prompt).toBeFocused();
  await page.keyboard.type('orga');
  await expect(palette.getByRole('button')).toHaveCount(1);
  await expect(palette.getByRole('button', { name: /^Organizations\b/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(/#\/organizations$/);
  await expect(main).toBeFocused();

  await page.keyboard.press('Control+k');
  await expect(prompt).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(palette.getByRole('button', { name: /^Dashboard\b/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(main).toBeFocused();
  await expect(page).toHaveURL(/#\/organizations$/);
  await assertNoConsoleErrors();
});

test('the palette and slash search open synthetic contacts from the keyboard', async ({
  page,
  assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();

  const [paletteId, searchId] = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__?.invoke;
    if (!invoke) throw new Error('Tauri smoke shim is not installed.');

    const paletteContact = await invoke('create_contact', {
      first_name: 'Nadia',
      last_name: 'Keyroute',
      email: 'nadia.keyroute@example.test',
    }) as { id: string };
    const searchContact = await invoke('create_contact', {
      first_name: 'Mateo',
      last_name: 'Keyfind',
      email: 'mateo.keyfind@example.test',
    }) as { id: string };
    return [paletteContact.id, searchContact.id];
  });

  const main = page.getByRole('main', { name: 'Main content' });
  const palette = page.getByRole('dialog', { name: 'Jump to' });
  const prompt = palette.getByRole('searchbox', { name: 'Go to a page or search records' });
  const paletteResult = palette.getByRole('button', { name: /^Nadia Keyroute\b/ });
  await page.keyboard.press('Control+k');
  await expect(prompt).toBeFocused();
  await page.keyboard.type('Nadia');
  await expect(paletteResult).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(paletteResult).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`#/contacts/${paletteId}$`));
  await expect(main.getByRole('heading', { name: 'Nadia Keyroute', level: 1 })).toBeVisible();

  const search = main.getByRole('combobox', { name: 'Search', exact: true });
  const results = main.getByRole('listbox', { name: 'Search results' });
  const searchResult = results.getByRole('option', { name: /^Mateo Keyfind\b/ });
  await page.keyboard.press('Slash');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await page.keyboard.type('Mateo');
  await page.keyboard.press('2');
  await page.keyboard.press('Slash');
  await page.keyboard.press('Shift+Slash');
  await expect(search).toHaveValue('Mateo2/?');
  await expect(search).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`#/contacts/${paletteId}$`));

  for (let index = 0; index < 3; index += 1) {
    await page.keyboard.press('Backspace');
  }
  await expect(searchResult).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(searchResult).toHaveAttribute('aria-selected', 'true');
  await expect(search).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(results).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`#/contacts/${searchId}$`));
  await expect(main.getByRole('heading', { name: 'Mateo Keyfind', level: 1 })).toBeVisible();

  await page.keyboard.press('Slash');
  await expect(search).toBeFocused();
  await page.keyboard.type('Nadia');
  await expect(results.getByRole('option', { name: /^Nadia Keyroute\b/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(results).toBeHidden();
  await expect(search).not.toBeFocused();
  await expect(page).toHaveURL(new RegExp(`#/contacts/${searchId}$`));
  await assertNoConsoleErrors();
});

test('workspace shortcuts leave an editor and the import wizard in place', async ({
  page,
  assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/contacts');
  await expect(page.getByRole('heading', { name: 'Contacts', level: 1 })).toBeVisible();

  for (const key of ['Alt+2', 'Control+7', 'Meta+4']) {
    await page.keyboard.press(key);
    await expect(page).toHaveURL(/#\/contacts$/);
  }

  const header = page.locator('.page-header');
  for (const name of ['Add Contact', 'Import / Export']) {
    // Open by keyboard. WebKit's default Tab order can omit ordinary buttons.
    const trigger = header.getByRole('button', { name, exact: true });
    await trigger.press('Enter');
    const dialog = page.getByRole('dialog', { name, exact: true });
    const close = dialog.getByRole('button', { name: 'Close', exact: true }).first();
    await expect(close).toBeFocused();
    for (const key of ['7', 'Slash', 'Shift+Slash', 'Control+k']) {
      await page.keyboard.press(key);
      await expect(page).toHaveURL(/#\/contacts$/);
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expect(close).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  await assertNoConsoleErrors();
});

test('moving from the shortcut sheet to the palette keeps the original return target', async ({
  page,
  assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Shift+Slash');
  await expect(page.getByTestId('shortcut-sheet').getByRole('button')).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('command-palette').getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(skip).toBeFocused();
  await expect(page).toHaveURL(/#\/reports$/);
  await assertNoConsoleErrors();
});

test('search skips informational hits and never opens a result from the prior query', async ({
  page,
  assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/reports');
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command !== 'global_search') return invoke(command, args);
      if (args?.query !== 'work') return [];
      return ['note', 'activity', 'tag'].map((type) => ({
        entity_type: type, entity_id: type, title: `Work ${type}`, subtitle: '', match_field: 'title',
      }));
    };
  });

  await page.keyboard.press('Slash');
  await page.keyboard.type('work');
  const search = page.getByRole('combobox', { name: 'Search', exact: true });
  const result = page.getByRole('option', { name: /Work activity/ });
  await expect(page.getByRole('option', { name: /Work note/ })).toBeDisabled();
  await page.keyboard.press('ArrowUp');
  await expect(result).toHaveAttribute('aria-selected', 'true');
  await expect(search).toHaveAttribute('aria-activedescendant', 'global-search-result-1');
  await page.keyboard.type('s');
  await page.keyboard.press('Enter');
  await expect(result).toBeHidden();
  await expect(page).toHaveURL(/#\/reports$/);
  await page.keyboard.press('Backspace');
  await expect(result).toBeVisible();
  // Semantic activation also works without a preceding mouse-down.
  await result.dispatchEvent('click');
  await expect(page).toHaveURL(/#\/activities$/);

  await page.keyboard.press('Control+k');
  const palette = page.getByTestId('command-palette');
  await expect(palette.getByRole('searchbox')).toBeFocused();
  await page.keyboard.type('work');
  await expect(palette.getByText('Work tag')).toBeVisible();
  await expect(palette.getByRole('button')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await expect(palette.getByRole('button', { name: 'Work activity' })).toBeFocused();
  await assertNoConsoleErrors();
});
