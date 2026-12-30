import { type MinorUnits, taxInInclusiveAmount, taxOnExclusiveAmount } from '../core/money.ts';
import type { DeterminedTaxDecision } from './decision.ts';

/** Whether a price contains the VAT (`inclusive`) or the VAT is added to it (`exclusive`). */
export type TaxBehavior = 'inclusive' | 'exclusive';

/** A price split into its parts, in the smallest unit of its currency. */
export interface PriceAmounts {
  readonly excludingVat: MinorUnits;
  readonly vat: MinorUnits;
  /** What the customer pays. */
  readonly includingVat: MinorUnits;
}

/**
 * What a customer pays for a price, once the VAT is decided. For a page of prices, or a summary
 * before the payment.
 *
 * Stripe rounds the VAT of a whole invoice its own way: with several lines, take the amounts of
 * Stripe. When no VAT is charged, a price that contains it stays the same for the customer.
 *
 * @param amount - Price in the smallest unit of the currency: `2000` for EUR 20.
 *
 * @example
 * ```ts
 * if (decision.status === 'determined') {
 *   const { vat, includingVat } = priceAmounts(2000, 'exclusive', decision);
 * }
 * ```
 */
export function priceAmounts(
  amount: MinorUnits,
  taxBehavior: TaxBehavior,
  decision: Pick<DeterminedTaxDecision, 'rate'>,
): PriceAmounts {
  const rate = decision.rate ?? 0;
  if (taxBehavior === 'inclusive') {
    const vat = taxInInclusiveAmount(amount, rate);
    return { excludingVat: amount - vat, vat, includingVat: amount };
  }
  const vat = taxOnExclusiveAmount(amount, rate);
  return { excludingVat: amount, vat, includingVat: amount + vat };
}
