import { expect, loadAppRoot, test } from './tauri-shim';
import { applyCpuProfile, recordSample } from './low-resource';

for (const dealCount of [501, 601]) {
  test(`pipeline renders and navigates ${dealCount} synthetic deals`, async ({ page, assertNoConsoleErrors }) => {
    await applyCpuProfile(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadAppRoot(page, '/?pipeline-seed=1');
    // The shim reads this synthetic workspace when the next document starts.
    await page.evaluate((count) => {
      const deals = Array.from({ length: count }, (_, position) => {
        const index = count - 1 - position;
        const stamp = new Date(Date.UTC(2020, 0, 1, index)).toISOString();
        const suffix = index !== 0 && index % 11 === 0
          ? ' with a deliberately long title to exercise variable-height cards and scrolling'
          : '';
        return {
          id: `synthetic-deal-${index}`,
          title: `Opportunity ${String(index).padStart(4, '0')}${suffix}`,
          value: index + 1,
          currency: 'USD', stage: 'Lead', probability: 25,
          expected_close: null, contact_id: null, organization_id: null,
          notes: '', owner: index % 2 ? 'North' : 'South',
          created_at: stamp, updated_at: stamp,
        };
      });
      localStorage.setItem('900crm.browser-smoke.state', JSON.stringify({
        nextId: count + 1, contacts: [], organizations: [], deals, activities: [], activityLinks: [],
      }));
    }, dealCount);

    const started = performance.now();
    // A changed query forces a new document and shim initialization before the direct route loads.
    await page.goto('/?pipeline-run=1#/pipeline');
    const column = page.getByTestId('pipeline-column-lead');
    await expect(column.locator('.col-count')).toHaveText(String(dealCount));
    const total = (dealCount * (dealCount + 1)) / 2;
    const columnTotal = column.locator('.col-total-values');
    await expect(columnTotal).toHaveText(`$${total.toLocaleString('en-US')}`);
    const list = column.getByTestId('virtual-list');
    const newestName = `Opportunity ${String(dealCount - 1).padStart(4, '0')}`;
    await expect(list.getByText(newestName, { exact: true })).toBeVisible();
    const renderMs = performance.now() - started;
    const initialMounted = await list.locator('.deal-card').count();
    await list.scrollIntoViewIfNeeded();

    // Recalculate the maximum at every step because measured row heights change the spacer.
    const scroll = await list.evaluate(async (element) => {
      const scroller = element as HTMLElement;
      const frameMs: number[] = [];
      let maxMounted = 0;
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      for (let step = 1; step <= 30; step += 1) {
        const start = performance.now();
        scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight) * step / 30;
        await frame();
        frameMs.push(performance.now() - start);
        maxMounted = Math.max(maxMounted, scroller.querySelectorAll('.deal-card').length);
      }
      // Let measurement settle at the changing bottom, without fixed sleeps.
      for (let pass = 0; pass < 6; pass += 1) {
        scroller.scrollTop = scroller.scrollHeight;
        await frame();
        maxMounted = Math.max(maxMounted, scroller.querySelectorAll('.deal-card').length);
      }
      return { finalMax: scroller.scrollHeight - scroller.clientHeight, frameMs, maxMounted };
    });
    expect(scroll.finalMax).toBeGreaterThan(0);
    await expect.poll(() => list.evaluate((element) => {
      const scroller = element as HTMLElement;
      return Math.abs(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
    })).toBeLessThan(2);
    const finalScrollState = await list.evaluate((element) => {
      const scroller = element as HTMLElement;
      return { finalMax: scroller.scrollHeight - scroller.clientHeight, finalScroll: scroller.scrollTop };
    });
    await expect(list.getByText('Opportunity 0000', { exact: true })).toBeVisible();
    expect(initialMounted).toBeLessThan(60);
    expect(scroll.maxMounted).toBeLessThan(60);

    const positions = await list.locator('.deal-card').evaluateAll((cards) => cards.map((card) => {
      const rect = card.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    }));
    for (let index = 1; index < positions.length; index += 1) {
      expect(positions[index].top).toBeGreaterThanOrEqual(positions[index - 1].bottom - 1);
    }

    // Filtering at the bottom must bring its single result into the real scroll viewport.
    const filterStart = performance.now();
    const search = page.getByRole('searchbox', { name: 'Search deals…' });
    await search.fill('Opportunity 0000');
    await expect(column.locator('.col-count')).toHaveText('1');
    await expect(columnTotal).toHaveText('$1');
    const filterMs = performance.now() - filterStart;
    const orderedFrames = [...scroll.frameMs].sort((a, b) => a - b);
    if (process.env.PIPELINE_BENCH === '1') {
      const metrics = {
        scenario: `pipeline-${dealCount}`, dealCount, renderMs, filterMs,
        scrollTotalMs: scroll.frameMs.reduce((sum, value) => sum + value, 0),
        scrollFrameP95Ms: orderedFrames[Math.ceil(orderedFrames.length * 0.95) - 1],
        initialMounted, maxMounted: scroll.maxMounted,
        finalMax: finalScrollState.finalMax, finalScroll: finalScrollState.finalScroll,
      };
      console.log(`PIPELINE_METRICS ${JSON.stringify(metrics)}`);
      await test.info().attach('pipeline-metrics.json', { body: JSON.stringify(metrics), contentType: 'application/json' });
    }
    const oldest = column.getByRole('button', { name: /Opportunity 0000/ });
    await expect(oldest).toBeVisible();
    // A clipped card can have a bounding box and still be unreachable with the pointer.
    const drawer = page.getByRole('dialog', { name: 'Opportunity 0000' });
    await oldest.click({ timeout: 5000 });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(drawer).toBeHidden();
    const visibleWithinList = await oldest.evaluate((element) => {
      const viewport = element.closest('[data-testid="virtual-list"]')!.getBoundingClientRect();
      const card = element.getBoundingClientRect();
      return card.bottom > viewport.top && card.top < viewport.bottom;
    });
    expect(visibleWithinList).toBe(true);
    await expect(oldest.locator('xpath=ancestor::*[@role="listitem"][1]')).toHaveAttribute('aria-setsize', '1');
    await expect(oldest.locator('xpath=ancestor::*[@role="listitem"][1]')).toHaveAttribute('aria-posinset', '1');

    await search.clear();
    await expect(column.locator('.col-count')).toHaveText(String(dealCount));
    const firstKey = performance.now();
    await search.pressSequentially('Opportunity 000');
    const lastKey = performance.now();
    await search.press('0');
    await page.waitForFunction(() => {
      const lead = document.querySelector('[data-testid="pipeline-column-lead"]');
      if (lead?.querySelector('.col-count')?.textContent?.trim() !== '1'
        || lead.querySelector('.col-total-values')?.textContent?.trim() !== '$1') return false;
      const list = lead.querySelector('[data-testid="virtual-list"]');
      const card = list?.querySelector('.deal-card');
      if (!list || !card || card.querySelector('.deal-name')?.textContent?.trim() !== 'Opportunity 0000') return false;
      const viewport = list.getBoundingClientRect();
      const rect = card.getBoundingClientRect();
      return rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom;
    });
    const resultReady = performance.now();
    const wholeQueryMs = resultReady - firstKey;
    const typedFilterMs = resultReady - lastKey;
    await expect(column.locator('.col-count')).toHaveText('1');
    await expect(columnTotal).toHaveText('$1');
    await expect(oldest).toBeVisible();
    await recordSample(page, `pipeline-${dealCount}`, {
      renderMs, filterMs, typedFilterMs, wholeQueryMs, maxMounted: scroll.maxMounted,
      scrollStepP95Ms: orderedFrames[Math.ceil(orderedFrames.length * 0.95) - 1],
      longestStepMs: orderedFrames[orderedFrames.length - 1],
    });

    // Restore the full list and exercise access to unmounted endpoints via keyboard.
    await search.fill('Opportunity 00');
    await expect(column.locator('.col-count')).toHaveText('100');
    await expect(columnTotal).toHaveText('$5,050');
    const longCard = column.getByRole('button', { name: /Opportunity 0099 with a deliberately long title/ });
    const badge = longCard.locator('.deal-guidance');
    await expect(badge).toHaveText('Needs Follow-Up');
    // The full English badge fits on its own row below a wrapped title.
    await expect.poll(() => badge.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const title = element.previousElementSibling!.getBoundingClientRect();
      return rect.top >= title.bottom && rect.height < 2 * parseFloat(getComputedStyle(element).lineHeight);
    })).toBe(true);
    await search.fill('');
    await expect(column.locator('.col-count')).toHaveText(String(dealCount));
    await expect(columnTotal).toHaveText(`$${total.toLocaleString('en-US')}`);
    await list.focus();
    await page.keyboard.press('End');
    await expect(oldest).toBeFocused();
    expect(await oldest.evaluate((element) => {
      const viewport = element.closest('[data-testid="virtual-list"]')!.getBoundingClientRect();
      const card = element.getBoundingClientRect();
      return card.bottom > viewport.top && card.top < viewport.bottom;
    })).toBe(true);
    await expect(oldest.locator('xpath=ancestor::*[@role="listitem"][1]')).toHaveAttribute('aria-setsize', String(dealCount));
    await expect(oldest.locator('xpath=ancestor::*[@role="listitem"][1]')).toHaveAttribute('aria-posinset', String(dealCount));
    await page.keyboard.press('Home');
    const newest = column.getByRole('button', { name: new RegExp(newestName) });
    await expect(newest).toBeFocused();
    await page.keyboard.press('End');
    await expect(oldest).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Open deal' }).click();
    await expect(page).toHaveURL(/#\/deals\/synthetic-deal-0$/);
    await assertNoConsoleErrors();
  });
}
