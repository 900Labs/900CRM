import { invoke } from '@tauri-apps/api/core';

export interface QuoteLine {
  description: string;
  quantityMillis: number;
  unitPriceMinor: number;
}

export interface QuoteDraft {
  title: string;
  seller: string;
  sellerDetails: string;
  customer: string;
  customerDetails: string;
  issuedOn: string;
  validUntil: string | null;
  currency: string;
  taxBasisPoints: number;
  terms: string;
  lines: QuoteLine[];
}

export interface QuoteTotals {
  lineTotalsMinor: number[];
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
}

export interface Quote extends QuoteDraft {
  dealId: string;
  createdAt: string;
  updatedAt: string;
  totals: QuoteTotals;
}

export const MAX_QUOTE_LINES = 100;
export const MAX_QUANTITY_MILLIS = 1_000_000_000;
export const MAX_UNIT_PRICE_MINOR = 100_000_000_000;
export const MAX_TAX_BASIS_POINTS = 10_000;
const MAX_TOTAL_MINOR = 100_000_000_000_000n;

export function getDealQuote(dealId: string): Promise<Quote | null> {
  return invoke('get_deal_quote', { deal_id: dealId });
}

export function saveDealQuote(
  dealId: string,
  draft: QuoteDraft,
  expectedUpdatedAt: string | null,
): Promise<Quote> {
  return invoke('save_deal_quote', {
    deal_id: dealId,
    expected_updated_at: expectedUpdatedAt,
    draft,
  });
}

/** Mirrors the quote service for the editor's live subtotal and total. */
export function quoteTotals(draft: Pick<QuoteDraft, 'lines' | 'taxBasisPoints'>): QuoteTotals | null {
  const lineTotals = draft.lines.map(
    (line) => (BigInt(line.quantityMillis) * BigInt(line.unitPriceMinor) + 500n) / 1_000n,
  );
  const subtotal = lineTotals.reduce((amount, line) => amount + line, 0n);
  const tax = (subtotal * BigInt(draft.taxBasisPoints) + 5_000n) / 10_000n;
  const total = subtotal + tax;
  if (total > MAX_TOTAL_MINOR) return null;
  return {
    lineTotalsMinor: lineTotals.map(Number),
    subtotalMinor: Number(subtotal),
    taxMinor: Number(tax),
    totalMinor: Number(total),
  };
}

export function currencyDigits(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;
}

export function formatQuoteMoney(minor: number, currency: string, locale: string): string {
  const digits = currencyDigits(currency);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(minor / 10 ** digits);
}

export function formatQuoteTax(basisPoints: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 2,
  }).format(basisPoints / 10_000);
}

const UNIT_DIGIT_RANGES = ['٠', '۰', '०', '০'];

function toAsciiDigit(digit: string): string {
  const code = digit.charCodeAt(0);
  for (const firstDigit of UNIT_DIGIT_RANGES) {
    const number = code - firstDigit.charCodeAt(0);
    if (number >= 0 && number <= 9) return String(number);
  }
  return digit;
}

export function decimalSeparator(locale: string): string {
  return new Intl.NumberFormat(locale).formatToParts(1.5)
    .find((part) => part.type === 'decimal')?.value ?? '.';
}

/** Accept fixed decimals without binary float rounding or grouping separators. */
export function parseScaledDecimal(
  value: string,
  digits: number,
  maximum: number,
  separator = '.',
): number | null {
  const normalized = value.trim().replaceAll(separator, '.')
    .replace(/[٠-٩۰-۹०-९০-৯]/g, toAsciiDigit);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  if (fraction.length > digits || (normalized.includes('.') && digits === 0)) return null;
  const scaled = Number((whole || '0') + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(scaled) && scaled <= maximum ? scaled : null;
}
