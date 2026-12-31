<script lang="ts">
  import { tick } from 'svelte';
  import {
    currencyDigits,
    decimalSeparator,
    formatQuoteMoney,
    formatQuoteTax,
    getDealQuote,
    MAX_QUANTITY_MILLIS,
    MAX_QUOTE_LINES,
    MAX_TAX_BASIS_POINTS,
    MAX_UNIT_PRICE_MINOR,
    parseScaledDecimal,
    quoteTotals,
    saveDealQuote,
    type Quote,
    type QuoteDraft,
  } from '$lib/api/quotes';
  import { getLocale, t } from '$lib/i18n';
  import { localDayKey } from '$lib/utils/activityDue';
  import Modal from './Modal.svelte';
  import QuoteDocument from './QuoteDocument.svelte';

  interface EditableLine {
    id: number;
    description: string;
    quantity: string;
    unitPrice: string;
  }

  type QuoteForm = Omit<QuoteDraft, 'taxBasisPoints' | 'lines' | 'validUntil'> & {
    taxRate: string;
    validUntil: string;
    lines: EditableLine[];
  };

  const { dealId, dealName, dealCurrency, suggestedCustomer }: {
    dealId: string;
    dealName: string;
    dealCurrency: string;
    suggestedCustomer: string;
  } = $props();

  let quote = $state<Quote | null>(null);
  let form = $state<QuoteForm | null>(null);
  let loading = $state(true);
  let loadFailed = $state(false);
  let saving = $state(false);
  let saved = $state(false);
  let conflict = $state(false);
  let saveError = $state('');
  let previewOpen = $state(false);
  let formElement: HTMLFormElement | undefined = $state();
  let titleField: HTMLInputElement | undefined = $state();
  let editButton: HTMLButtonElement | undefined = $state();
  let previewButton: HTMLButtonElement | undefined = $state();
  let lineId = 0;

  const locale = $derived(getLocale());
  const separator = $derived(decimalSeparator(locale));
  const parsed = $derived(form ? parseFormAmounts(form, separator) : null);
  const liveTotals = $derived(parsed?.draft && quoteTotals(parsed.draft));

  $effect(() => {
    void loadQuote(dealId);
  });

  async function loadQuote(id: string) {
    loading = true;
    loadFailed = false;
    try {
      quote = await getDealQuote(id);
    } catch {
      loadFailed = true;
    } finally {
      loading = false;
    }
  }

  function newLine(): EditableLine {
    return { id: ++lineId, description: '', quantity: '1', unitPrice: '0' };
  }

  function clearSaveStatus() {
    saved = false;
    saveError = '';
    conflict = false;
  }

  async function openEditor() {
    clearSaveStatus();
    const current = quote;
    if (current) {
      const { title, seller, sellerDetails, customer, customerDetails, issuedOn, validUntil,
        currency, taxBasisPoints, terms, lines } = current;
      const digits = currencyDigits(currency);
      form = {
        title, seller, sellerDetails, customer, customerDetails, issuedOn, currency, terms,
        validUntil: validUntil ?? '',
        taxRate: String(taxBasisPoints / 100),
        lines: lines.map((line) => ({
          id: ++lineId,
          description: line.description,
          quantity: String(line.quantityMillis / 1_000),
          unitPrice: (line.unitPriceMinor / 10 ** digits).toFixed(digits),
        })),
      };
    } else {
      form = {
        title: Array.from(dealName).slice(0, 160).join(''),
        seller: '',
        sellerDetails: '',
        customer: Array.from(suggestedCustomer).slice(0, 160).join(''),
        customerDetails: '',
        issuedOn: localDayKey(new Date()),
        validUntil: '',
        currency: dealCurrency,
        taxRate: '0',
        terms: '',
        lines: [newLine()],
      };
    }
    await tick();
    titleField?.focus();
  }

  async function cancelEditor() {
    const reload = conflict;
    clearSaveStatus();
    form = null;
    if (reload) await loadQuote(dealId);
    await tick();
    editButton?.focus();
  }

  async function addLine() {
    if (!form || form.lines.length >= MAX_QUOTE_LINES) return;
    const line = newLine();
    form.lines.push(line);
    await tick();
    formElement?.querySelector<HTMLInputElement>(`[data-line-description="${line.id}"]`)?.focus();
  }

  async function removeLine(id: number) {
    if (!form || form.lines.length < 2) return;
    const index = form.lines.findIndex((line) => line.id === id);
    form.lines.splice(index, 1);
    const focusLine = form.lines[Math.min(index, form.lines.length - 1)];
    await tick();
    formElement?.querySelector<HTMLInputElement>(`[data-line-description="${focusLine.id}"]`)?.focus();
  }

  function parseFormAmounts(value: QuoteForm, decimal: string): { draft: QuoteDraft | null; error: string } {
    const currency = value.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return { draft: null, error: t('quotes.currencyHint') };
    const digits = currencyDigits(currency);
    const lines: QuoteDraft['lines'] = [];
    for (const line of value.lines) {
      const quantityMillis = parseScaledDecimal(line.quantity, 3, MAX_QUANTITY_MILLIS, decimal);
      if (quantityMillis === null || quantityMillis === 0) {
        return { draft: null, error: t('quotes.invalidQuantity') };
      }
      const unitPriceMinor = parseScaledDecimal(line.unitPrice, digits, MAX_UNIT_PRICE_MINOR, decimal);
      if (unitPriceMinor === null) {
        return { draft: null, error: t('quotes.invalidPrice', { digits, currency }) };
      }
      lines.push({ description: line.description, quantityMillis, unitPriceMinor });
    }
    const taxBasisPoints = parseScaledDecimal(value.taxRate, 2, MAX_TAX_BASIS_POINTS, decimal);
    if (taxBasisPoints === null) return { draft: null, error: t('quotes.invalidTax') };

    const { title, seller, sellerDetails, customer, customerDetails, issuedOn, validUntil, terms } = value;
    return {
      draft: {
        title, seller, sellerDetails, customer, customerDetails, issuedOn, currency, taxBasisPoints,
        terms, lines, validUntil: validUntil || null,
      },
      error: '',
    };
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!form || saving || conflict) return;
    saveError = '';
    if (!parsed?.draft) {
      saveError = parsed?.error ?? t('quotes.saveFailed');
      return;
    }
    if (parsed.draft.validUntil && parsed.draft.validUntil < parsed.draft.issuedOn) {
      saveError = t('quotes.invalidDateOrder');
      return;
    }
    if (!liveTotals) {
      saveError = t('quotes.invalidTotal');
      return;
    }

    saving = true;
    try {
      quote = await saveDealQuote(dealId, parsed.draft, quote?.updatedAt ?? null);
      form = null;
      saved = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : error;
      conflict = message === 'quote_conflict';
      saveError = t(conflict ? 'quotes.conflict' : 'quotes.saveFailed');
    } finally {
      saving = false;
    }
    if (saved) {
      await tick();
      previewButton?.focus();
    }
  }

  function mountPrintDocument(node: HTMLDivElement) {
    document.body.appendChild(node);
    document.documentElement.classList.add('quote-print-active');
    document.body.classList.add('quote-print-active');

    return {
      destroy() {
        node.remove();
        document.documentElement.classList.remove('quote-print-active');
        document.body.classList.remove('quote-print-active');
      },
    };
  }
