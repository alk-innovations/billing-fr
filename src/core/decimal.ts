import { StripeFranceError } from './errors.ts';

/**
 * Exact decimal number: `units / 10^scale`. Internal representation, never exported from the
 * package: public APIs use decimal strings and integer minor units.
 */
export interface ExactDecimal {
  readonly units: bigint;
  readonly scale: number;
}

const DECIMAL_PATTERN = /^(-)?(\d+)(?:\.(\d+))?$/;

/**
 * Values Stripe or a caller may use for a decimal: a string, a number, or an object such as
 * `Stripe.Decimal` whose `toString()` is the decimal notation.
 */
export type DecimalInput = string | number | { toString(): string };

/** Parses plain decimal notation. Exponents, separators and signs other than `-` are refused. */
export function parseDecimal(value: DecimalInput): ExactDecimal {
  const text = typeof value === 'string' ? value : value.toString();
  const match = DECIMAL_PATTERN.exec(text);
  if (!match) {
    throw new StripeFranceError('INVALID_AMOUNT', 'Expected a plain decimal number.', {
      remediation: 'Pass a string such as "12.50" or a finite number without exponent.',
    });
  }
  const fraction = match[3] ?? '';
  const magnitude = BigInt(`${match[2]}${fraction}`);
  return { units: match[1] ? -magnitude : magnitude, scale: fraction.length };
}

/** Formats a decimal, trimming trailing zeros down to `minScale` fraction digits. */
export function formatDecimal(value: ExactDecimal, minScale = 0): string {
  const negative = value.units < 0n;
  const digits = (negative ? -value.units : value.units).toString().padStart(value.scale + 1, '0');
  const integer = digits.slice(0, digits.length - value.scale);
  let fraction = digits.slice(digits.length - value.scale);
  while (fraction.length > minScale && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  fraction = fraction.padEnd(minScale, '0');
  const text = fraction === '' ? integer : `${integer}.${fraction}`;
  return negative && value.units !== 0n ? `-${text}` : text;
}

/** `10^exponent` as a bigint. */
export function pow10(exponent: number): bigint {
  return 10n ** BigInt(exponent);
}

/** Divides two integers, rounding half away from zero (commercial rounding). */
export function divideRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new StripeFranceError('INVALID_AMOUNT', 'Division by zero in a monetary calculation.');
  }
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const quotient = (2n * n + d) / (2n * d);
  return negative ? -quotient : quotient;
}

/** Whether two decimals denote the same number, whatever their scales. */
export function decimalEquals(a: ExactDecimal, b: ExactDecimal): boolean {
  return a.units * pow10(b.scale) === b.units * pow10(a.scale);
}

/** Exact product. */
export function multiplyDecimals(a: ExactDecimal, b: ExactDecimal): ExactDecimal {
  return { units: a.units * b.units, scale: a.scale + b.scale };
}
