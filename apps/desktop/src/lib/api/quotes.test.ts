import { describe, expect, it } from 'vitest';
import { currencyDigits, formatQuoteMoney, parseScaledDecimal, quoteTotals } from './quotes';

describe('quote amounts', () => {
  it('parses exact minor units with locale decimals and non-Latin digits', () => {
    expect(parseScaledDecimal('0.29', 2, 1_000)).toBe(29);
    expect(parseScaledDecimal('١٢٫٣٤', 2, 2_000, '٫')).toBe(1_234);
    expect(parseScaledDecimal('১২.৩৪', 2, 2_000, '.')).toBe(1_234);
    expect(parseScaledDecimal('1,234', 3, 2_000, ',')).toBe(1_234);
    expect(parseScaledDecimal('1,234', 3, 2_000)).toBeNull();
    expect(parseScaledDecimal('1.001', 2, 2_000)).toBeNull();
    expect(parseScaledDecimal('100', 2, 9_999)).toBeNull();
    expect(parseScaledDecimal('2e3', 2, 1_000_000)).toBeNull();
    expect(parseScaledDecimal('12.0', 0, 100)).toBeNull();
  });

  it('displays the currency precision for zero-, two- and three-decimal currencies', () => {
    expect(currencyDigits('JPY')).toBe(0);
    expect(currencyDigits('USD')).toBe(2);
    expect(currencyDigits('KWD')).toBe(3);
    expect(formatQuoteMoney(25, 'JPY', 'en').replace(/\s/g, ' ')).toBe('JPY 25');
    expect(formatQuoteMoney(25, 'USD', 'en').replace(/\s/g, ' ')).toBe('USD 0.25');
    expect(formatQuoteMoney(25, 'KWD', 'en').replace(/\s/g, ' ')).toBe('KWD 0.025');
  });

  it('rounds each line before computing tax and rejects oversized totals', () => {
    expect(quoteTotals({
      taxBasisPoints: 2500,
      lines: [
        { description: 'First', quantityMillis: 500, unitPriceMinor: 1 },
        { description: 'Second', quantityMillis: 500, unitPriceMinor: 1 },
      ],
    })).toEqual({
      lineTotalsMinor: [1, 1],
      subtotalMinor: 2,
      taxMinor: 1,
      totalMinor: 3,
    });
    expect(quoteTotals({
      taxBasisPoints: 10_000,
      lines: [{ description: 'Large', quantityMillis: 1_000_000_000, unitPriceMinor: 100_000_000_000 }],
    })).toBeNull();
  });
});
