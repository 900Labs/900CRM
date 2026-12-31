import { performance } from 'node:perf_hooks';
import { expect } from '@playwright/test';

const dealCount = 501;

async function seedBoard(page) {
  return page.evaluate(async (count) => {
    const invoke = globalThis.__TAURI_INTERNALS__?.invoke;
    if (!invoke) throw new Error('Native Tauri bridge unavailable');
    if ((await invoke('list_deals', { limit: 1, offset: 0 })).length !== 0) {
      throw new Error('The board exercise requires a disposable workspace with zero deals');
    }

    for (let index = 0; index < count; index += 1) {
      const number = String(index).padStart(4, '0');
      const longTitle = index > 0 && index % 11 === 0
        ? ' with a deliberately long title to exercise variable-height cards and scrolling'
        : '';
      await invoke('create_deal', {
        title: `Pipeline QA ${number}${longTitle}`,
        value: index + 1,
        currency: 'USD',
        stage: 'Lead',
        probability: 25,
      });
    }

    const firstPage = await invoke('list_deals', { limit: 500, offset: 0 });
    const secondPage = await invoke('list_deals', { limit: 500, offset: 500 });
    const summary = await invoke('get_pipeline_summary');
    const single = [...firstPage, ...secondPage].find((deal) => deal.title === 'Pipeline QA 0000');
    return {
      pageLengths: [firstPage.length, secondPage.length],
      distinctIds: new Set([...firstPage, ...secondPage].map((deal) => deal.id)).size,
      lead: summary.find((stage) => stage.stage === 'Lead'),
      first: firstPage[0],
      last: secondPage[0],
      single,
    };
  }, dealCount);
}

async function measureScroll(list) {
  return list.evaluate(async (scroller) => {
    const frame = () => new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)));
    const samples = [];
    let maxMounted = 0;
    for (const fraction of [0, 0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25, 0]) {
      const started = performance.now();
      scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * fraction;
      await frame();
      const cards = [...scroller.querySelectorAll('.deal-card')];
      maxMounted = Math.max(maxMounted, cards.length);
      samples.push(performance.now() - started);
    }
    return { maxMounted, longestScrollSampleMs: Math.round(Math.max(...samples)) };
  });
}

