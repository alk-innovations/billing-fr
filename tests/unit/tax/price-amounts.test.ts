import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { priceAmounts } from '../../../src/tax/index.ts';

describe('priceAmounts', () => {
  it.each([
    ['exclusive', 20, { excludingVat: 1990, vat: 398, includingVat: 2388 }],
    ['exclusive', 8.5, { excludingVat: 1990, vat: 169, includingVat: 2159 }],
    ['inclusive', 20, { excludingVat: 1658, vat: 332, includingVat: 1990 }],
    ['inclusive', 8.5, { excludingVat: 1834, vat: 156, includingVat: 1990 }],
    // Reverse charge, or outside the scope: the price stays the same.
    ['exclusive', 0, { excludingVat: 1990, vat: 0, includingVat: 1990 }],
    ['inclusive', null, { excludingVat: 1990, vat: 0, includingVat: 1990 }],
  ] as const)('splits an %s price at %s%%', (behavior, rate, expected) => {
    expect(priceAmounts(1990, behavior, { rate })).toEqual(expected);
  });

  it('always adds up', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1e12 }),
        fc.constantFrom('inclusive' as const, 'exclusive' as const),
        fc.constantFrom(2.1, 8.5, 20, 25.5),
        (amount, behavior, rate) => {
          const { excludingVat, vat, includingVat } = priceAmounts(amount, behavior, { rate });
          expect(excludingVat + vat).toBe(includingVat);
          expect(behavior === 'inclusive' ? includingVat : excludingVat).toBe(amount);
        },
      ),
    );
  });
});
