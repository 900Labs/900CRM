import { readFileSync } from 'node:fs';
import { expect, loadAppRoot, test } from './tauri-shim';
import type { Locator, Page } from '@playwright/test';

async function navigate(page: Page, route: string) {
  await page.evaluate((path) => { window.location.hash = path; }, route);
  await expect(page).toHaveURL(new RegExp(`#${route}$`));
}

// Composite translucent surfaces over their ancestors before calculating contrast.
async function contrast(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const parse = (value: string) => {
      const numbers = value.match(/[\d.]+/g)?.map(Number) ?? [];
      return [numbers[0] ?? 0, numbers[1] ?? 0, numbers[2] ?? 0, numbers[3] ?? 1];
    };
    const foreground = parse(getComputedStyle(element).color);
    let background = [255, 255, 255];
    const layers: number[][] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      layers.push(parse(getComputedStyle(node).backgroundColor));
    }
    for (const [r, g, b, alpha] of layers.reverse()) {
      background = [r, g, b].map((channel, i) => channel * alpha + background[i] * (1 - alpha));
    }
    const luminance = (rgb: number[]) => rgb.slice(0, 3).map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  });
}

async function sampleIds(page: Page) {
  await loadAppRoot(page, '/#/');
  // The shared browser shim has no update_setting response.
  await page.evaluate(() => {
    const internals = window.__TAURI_INTERNALS__!;
    const invoke = internals.invoke;
    internals.invoke = (command, args) => command === 'update_setting'
      ? Promise.resolve({ key: args?.key, value: args?.value, updated_at: '' })
      : invoke(command, args);
  });
  await page.getByRole('button', { name: 'Load sample workspace' }).click();
  await expect(page.getByText('Sample workspace loaded.').first()).toBeVisible();
  return page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('900crm.browser-smoke.state') ?? '{}');
    return { contact: state.contacts[0].id, organization: state.organizations[0].id, deal: state.deals[0].id };
  });
}