export async function runBoard(page) {
  const checks = [];
  const pass = (message) => {
    checks.push(message);
    console.log(`BOARD PASS ${message}`);
  };
  const fixture = await seedBoard(page);
  expect(fixture.pageLengths).toEqual([500, 1]);
  expect(fixture.distinctIds).toBe(dealCount);
  expect(fixture.lead).toMatchObject({ count: 501, total_value: 125751 });
  expect(fixture.single).toMatchObject({ value: 1, currency: 'USD' });
  pass('Native IPC seeded 501 unique USD deals across 500- and 1-row pages; Lead total USD 125,751');

  const nav = (path) => page.locator(`.sidebar-nav a[href="#${path}"]`);
  const lead = page.getByTestId('pipeline-column-lead');
  const list = lead.getByTestId('virtual-list');
  const search = page.getByRole('searchbox', { name: 'Search deals…' });
  const card = (title) => list.locator('.deal-card').filter({ hasText: title });
  const first = card(fixture.first.title);
  const last = card(fixture.last.title);
  const single = card(fixture.single.title);
  const drawer = (title) => page.getByRole('dialog', { name: title, exact: true });
  const totals = async (count, value) => {
    await expect(lead.locator('.col-count')).toHaveText(String(count), { timeout: 20_000 });
    await expect(lead.locator('.col-total-values')).toHaveText(value);
  };
  const openBoard = async () => {
    const started = performance.now();
    await nav('/pipeline').click();
    await totals(501, '$125,751');
    await expect(first).toBeVisible();
    return Math.round(performance.now() - started);
  };

  // Reload the native app view so its startup queries see the newly seeded database.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await nav('/activities').click();
  const initialMs = await openBoard();
  await list.scrollIntoViewIfNeeded();
  const scroll = await measureScroll(list);
  expect(scroll.maxMounted).toBeGreaterThan(0);
  expect(scroll.maxMounted).toBeLessThan(60);
  pass(`Initial board navigation to totals and first card ${initialMs} ms; virtual scroll mounted at most ${scroll.maxMounted} cards, longest sample ${scroll.longestScrollSampleMs} ms`);

  await list.focus();
  await page.keyboard.press('End');
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await expect(last.locator('xpath=ancestor::*[@role="listitem"][1]')).toHaveAttribute('aria-posinset', '501');
  await page.keyboard.press('Enter');
  await expect(drawer(fixture.last.title)).toBeVisible();
  await expect(drawer(fixture.last.title).getByRole('button', { name: 'Open deal' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(drawer(fixture.last.title)).toBeHidden();
  await expect(last).toBeFocused();
  await page.keyboard.press('Home');
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();
  pass('End and Home reached card positions 501 and 1; Enter opened the final drawer and Escape returned focus');

  await page.keyboard.press('End');
  await expect(last).toBeFocused();
  await search.fill('Pipeline QA 00');
  await totals(100, '$5,050');
  await search.fill(fixture.single.title);
  await totals(1, '$1');
  await expect(single).toBeInViewport();
  await single.click();
  const singleDrawer = drawer(fixture.single.title);
  const heading = page.getByRole('heading', { name: fixture.single.title, level: 1, exact: true });
  await expect(singleDrawer).toBeVisible();
  await singleDrawer.getByRole('button', { name: 'Open deal' }).click();
  await expect(heading).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/deals/${fixture.single.id}$`));
  pass('Filtering produced 100 deals at USD 5,050 and one deal at USD 1; the single card opened its detail');

  await page.goBack({ waitUntil: 'commit', timeout: 10_000 });
  await expect(singleDrawer).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/pipeline/${fixture.single.id}$`));
  await page.goBack({ waitUntil: 'commit', timeout: 10_000 });
  await expect(singleDrawer).toBeHidden();
  await expect(page).toHaveURL(/#\/pipeline$/);
  await page.goForward({ waitUntil: 'commit', timeout: 10_000 });
  await expect(singleDrawer).toBeVisible();
  await page.goForward({ waitUntil: 'commit', timeout: 10_000 });
  await expect(heading).toBeVisible();
  await page.getByRole('button', { name: 'Back to pipeline' }).click();
  await expect(page).toHaveURL(/#\/pipeline$/);
  await search.fill('');
  await totals(501, '$125,751');
  pass('WebView history moved Back and Forward through board, drawer and detail; the app Back control restored the board');

  const warmMs = [];
  for (let run = 0; run < 2; run += 1) {
    await nav('/activities').click();
    warmMs.push(await openBoard());
  }
  pass(`Warm board navigation to totals and first card ${warmMs[0]} ms and ${warmMs[1]} ms`);

  await nav('/settings').click();
  await page.getByRole('radio', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('radio', { name: /العربية/ }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.setViewportSize({ width: 800, height: 520 });
  await nav('/pipeline').click();
  await expect(lead.locator('.col-count')).toHaveText('501', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  const board = page.locator('.kanban-board');
  await expect.poll(() => board.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeGreaterThan(0);
  const stageButton = (stage) => page.getByTestId(`pipeline-column-${stage}`).locator('.btn-add-deal');
  await stageButton('lead').focus();
  for (const stage of ['qualified', 'proposal', 'negotiation', 'closedWon', 'closedLost']) {
    await page.keyboard.press('ArrowLeft');
    await expect(stageButton(stage)).toBeFocused();
    await expect(stageButton(stage)).toBeInViewport({ ratio: 0.95 });
  }
  await page.keyboard.press('ArrowRight');
  await expect(stageButton('closedWon')).toBeFocused();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(drawer(fixture.first.title)).toBeVisible();
  await expect.poll(async () => (await drawer(fixture.first.title).boundingBox())?.x ?? 800).toBeLessThan(2);
  await expect(page.locator('.drawer-backdrop')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.65)');
  await page.keyboard.press('Escape');
  await expect(first).toBeFocused();
  pass('Arabic dark board at 800 × 520 scrolled within the page; RTL arrows crossed all stages and the left-side drawer returned focus');

  return checks;
}
