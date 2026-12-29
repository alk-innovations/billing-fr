import {
  type DecimalInput,
  divideRoundHalfUp,
  formatDecimal,
  parseDecimal,
  pow10,
} from './decimal.ts';
import { StripeFranceError } from './errors.ts';

/**
 * Amounts are integers in the smallest unit Stripe uses for the currency: cents for EUR, yen for
 * JPY, millimes for TND. They are plain numbers, checked to be safe integers, and every
 * calculation runs on `bigint`.
 */
export type MinorUnits = number;

// https://docs.stripe.com/currencies#zero-decimal
const ZERO_DECIMAL = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

// Amounts in thousandths: https://docs.stripe.com/currencies
const THREE_DECIMAL = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND']);

// https://docs.stripe.com/currencies#special-cases
// Zero-decimal in ISO 4217, but Stripe expresses their amounts with two decimals.
const STRIPE_TWO_DECIMAL_SPECIAL_CASES = new Set(['ISK', 'UGX']);

/** Normalizes a currency code to upper case and checks its shape. */
export function normalizeCurrency(currency: string): string {
  const code = currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new StripeFranceError('UNSUPPORTED_CURRENCY', 'Expected a three-letter currency code.', {
      remediation: 'Pass an ISO 4217 code such as "eur".',
    });
  }
  return code;
}

/**
 * Number of decimals between Stripe's amount for a currency and its major unit.
 *
 * @example
 * ```ts
 * currencyExponent('eur'); // 2
 * currencyExponent('jpy'); // 0
 * currencyExponent('isk'); // 2: Stripe expresses ISK with two decimals
 * ```
 */
export function currencyExponent(currency: string): 0 | 2 | 3 {
  const code = normalizeCurrency(currency);
  if (STRIPE_TWO_DECIMAL_SPECIAL_CASES.has(code)) return 2;
  if (ZERO_DECIMAL.has(code)) return 0;
  if (THREE_DECIMAL.has(code)) return 3;
  return 2;
}

/** Returns the amount unchanged, or throws `INVALID_AMOUNT` if it is not a safe integer. */
export function assertMinorUnits(amount: number): MinorUnits {
  if (!Number.isSafeInteger(amount)) {
    throw new StripeFranceError(
      'INVALID_AMOUNT',
      'Amounts must be integers in the smallest currency unit.',
      { remediation: 'Pass 1250 for EUR 12.50, not 12.5.' },
    );
  }
  // Avoid leaking negative zero into comparisons and serialized output.
  return amount === 0 ? 0 : amount;
}

function toMinorUnits(value: bigint): MinorUnits {
  return assertMinorUnits(Number(value));
}

/** Exact sum of amounts in the same currency. */
export function sumAmounts(amounts: Iterable<MinorUnits>): MinorUnits {
  let total = 0n;
  for (const amount of amounts) total += BigInt(assertMinorUnits(amount));
  return toMinorUnits(total);
}

/**
 * Formats minor units as a decimal string in major units, with the currency's decimals.
 *
 * @example
 * ```ts
 * formatAmount(1250, 'eur'); // "12.50"
 * ```
 */
export function formatAmount(amount: MinorUnits, currency: string): string {
  const scale = currencyExponent(currency);
  return formatDecimal({ units: BigInt(assertMinorUnits(amount)), scale }, scale);
}

/**
 * Parses a decimal string in major units. Throws when it has more decimals than the currency, so
 * that no precision is lost silently.
 */
export function parseAmount(value: DecimalInput, currency: string): MinorUnits {
  const exponent = currencyExponent(currency);
  const { units, scale } = parseDecimal(value);
  if (scale <= exponent) return toMinorUnits(units * pow10(exponent - scale));
  const divisor = pow10(scale - exponent);
  if (units % divisor !== 0n) {
    throw new StripeFranceError('INVALID_AMOUNT', 'Amount has more decimals than its currency.');
  }
  return toMinorUnits(units / divisor);
}

/** Tax on a tax-exclusive amount, rounded half away from zero to the minor unit. */
export function taxOnExclusiveAmount(net: MinorUnits, ratePercent: DecimalInput): MinorUnits {
  const rate = parseDecimal(ratePercent);
  return toMinorUnits(
    divideRoundHalfUp(BigInt(assertMinorUnits(net)) * rate.units, 100n * pow10(rate.scale)),
  );
}

/** Tax contained in a tax-inclusive amount, rounded half away from zero to the minor unit. */
export function taxInInclusiveAmount(gross: MinorUnits, ratePercent: DecimalInput): MinorUnits {
  const rate = parseDecimal(ratePercent);
  const hundred = 100n * pow10(rate.scale);
  return toMinorUnits(
    divideRoundHalfUp(BigInt(assertMinorUnits(gross)) * rate.units, hundred + rate.units),
  );
}

/**
 * Splits an amount over weights so that the parts always add up to the amount (largest remainder
 * method). Used to spread a partial payment or a refund over the VAT rates of an invoice. A negative
 * weight, such as a credit deducted at another rate, gets a share of the opposite sign.
 *
 * @example
 * ```ts
 * allocateAmount(100, [1, 1, 1]); // [34, 33, 33]
 * ```
 */
export function allocateAmount(amount: MinorUnits, weights: readonly MinorUnits[]): MinorUnits[] {
  const total = BigInt(assertMinorUnits(amount));
  const signedWeights = weights.map((weight) => BigInt(assertMinorUnits(weight)));
  const signedSum = signedWeights.reduce((sum, weight) => sum + weight, 0n);
  if (signedSum === 0n) {
    if (total === 0n) return weights.map(() => 0);
    throw new StripeFranceError(
      'INVALID_AMOUNT',
      'Cannot allocate an amount over weights that add up to zero.',
    );
  }
  const direction = signedSum < 0n ? -1n : 1n;
  const weightSum = signedSum * direction;
  const sign = total < 0n ? -1n : 1n;
  const magnitude = total * sign;
  const shares = signedWeights.map((weight, index) => {
    const product = magnitude * weight * direction;
    // Rounded down, also below zero, so that what is left to give is never negative.
    const remainder = ((product % weightSum) + weightSum) % weightSum;
    return { index, value: (product - remainder) / weightSum, remainder };
  });
  let left = magnitude - shares.reduce((sum, share) => sum + share.value, 0n);
  const byRemainder = [...shares].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const share of byRemainder) {
    if (left === 0n) break;
    share.value += 1n;
    left -= 1n;
  }
  return shares.map((share) => toMinorUnits(share.value * sign));
}