test('theme settings preserve readable status and next step surfaces', async ({ page, assertNoConsoleErrors }) => {
  const ids = await sampleIds(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await navigate(page, '/settings');
  const mark = page.locator('.sidebar-logo img');
  const about = page.locator('.about-logo img');
  await expect(about).toBeVisible();
  // The development server can expand only the favicon href to an absolute URL.
  const icon = await mark.evaluate((img: HTMLImageElement) => img.src);
  expect(new URL(icon).origin).toBe(new URL(page.url()).origin);
  await expect(about).toHaveJSProperty('src', icon);
  await expect(page.locator('link[rel="icon"]')).toHaveJSProperty('href', icon);
  for (const image of [mark, about]) {
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
  const { version } = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8'));
  await expect(page.locator('.about-meta')).toContainText(`v${version}`);

  for (const [label, theme] of [['Dark', 'dark'], ['System', 'system'], ['Light', 'light']] as const) {
    await page.getByRole('radio', { name: label, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    // Exercise every badge tone, including states absent from the sample data.
    const probes = ['badge-primary', 'badge-success', 'badge-warning', 'badge-danger',
      'badge-neutral', 'health-success', 'health-warning', 'health-danger',
      'stage-lead', 'stage-qualified', 'stage-proposal', 'stage-negotiation', 'stage-closedWon', 'stage-closedLost',
      'lifecycle-lead', 'lifecycle-customer', ...Array.from({ length: 8 }, (_, i) => `avatar-color-${i}`)];
    await page.evaluate((tones) => {
      const fixture = document.createElement('div');
      fixture.id = 'badge-tones';
      fixture.style.backgroundColor = 'var(--surface-panel)';
      for (const tone of tones) {
        const sample = document.createElement('span');
        const classes: Record<string, string> = {
          health: 'health-badge', stage: 'stage-badge', lifecycle: 'contact-lifecycle-badge', avatar: 'avatar',
        };
        sample.className = `${classes[tone.split('-')[0]] ?? 'badge'} ${tone}`;
        sample.textContent = tone;
        fixture.append(sample);
      }
      document.body.append(fixture);
    }, probes);
    for (const tone of probes) {
      expect(await contrast(page.locator(`#badge-tones .${tone}`)), `${theme} ${tone}`).toBeGreaterThanOrEqual(4.5);
    }
    await page.locator('#badge-tones').evaluate((node) => node.remove());
    await navigate(page, '/');
    const card = page.locator('.stat-card.accent');
    await expect(card.locator('.stat-value')).toContainText('18,500');
    for (const label of ['.stat-value', '.stat-label']) {
      expect(await contrast(card.locator(label)), `${theme} ${label}`).toBeGreaterThanOrEqual(4.5);
    }
    await navigate(page, `/contacts/${ids.contact}`);
    const stage = page.locator('.stage-badge.stage-proposal').first();
    await expect(stage).toBeVisible();
    expect(await contrast(stage)).toBeGreaterThanOrEqual(4.5);
    await navigate(page, `/organizations/${ids.organization}`);
    await expect(page.locator('nav [aria-current="page"]')).toHaveAttribute('href', '#/organizations');
    await expect(page.locator('.workspace-metric').getByText('None scheduled', { exact: true })).toHaveCount(1);
    expect(await contrast(page.locator('.link-button').first())).toBeGreaterThanOrEqual(4.5);
    const next = page.getByTestId('next-step');
    await expect(next).toBeVisible();
    expect(await contrast(next.locator('.next-step-title'))).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(next.locator('.next-step-detail'))).toBeGreaterThanOrEqual(4.5);
    const badge = page.locator('.health-badge').first();
    await expect(badge).toBeVisible();
    expect(await contrast(badge)).toBeGreaterThanOrEqual(4.5);
    await navigate(page, `/pipeline/${ids.deal}`);
    await expect(page.locator('nav [aria-current="page"]')).toHaveAttribute('href', '#/pipeline');
    const guidance = page.locator('.guidance-card');
    await expect(guidance).toBeVisible();
    expect(await contrast(guidance.locator('h3').first())).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(guidance.locator('p').first())).toBeGreaterThanOrEqual(4.5);
    await navigate(page, '/settings');
    await expect(page.getByRole('radio', { name: label, exact: true })).toHaveAttribute('aria-checked', 'true');
  }
  await assertNoConsoleErrors();
});

test('RTL navigation and narrow organization header retain their direction and layout', async ({ page, assertNoConsoleErrors }) => {
  const ids = await sampleIds(page);
  await navigate(page, '/settings');
  await page.getByRole('radio', { name: /العربية/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('.search-input')).toHaveCSS('padding-inline-start', '32px');
  const tabs = page.getByRole('tab');
  await tabs.nth(0).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.nth(1)).toBeFocused();
  await page.setViewportSize({ width: 600, height: 900 });
  await navigate(page, `/organizations/${ids.organization}`);
  const header = page.locator('.page-header').first();
  await expect(header).toHaveCSS('flex-direction', 'column');
  await expect(header.locator('.direction-chevron')).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)');
  await assertNoConsoleErrors();
});

test('dark keyboard overlays keep a dark backdrop after startup', async ({ page, assertNoConsoleErrors }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await loadAppRoot(page, '/#/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcut-sheet')).toBeVisible();
  await expect(page.locator('.sheet-backdrop')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.65)');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shortcut-sheet')).toBeHidden();
  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcut-sheet')).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('shortcut-sheet')).toBeHidden();
  await expect(page.getByTestId('command-palette')).toBeVisible();
  await expect(page.locator('.palette-backdrop')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.65)');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('command-palette')).toBeHidden();
  await assertNoConsoleErrors();
});

async function switchToArabic(page: Page) {
  await navigate(page, '/settings');
  await page.getByRole('radio', { name: /العربية/ }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
}

test('Arabic workspaces keep navigation, shortcuts and mixed-script records usable at minimum size', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.setViewportSize({ width: 800, height: 520 });
  const ids = await sampleIds(page);
  await switchToArabic(page);
  const main = page.getByRole('main', { name: 'المحتوى الرئيسي' });
  const nav = page.getByRole('navigation', { name: 'التنقل الرئيسي' });
  await expect(nav).toBeVisible();
  await expect(page.getByRole('link', { name: 'تخطَّ إلى المحتوى الرئيسي' })).toBeAttached();
  await expect.poll(async () => (await nav.boundingBox())!.x).toBeGreaterThan(500);
  for (const [index, title] of [
    'لوحة التحكم', 'العملاء المحتملون', 'جهات الاتصال', 'المؤسسات', 'خط المبيعات', 'الأنشطة', 'التقارير',
  ].entries()) {
    await nav.getByRole('link', { name: title, exact: true }).click();
    await expect(main.getByRole('heading', { name: title, level: 1, exact: true })).toBeVisible();
    await expect(nav.locator('[aria-current="page"]')).toHaveAccessibleName(title);
    // Wide boards and tables can scroll locally without expanding the whole document.
    await expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    ), { message: title }).toBeLessThanOrEqual(1);
    if (index === 1 || index === 2) {
      const table = main.getByRole('table', { name: title });
      await expect(table.getByText('amara@northstar.example')).toHaveCSS('direction', 'ltr');
      await expect.poll(() => main.locator('.data-table-scroll').evaluate((node) => node.clientHeight)).toBeGreaterThan(100);
    }
  }
  await page.keyboard.press('?');
  const sheet = page.getByRole('dialog', { name: 'اختصارات لوحة المفاتيح' });
  await expect(sheet.getByText('Ctrl/Cmd+K')).toHaveCSS('direction', 'ltr');
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: 'الانتقال إلى' }).getByRole('searchbox');
  await expect(search).toBeFocused();
  await search.fill('Amara');
  await expect(page.locator('.palette-item bdi').filter({ hasText: 'Amara Okafor' }).first()).toHaveCSS('direction', 'ltr');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`#/contacts/${ids.contact}$`));
  await expect(main.getByRole('heading', { name: 'سجل الأنشطة' })).toBeVisible();
  await navigate(page, `/organizations/${ids.organization}`);
  await expect(main.getByText('https://northstar.example', { exact: true }).first()).toHaveCSS('direction', 'ltr');
  await navigate(page, `/deals/${ids.deal}`);
  await expect(main.getByRole('heading', { name: 'Solar inventory rollout', level: 1 })).toBeVisible();
  await assertNoConsoleErrors();
});

