import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { expect } from '@playwright/test';

const quotes = [
  {
    name: 'short',
    privateDeal: 'Private synthetic deal short WNQ102',
    title: 'Workshop quote',
    customer: 'Customer B',
    terms: 'Delivery on approval.',
    descriptions: ['Shelving installation'],
    totals: { subtotalMinor: 1649, taxMinor: 136, totalMinor: 1785 },
  },
  {
    name: '100-lines',
    privateDeal: 'Private synthetic deal large WNQ103',
    title: 'Warehouse quote',
    customer: 'Harbor Workshop',
    terms: 'Delivery within two weeks of acceptance.',
    descriptions: Array.from({ length: 100 }, (_, index) => {
      const number = String(index + 1).padStart(3, '0');
      return `Project stage ${number} | Shelving and installation for location ${index + 1}`;
    }),
    totals: { subtotalMinor: 164900, taxMinor: 13604, totalMinor: 178504 },
  },
];

const locales = [
  { code: 'en', direction: 'ltr', preview: 'Preview quote', print: 'Print or save PDF' },
  { code: 'ar', direction: 'rtl', preview: 'معاينة عرض السعر', print: 'طباعة أو حفظ بصيغة PDF' },
];

async function seedQuotes(page) {
  return page.evaluate(async (fixtures) => {
    const invoke = globalThis.__TAURI_INTERNALS__?.invoke;
    if (!invoke) throw new Error('Native Tauri bridge unavailable');
    if ((await invoke('list_deals', { limit: 1, offset: 0 })).length !== 0) {
      throw new Error('The printable quotes exercise requires a disposable workspace with zero deals');
    }
    const saved = [];
    for (const fixture of fixtures) {
      const deal = await invoke('create_deal', {
        title: fixture.privateDeal,
        currency: 'USD',
        notes: 'Internal synthetic deal note WNQ104',
      });
      const quote = await invoke('save_deal_quote', {
        deal_id: deal.id,
        expected_updated_at: null,
        draft: {
          title: fixture.title,
          seller: 'Workshop A',
          sellerDetails: '12 Example Lane',
          customer: fixture.customer,
          customerDetails: '34 Example Road',
          issuedOn: '2026-12-14',
          validUntil: '2027-01-15',
          currency: 'USD',
          taxBasisPoints: 825,
          terms: fixture.terms,
          lines: fixture.descriptions.map((description) => ({
            description, quantityMillis: 1500, unitPriceMinor: 1099,
          })),
        },
      });
      saved.push({ id: deal.id, totals: quote.totals });
    }
    return saved;
  }, quotes);
}

async function checkDocument(document, fixture, locale, expected) {
  await expect(document).toBeVisible();
  await expect(document).toHaveCSS('direction', locale.direction);
  await expect(document.locator('h2')).toHaveText(fixture.title);
  await expect(document.locator('.party-name')).toHaveText(['Workshop A', fixture.customer]);
  await expect(document.locator('tbody tr > td:first-child')).toHaveText(fixture.descriptions);
  await expect(document.locator('.document-totals dd bdi')).toHaveText(expected.amounts);
  await expect(document.locator('.document-totals dt').nth(1)).toContainText(expected.taxRate);
  await expect(document.locator('.terms p')).toHaveText(fixture.terms);
  await expect(document).not.toContainText(fixture.privateDeal);
  await expect(document).not.toContainText('Internal synthetic deal note WNQ104');
}

async function exportPdf(page, path, multiPage, printBackground) {
  await page.evaluate(() => globalThis.document.fonts.ready.then(() => undefined));
  let bytes;
  try {
    // Chromium's Page.printToPDF renders the same print-styled WebView without
    // opening the Windows printer dialog or changing the application's print handler.
    bytes = await page.pdf({
      format: 'A4', preferCSSPageSize: true, printBackground, displayHeaderFooter: false,
    });
  } catch (error) {
    throw new Error(`WebView2 CDP Page.printToPDF failed: ${error.message}`, { cause: error });
  }
  const contents = bytes.toString('latin1');
  expect(contents.startsWith('%PDF-')).toBe(true);
  expect(contents.trimEnd().endsWith('%%EOF')).toBe(true);
  await writeFile(path, bytes);
  const pages = [...contents.matchAll(/\/Type\s*\/Page\b/g)].length;
  if (multiPage) expect(pages).toBeGreaterThan(1);
  else expect(pages).toBe(1);
  return { pages, size: bytes.length };
}

