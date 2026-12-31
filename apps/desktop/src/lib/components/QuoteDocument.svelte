<script lang="ts">
  import {
    formatQuoteMoney,
    formatQuoteTax,
    type Quote,
  } from '$lib/api/quotes';
  import { getLocale, t } from '$lib/i18n';
  import { formatDate } from '$lib/utils/formatters';

  const { quote }: { quote: Quote } = $props();
  const locale = $derived(getLocale());
  const quantityFormat = $derived(new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }));
  const taxRate = $derived(formatQuoteTax(quote.taxBasisPoints, locale));

  function money(amount: number): string {
    return formatQuoteMoney(amount, quote.currency, locale);
  }
</script>

<article class="quote-document" aria-label={t('quotes.title')}>
  <header class="masthead">
    <div>
      <p class="document-kind">{t('quotes.title')}</p>
      <h2 dir="auto">{quote.title}</h2>
    </div>
    <dl class="document-dates">
      <div>
        <dt>{t('quotes.issuedOn')}</dt>
        <dd><time datetime={quote.issuedOn}>{formatDate(quote.issuedOn, 'MMM D, YYYY', locale)}</time></dd>
      </div>
      {#if quote.validUntil}
        <div>
          <dt>{t('quotes.validUntil')}</dt>
          <dd><time datetime={quote.validUntil}>{formatDate(quote.validUntil, 'MMM D, YYYY', locale)}</time></dd>
        </div>
      {/if}
    </dl>
  </header>

  <dl class="parties">
    <div>
      <dt>{t('quotes.seller')}</dt>
      <dd class="party-name" dir="auto">{quote.seller}</dd>
      {#if quote.sellerDetails}<dd class="party-details" dir="auto">{quote.sellerDetails}</dd>{/if}
    </div>
    <div>
      <dt>{t('quotes.customer')}</dt>
      <dd class="party-name" dir="auto">{quote.customer}</dd>
      {#if quote.customerDetails}<dd class="party-details" dir="auto">{quote.customerDetails}</dd>{/if}
    </div>
  </dl>

  <table aria-label={t('quotes.items')}>
    <thead>
      <tr>
        <th scope="col">{t('quotes.description')}</th>
        <th class="amount" scope="col">{t('quotes.quantity')}</th>
        <th class="amount" scope="col">{t('quotes.unitPrice')}</th>
        <th class="amount" scope="col">{t('quotes.lineTotal')}</th>
      </tr>
    </thead>
    <tbody>
      {#each quote.lines as line, index (index)}
        <tr>
          <td><bdi>{line.description}</bdi></td>
          <td class="amount"><bdi>{quantityFormat.format(line.quantityMillis / 1_000)}</bdi></td>
          <td class="amount"><bdi>{money(line.unitPriceMinor)}</bdi></td>
          <td class="amount"><bdi>{money(quote.totals.lineTotalsMinor[index])}</bdi></td>
        </tr>
      {/each}
    </tbody>
  </table>

  <dl class="document-totals">
    <div><dt>{t('quotes.subtotal')}</dt><dd><bdi>{money(quote.totals.subtotalMinor)}</bdi></dd></div>
    <div><dt>{t('quotes.tax', { rate: taxRate })}</dt><dd><bdi>{money(quote.totals.taxMinor)}</bdi></dd></div>
    <div class="grand-total">
      <dt>{t('quotes.total')}</dt><dd><bdi>{money(quote.totals.totalMinor)}</bdi></dd>
    </div>
  </dl>

  {#if quote.terms}
    <section class="terms">
      <h3>{t('quotes.terms')}</h3>
      <p dir="auto">{quote.terms}</p>
    </section>
  {/if}
</article>

<style>
  .quote-document {
    --ink: #172826;
    --muted: #415653;
    --rule: #a7bbb6;
    --accent: #14594f;
    background: white;
    color: var(--ink);
    box-sizing: border-box;
    font: 400 14px/1.5 system-ui, sans-serif;
    min-inline-size: 0;
    padding: clamp(12px, 4vw, 36px);
    overflow-wrap: anywhere;
  }

  .masthead {
    border-block-start: 4px solid var(--accent);
    padding-block: 22px 18px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(9ch, max-content);
    gap: 16px;
  }

  .document-kind {
    margin: 0 0 5px;
    color: var(--accent);
    font-size: 0.94em;
    font-weight: 750;
  }

  h2 {
    margin: 0;
    color: var(--ink);
    font-size: 2em;
    font-weight: 700;
    line-height: 1.15;
  }

  dd,
  dl {
    margin: 0;
  }

  .document-dates {
    display: grid;
    align-content: start;
    gap: 8px;
  }

  dt {
    color: var(--muted);
    font-size: 0.87em;
    font-weight: 650;
  }

  .parties {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
    border-block: 1px solid var(--rule);
    padding-block: 16px;
    margin-block-end: 22px;
  }

  .party-name {
    font-size: 1.1em;
    font-weight: 680;
    margin-block-start: 2px;
  }

  .party-name,
  .party-details,
  h2,
  .terms p {
    text-align: start;
  }

  .party-details,
  .terms p {
    white-space: pre-wrap;
  }

  table {
    border-collapse: collapse;
    width: 100%;
    font-size: 0.93em;
  }

  th,
  td {
    border-block-end: 1px solid var(--rule);
    padding: 8px 5px;
    text-align: start;
    vertical-align: top;
  }

  th {
    color: var(--accent);
    border-block-end: 2px solid var(--accent);
  }

  th:first-child {
    width: 45%;
  }

  .amount {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }

  .amount bdi {
    white-space: nowrap;
  }

  .document-totals {
    display: grid;
    gap: 6px;
    max-inline-size: min(100%, 30ch);
    margin-block: 20px;
    margin-inline-start: auto;
  }

  .document-totals > div {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 4px 12px;
  }

  .document-totals dd {
    font-variant-numeric: tabular-nums;
  }

  .grand-total {
    border-block-start: 2px solid var(--accent);
    margin-block-start: 3px;
    padding-block-start: 7px;
    color: var(--accent);
    font-size: 1.25em;
    font-weight: 750;
  }

  .grand-total dt {
    color: inherit;
    font-size: inherit;
    font-weight: inherit;
  }

  .terms {
    margin-block-start: 20px;
    border-block-start: 1px solid var(--rule);
    padding-block-start: 12px;
  }

  .terms h3 {
    margin: 0 0 4px;
    font-size: 1em;
    color: var(--accent);
  }

  .terms p {
    margin: 0;
  }

  @media screen and (max-width: 520px) {
    .masthead {
      grid-template-columns: 1fr;
    }

    .document-dates {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 20px;
    }

    .amount bdi {
      white-space: normal;
    }
  }

  @media print {
    .quote-document {
      padding: 0;
      font-size: 10.5pt;
    }

    .masthead,
    .parties,
    .document-totals,
    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    thead {
      display: table-header-group;
    }

    .terms h3 {
      break-after: avoid;
    }
  }
</style>
