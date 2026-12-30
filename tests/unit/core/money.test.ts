import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  allocateAmount,
  assertMinorUnits,
  currencyExponent,
  formatAmount,
  normalizeCurrency,
  parseAmount,
  sumAmounts,
  taxInInclusiveAmount,
  taxOnExclusiveAmount,
} from '../../../src/core/money.ts';

const amount = fc.integer({ min: -1_000_000_000, max: 1_000_000_000 });
const positiveAmount = fc.integer({ min: 0, max: 1_000_000_000 });
const rate = fc.constantFrom('0', '2.1', '5.5', '8.5', '10', '20', '25.5', '27');

describe('currencies', () => {
  it.each([
    ['eur', 2],
    ['USD', 2],
    ['jpy', 0],
    ['tnd', 3],
    ['isk', 2],
    ['ugx', 2],
  ])('gives %s an exponent of %i', (currency, exponent) => {
    expect(currencyExponent(currency)).toBe(exponent);
  });

  it('refuses a malformed currency code', () => {
    expect(() => normalizeCurrency('euro')).toThrowError(
      expect.objectContaining({ code: 'UNSUPPORTED_CURRENCY' }),
    );
  });

  it.each([
    [1250, 'eur', '12.50'],
    [-5, 'eur', '-0.05'],
    [0, 'eur', '0.00'],
    [500, 'jpy', '500'],
    [1234, 'tnd', '1.234'],
  ])('formats %i %s as %s', (value, currency, text) => {
    expect(formatAmount(value, currency)).toBe(text);
    expect(parseAmount(text, currency)).toBe(value);
  });

  it('parses an amount with fewer or redundant decimals', () => {
    expect(parseAmount('12', 'eur')).toBe(1200);
    expect(parseAmount('12.5000', 'eur')).toBe(1250);
  });

  it('refuses to drop decimals silently', () => {
    expect(() => parseAmount('12.505', 'eur')).toThrowError(
      expect.objectContaining({ code: 'INVALID_AMOUNT' }),
    );
  });
});

describe('minor units', () => {
  it.each([12.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])('refuses %s', (value) => {
    expect(() => assertMinorUnits(value)).toThrowError(
      expect.objectContaining({ code: 'INVALID_AMOUNT' }),
    );
  });

  it('normalizes negative zero', () => {
    expect(Object.is(assertMinorUnits(-0), 0)).toBe(true);
  });

  it('adds amounts exactly, or fails when the total is not representable', () => {
    expect(sumAmounts([10, 20, -5])).toBe(25);
    expect(() => sumAmounts([Number.MAX_SAFE_INTEGER, 1])).toThrow();
  });
});

describe('tax arithmetic', () => {
  it.each([
    [1000, '20', 200],
    [1000, '8.5', 85],
    [333, '20', 67],
    [-333, '20', -67],
    // 5 x 10 % = 0.5: half goes away from zero.
    [5, '10', 1],
    [-5, '10', -1],
    // 1.15 x 100 is not exact in floating point.
    [115, '100', 115],
  ])('taxes %i at %s %% as %i', (net, percent, tax) => {
    expect(taxOnExclusiveAmount(net, percent)).toBe(tax);
  });

  it.each([
    // Stripe's documented example: 1,050.00 including 10 % contains 95.45.
    [105_000, '10', 9545],
    [12_000, '20', 2000],
    [10_850, '8.5', 850],
    [-12_000, '20', -2000],
  ])('extracts from %i at %s %% a tax of %i', (gross, percent, tax) => {
    expect(taxInInclusiveAmount(gross, percent)).toBe(tax);
  });

  it('is symmetric for charges and refunds', async () => {
    await fc.assert(
      fc.property(amount, rate, (value, percent) => {
        expect(taxOnExclusiveAmount(-value, percent)).toBe(
          assertMinorUnits(-taxOnExclusiveAmount(value, percent)),
        );
        expect(taxInInclusiveAmount(-value, percent)).toBe(
          assertMinorUnits(-taxInInclusiveAmount(value, percent)),
        );
      }),
    );
  });

  it('recovers the net amount of a tax-inclusive price', async () => {
    await fc.assert(
      fc.property(positiveAmount, rate, (net, percent) => {
        const gross = net + taxOnExclusiveAmount(net, percent);
        expect(gross - taxInInclusiveAmount(gross, percent)).toBe(net);
      }),
    );
  });
});

describe('allocateAmount', () => {
  it('gives the remaining units to the largest remainders, then to the first weights', () => {
    expect(allocateAmount(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateAmount(10, [2, 5, 3])).toEqual([2, 5, 3]);
    expect(allocateAmount(100, [1, 2])).toEqual([33, 67]);
    expect(allocateAmount(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
  });

  it('allocates nothing over nothing, but refuses an amount over zero weights', () => {
    expect(allocateAmount(0, [0, 0])).toEqual([0, 0]);
    expect(() => allocateAmount(1, [0, 0])).toThrow();
    expect(() => allocateAmount(1, [-1, 1])).toThrow();
  });

  it('gives negative weights a share of the opposite sign', () => {
    expect(allocateAmount(4915, [6000, -1085])).toEqual([6000, -1085]);
    expect(allocateAmount(-4915, [6000, -1085])).toEqual([-6000, 1085]);
    expect(allocateAmount(100, [-2, -1])).toEqual([67, 33]);
  });

  it('never loses or creates a cent, and stays within one unit of the exact share', async () => {
    await fc.assert(
      fc.property(
        amount,
        fc
          .array(positiveAmount, { minLength: 1, maxLength: 8 })
          .filter((w) => w.some((x) => x > 0)),
        (value, weights) => {
          const parts = allocateAmount(value, weights);
          expect(sumAmounts(parts)).toBe(value);
          const total = sumAmounts(weights);
          for (const [index, part] of parts.entries()) {
            const weight = weights[index] ?? 0;
            const distance = BigInt(part) * BigInt(total) - BigInt(value) * BigInt(weight);
            expect(distance < 0n ? -distance : distance).toBeLessThan(BigInt(total));
          }
        },
      ),
    );
  });
});