export async function runPrint(page) {
  const evidence = process.env.CRM_EVIDENCE_DIR ?? '';
  if (!isAbsolute(evidence)) throw new Error('CRM_EVIDENCE_DIR must be an absolute path');
  const directory = join(evidence, 'quotes');
  await mkdir(directory, { recursive: true });

  const checks = [];
  const failures = [];
  const check = async (label, operation) => {
    try {
      const detail = await operation();
      const evidence = detail ? `${label} (${detail})` : label;
      checks.push(evidence);
      console.log(`QUOTE PASS ${evidence}`);
    } catch (error) {
      failures.push(new Error(`${label}: ${error.message}`, { cause: error }));
      console.error(`QUOTE FAIL ${label}`, error);
    }
  };

  const saved = await seedQuotes(page);
  for (const [index, fixture] of quotes.entries()) {
    await check(`${fixture.name} quote persisted with native 8.25% tax and exact minor-unit totals`, async () => {
      expect(saved[index].totals).toMatchObject(fixture.totals);
      expect(saved[index].totals.lineTotalsMinor).toEqual(fixture.descriptions.map(() => 1649));
    });
  }

  for (const locale of locales) {
    const theme = locale.code === 'ar' ? 'Dark' : 'Light';
    await page.locator('.sidebar-nav a[href="#/settings"]').click();
    await page.getByRole('radio', { name: theme, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.toLowerCase());
    if (locale.code === 'ar') {
      await page.getByRole('radio', { name: /العربية/ }).click();
      await page.setViewportSize({ width: 800, height: 520 });
    }
    await expect(page.locator('html')).toHaveAttribute('lang', locale.code);
    for (const [index, fixture] of quotes.entries()) {
      const label = `${locale.code} ${fixture.name}`;
      const publicPreview = page.getByRole('dialog', { name: locale.preview, exact: true });
      const printPortal = page.locator('body > .quote-print-portal');
      let printReady = false;
      try {
        await check(`${label} screen preview and isolated print media`, async () => {
          const route = `#/deals/${saved[index].id}`;
          await page.evaluate((hash) => { globalThis.location.hash = hash; }, route);
          await expect(page.getByRole('heading', { name: fixture.privateDeal, level: 1, exact: true })).toBeVisible();
          await page.getByRole('button', { name: locale.preview, exact: true }).click();
          const expected = await page.evaluate(({ code, amounts }) => {
            const formatter = new Intl.NumberFormat(code, {
              style: 'currency', currency: 'USD', currencyDisplay: 'code',
              minimumFractionDigits: 2, maximumFractionDigits: 2,
            });
            return {
              amounts: amounts.map((minor) => formatter.format(minor / 100)),
              taxRate: new Intl.NumberFormat(code, { style: 'percent', maximumFractionDigits: 2 }).format(0.0825),
            };
          }, { code: locale.code, amounts: Object.values(fixture.totals) });

          await expect(publicPreview.getByRole('button', { name: locale.print, exact: true })).toBeVisible();
          await checkDocument(publicPreview.locator('.quote-document'), fixture, locale, expected);
          await expect(printPortal).toBeHidden();

          await page.emulateMedia({ media: 'print' });
          await expect(page.locator('.app-shell')).toBeHidden();
          await expect(publicPreview).toBeHidden();
          await checkDocument(printPortal.locator('.quote-document'), fixture, locale, expected);
          printReady = true;
          return `${fixture.descriptions.length} ordered line items, localized tax and total, public fields only`;
        });
        if (printReady) {
          await check(`${label} WebView2 print root colors`, async () => {
            const styles = await page.evaluate(() => {
              const describe = (element) => {
                const style = globalThis.getComputedStyle(element);
                return { colorScheme: style.colorScheme, backgroundColor: style.backgroundColor };
              };
              return { html: describe(globalThis.document.documentElement), body: describe(globalThis.document.body) };
            });
            expect(styles.html).toEqual({ colorScheme: 'light', backgroundColor: 'rgb(255, 255, 255)' });
            expect(styles.body).toEqual({ colorScheme: 'light', backgroundColor: 'rgb(255, 255, 255)' });
            return `theme=${theme.toLowerCase()}, html and body use light color scheme and white background`;
          });
          for (const printBackground of [false, true]) {
            await check(`${label} WebView2 CDP PDF background=${printBackground}`, async () => {
              const filename = `${label.replace(' ', '-')}-bg${Number(printBackground)}.pdf`;
              const pdf = await exportPdf(page, join(directory, filename), fixture.descriptions.length > 1, printBackground);
              return `quotes/${filename}, ${pdf.pages} page(s), ${pdf.size} bytes`;
            });
          }
        }
      } finally {
        await page.emulateMedia({ media: 'screen' });
        if (await publicPreview.isVisible()) {
          await publicPreview.locator('.modal-close').focus();
          await page.keyboard.press('Escape');
          await expect(printPortal).toHaveCount(0);
        }
      }
    }
  }

  if (failures.length) throw new AggregateError(failures, 'One or more installed quote checks failed.');
  return checks;
}