</script>

<section class="card quote-card" aria-labelledby="deal-quote-heading">
  <div class="card-header">
    <h2 class="section-title" id="deal-quote-heading">{t('quotes.title')}</h2>
    {#if !loading && !loadFailed && !form}
      <div class="quote-actions">
        <button class="btn btn-secondary btn-sm" type="button" bind:this={editButton} onclick={openEditor}>
          {t(quote ? 'quotes.edit' : 'quotes.create')}
        </button>
        {#if quote}
          <button class="btn btn-primary btn-sm" type="button" bind:this={previewButton} onclick={() => previewOpen = true}>
            {t('quotes.preview')}
          </button>
        {/if}
      </div>
    {/if}
  </div>

  <div class="card-body">
    {#if loading}
      <p role="status">{t('common.loading')}</p>
    {:else if loadFailed}
      <div class="quote-actions">
        <p role="alert">{t('quotes.loadFailed')}</p>
        <button class="btn btn-secondary btn-sm" type="button" onclick={() => loadQuote(dealId)}>{t('common.retry')}</button>
      </div>
    {:else if form}
      <form class="quote-editor" data-workspace-draft bind:this={formElement} onsubmit={save}>
        <fieldset disabled={saving}>
          <legend class="quote-label">{t('quotes.details')}</legend>
          <div class="quote-fields">
            <label class="field-group">
              <span class="field-label">{t('quotes.documentTitle')}</span>
              <input class="input" bind:this={titleField} bind:value={form.title} dir="auto" maxlength="160" required />
            </label>
            <div class="field-group">
              <label class="field-label" for="quote-currency">{t('quotes.currency')}</label>
              <input class="input currency-code" id="quote-currency" bind:value={form.currency} dir="ltr"
                spellcheck="false" maxlength="3" required aria-describedby="quote-currency-hint" />
              <span class="quote-hint" id="quote-currency-hint">{t('quotes.currencyHint')}</span>
            </div>
            <label class="field-group">
              <span class="field-label">{t('quotes.seller')}</span>
              <input class="input" bind:value={form.seller} maxlength="160" required dir="auto" />
            </label>
            <label class="field-group">
              <span class="field-label">{t('quotes.customer')}</span>
              <input class="input" bind:value={form.customer} maxlength="160" required dir="auto" />
            </label>
            <label class="field-group">
              <span class="field-label">{t('quotes.sellerDetails')}</span>
              <textarea class="input" bind:value={form.sellerDetails} maxlength="500" rows="2" dir="auto"></textarea>
            </label>
            <label class="field-group">
              <span class="field-label">{t('quotes.customerDetails')}</span>
              <textarea class="input" bind:value={form.customerDetails} maxlength="500" rows="2" dir="auto"></textarea>
            </label>
            <label class="field-group">
              <span class="field-label">{t('quotes.issuedOn')}</span>
              <input class="input" type="date" bind:value={form.issuedOn} min="0001-01-01" max="9999-12-31" required />
            </label>
            <label class="field-group">
              <span class="field-label">{t('quotes.validUntil')}</span>
              <input class="input" type="date" bind:value={form.validUntil} min="0001-01-01" max="9999-12-31" />
            </label>
          </div>
        </fieldset>

        <fieldset disabled={saving}>
          <legend class="quote-label">{t('quotes.items')}</legend>
          <div class="line-list">
            {#each form.lines as line, index (line.id)}
              <fieldset class="line-fields">
                <legend>{t('quotes.item', { number: index + 1 })}</legend>
                <div class="line-grid">
                  <label class="field-group description-field">
                    <span class="field-label">{t('quotes.description')}</span>
                    <input class="input" bind:value={line.description} data-line-description={line.id} maxlength="280" dir="auto" required />
                  </label>
                  <label class="field-group">
                    <span class="field-label">{t('quotes.quantity')}</span>
                    <input class="input" bind:value={line.quantity} inputmode="decimal" maxlength="24" required />
                  </label>
                  <label class="field-group">
                    <span class="field-label">{t('quotes.unitPrice')}</span>
                    <input class="input" bind:value={line.unitPrice} inputmode="decimal" maxlength="24" required />
                  </label>
                  <button class="btn btn-secondary btn-sm remove-line" type="button" disabled={form.lines.length === 1}
                    onclick={() => removeLine(line.id)} aria-label={t('quotes.removeItem', { number: index + 1 })}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M4 4l8 8m0-8-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                    </svg>
                  </button>
                </div>
              </fieldset>
            {/each}
          </div>
          <div class="quote-actions add-line">
            <button class="btn btn-secondary btn-sm" type="button" onclick={addLine} disabled={form.lines.length >= MAX_QUOTE_LINES}>
              {t('quotes.addItem')}
            </button>
          </div>
        </fieldset>

        <div class="quote-fields">
          <label class="field-group">
            <span class="field-label">{t('quotes.terms')}</span>
            <textarea class="input" bind:value={form.terms} maxlength="2000" rows="3" dir="auto" disabled={saving}></textarea>
          </label>
          <div class="calculation">
            <label class="field-group">
              <span class="field-label">{t('quotes.taxRate')}</span>
              <input class="input" bind:value={form.taxRate} inputmode="decimal" maxlength="24" required disabled={saving} />
            </label>
            {#if parsed?.draft && liveTotals}
              {@const { currency, taxBasisPoints } = parsed.draft}
              <dl class="editor-totals" data-testid="quote-live-totals">
                <div><dt>{t('quotes.subtotal')}</dt><dd><bdi>{formatQuoteMoney(liveTotals.subtotalMinor, currency, locale)}</bdi></dd></div>
                <div><dt>{t('quotes.tax', { rate: formatQuoteTax(taxBasisPoints, locale) })}</dt><dd><bdi>{formatQuoteMoney(liveTotals.taxMinor, currency, locale)}</bdi></dd></div>
                <div><dt>{t('quotes.total')}</dt><dd><strong><bdi>{formatQuoteMoney(liveTotals.totalMinor, currency, locale)}</bdi></strong></dd></div>
              </dl>
            {/if}
          </div>
        </div>

        {#if saveError}<p class="quote-error" role="alert">{saveError}</p>{/if}
        <div class="quote-actions">
          <button class="btn btn-primary btn-sm" type="submit" disabled={saving || conflict}>
            {t(saving ? 'common.loading' : 'quotes.save')}
          </button>
          <button class="btn btn-secondary btn-sm" type="button" disabled={saving} onclick={cancelEditor}>
            {t(conflict ? 'quotes.reload' : 'common.cancel')}
          </button>
        </div>
      </form>
    {:else if quote}
      <div class="quote-summary">
        <div>
          <strong dir="auto">{quote.title}</strong>
          <p dir="auto">{quote.customer}</p>
        </div>
        <strong><bdi>{formatQuoteMoney(quote.totals.totalMinor, quote.currency, locale)}</bdi></strong>
      </div>
      {#if saved}<p class="quote-hint" role="status">{t('quotes.saved')}</p>{/if}
    {:else}
      <p class="quote-hint">{t('quotes.empty')}</p>
    {/if}
  </div>
</section>

{#if previewOpen && quote}
  {@const printableQuote = quote}
  <Modal open={true} title={t('quotes.preview')} size="xl" onclose={() => previewOpen = false}>
    {#snippet body()}
      <QuoteDocument quote={printableQuote} />
    {/snippet}
    {#snippet footer()}
      <span class="quote-hint print-hint">{t('quotes.printHelp')}</span>
      <button class="btn btn-primary btn-sm" type="button" onclick={() => window.print()}>{t('quotes.print')}</button>
    {/snippet}
  </Modal>

  <div class="quote-print-portal" use:mountPrintDocument>
    <QuoteDocument quote={printableQuote} />
  </div>
{/if}

<style>
  .quote-card > .card-header,
  .quote-actions,
  .quote-summary {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }

  .quote-card > .card-header,
  .quote-summary {
    justify-content: space-between;
  }

  .quote-summary p,
  .editor-totals dd {
    margin: 0;
  }

  .quote-hint,
  .quote-summary p {
    color: var(--text-secondary);
    font-size: 0.88em;
  }

  .quote-editor,
  .line-list,
  .calculation {
    display: grid;
    gap: 12px;
    min-inline-size: 0;
  }

  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    min-inline-size: 0;
  }

  .quote-label {
    color: var(--text-primary);
    font-weight: 650;
    margin-block-end: 8px;
  }

  .quote-fields,
  .line-grid {
    display: grid;
    gap: 10px 16px;
  }

  .quote-fields {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .line-grid {
    grid-template-columns: minmax(0, 3fr) repeat(2, minmax(0, 1fr)) auto;
    align-items: end;
    gap: 8px;
  }

  .line-fields {
    border: 1px solid var(--border-default);
    border-radius: var(--border-radius-md);
    padding: 6px 12px 12px;
  }

  .line-fields legend {
    color: var(--text-secondary);
    padding-inline: 5px;
  }

  .add-line {
    margin-block-start: 10px;
  }

  .remove-line {
    min-block-size: 36px;
  }

  .currency-code {
    text-transform: uppercase;
  }

  .editor-totals {
    display: grid;
    gap: 5px;
    margin: 0;
  }

  .editor-totals > div {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    justify-content: space-between;
  }

  .editor-totals > div:last-child {
    border-block-start: 1px solid var(--border-default);
    padding-block-start: 5px;
  }

  .quote-error {
    color: var(--color-danger);
  }

  .print-hint {
    margin-inline-end: auto;
  }

  .quote-print-portal {
    display: none;
  }

  @media (max-width: 720px) {
    .line-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr)) auto;
    }

    .description-field {
      grid-column: 1 / -1;
    }
  }

  @media (max-width: 530px) {
    .quote-fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media print {
    @page quoteDocument {
      margin: 14mm;
    }

    :global(html.quote-print-active),
    :global(body.quote-print-active) {
      color-scheme: light !important;
      width: auto !important;
      height: auto !important;
      min-height: 0 !important;
      overflow: visible !important;
      margin: 0 !important;
      padding: 0 !important;
      background: white !important;
    }

    :global(body.quote-print-active > :not(.quote-print-portal)) {
      display: none !important;
    }

    .quote-print-portal {
      display: block;
      page: quoteDocument;
    }
  }
</style>