test('pipeline follows physical arrows in both directions and returns focus after the Arabic drawer', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.setViewportSize({ width: 900, height: 650 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await sampleIds(page);
  const stage = (name: string) => page.getByTestId(`pipeline-column-${name}`).locator('.btn-add-deal');
  await navigate(page, '/pipeline');
  await stage('lead').focus();
  await page.keyboard.press('ArrowRight');
  await expect(stage('qualified')).toBeFocused();
  await switchToArabic(page);
  await navigate(page, '/pipeline');
  await stage('lead').focus();
  for (const name of ['qualified', 'proposal', 'negotiation', 'closedWon', 'closedLost']) {
    await page.keyboard.press('ArrowLeft');
    await expect(stage(name)).toBeFocused();
    await expect(stage(name)).toBeInViewport({ ratio: 0.95 });
  }
  await page.keyboard.press('ArrowRight');
  await expect(stage('closedWon')).toBeFocused();
  const card = page.locator('.deal-card').filter({ hasText: 'Solar inventory rollout' });
  await card.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await expect.poll(async () => (await drawer.boundingBox())!.x).toBeLessThan(2);
  await expect(page.locator('.drawer-backdrop')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.65)');
  const addFollowUp = page.locator('.drawer-section-header button');
  await addFollowUp.focus();
  await page.keyboard.press('Enter');
  const editor = page.locator('.modal-backdrop');
  await expect(editor.locator('.modal-close')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(editor.locator('select, input').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(addFollowUp).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(card).toBeFocused();
  await assertNoConsoleErrors();
});

test('Arabic calendar tabs follow physical arrows and month columns stay aligned while scrolling', async ({
  page, assertNoConsoleErrors,
}) => {
  await page.setViewportSize({ width: 800, height: 520 });
  await sampleIds(page);
  await switchToArabic(page);
  await navigate(page, '/activities');
  await page.getByRole('tab', { name: 'قائمة' }).click();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'أسبوع' })).toBeFocused();
  await expect(page.getByTestId('activity-week')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'شهر' })).toBeFocused();
  const panel = page.getByRole('tabpanel', { name: 'شهر' });
  await expect(panel.locator('.week-toolbar button')).toHaveCount(3);
  const month = panel.getByTestId('activity-month');
  await expect(month.locator('.month-weekdays span')).toHaveCount(7);
  await expect.poll(() => month.locator('.month-board').evaluate((node) =>
    node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  // Exercise the local scroll fallback below the native window minimum, too.
  await page.setViewportSize({ width: 680, height: 520 });
  for (const end of [false, true]) {
    const aligned = await month.locator('.month-board').evaluate((board, end) => {
      board.scrollLeft = end ? -board.scrollWidth : 0;
      const headers = [...board.querySelectorAll('.month-weekdays span')];
      const days = [...board.querySelectorAll('.month-day')];
      return (!end || board.scrollLeft < 0) && headers.every((header, i) => {
        const cell = days[i].getBoundingClientRect();
        return Math.abs(header.getBoundingClientRect().x - cell.x) <= 1
          && (i === 0 || cell.x < days[i - 1].getBoundingClientRect().x);
      });
    }, end);
    expect(aligned).toBe(true);
  }
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'أسبوع' })).toBeFocused();
  await assertNoConsoleErrors();
});
