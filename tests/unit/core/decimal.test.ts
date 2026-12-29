import { Stripe } from 'stripe';
import { describe, expect, it } from 'vitest';
import {
  decimalEquals,
  divideRoundHalfUp,
  formatDecimal,
  multiplyDecimals,
  parseDecimal,
} from '../../../src/core/decimal.ts';

describe('decimals', () => {
  it.each(['0', '12', '12.5', '-0.05', '0.000000000001'])('round-trips %s', (text) => {
    expect(formatDecimal(parseDecimal(text))).toBe(text);
  });

  it('reads numbers and Stripe.Decimal values', () => {
    expect(formatDecimal(parseDecimal(8.5))).toBe('8.5');
    expect(formatDecimal(parseDecimal(Stripe.Decimal.from('0.05')))).toBe('0.05');
  });

  it.each(['', '1e3', '1,5', '+1', '.5', 'NaN', ' 1'])('refuses %j', (text) => {
    expect(() => parseDecimal(text)).toThrowError(
      expect.objectContaining({ code: 'INVALID_AMOUNT' }),
    );
  });

  it('trims zeros down to the requested scale and never prints a negative zero', () => {
    expect(formatDecimal(parseDecimal('1.5000'), 2)).toBe('1.50');
    expect(formatDecimal(parseDecimal('-0.00'), 2)).toBe('0.00');
  });

  it('compares and multiplies exactly', () => {
    expect(decimalEquals(parseDecimal('1.50'), parseDecimal('1.5'))).toBe(true);
    expect(decimalEquals(parseDecimal('1.50'), parseDecimal('1.51'))).toBe(false);
    expect(formatDecimal(multiplyDecimals(parseDecimal('0.1'), parseDecimal('0.2')))).toBe('0.02');
  });

  it('rounds half away from zero and refuses to divide by zero', () => {
    expect(divideRoundHalfUp(5n, 2n)).toBe(3n);
    expect(divideRoundHalfUp(-5n, 2n)).toBe(-3n);
    expect(divideRoundHalfUp(5n, -2n)).toBe(-3n);
    expect(divideRoundHalfUp(7n, 3n)).toBe(2n);
    expect(() => divideRoundHalfUp(1n, 0n)).toThrow();
  });
});
