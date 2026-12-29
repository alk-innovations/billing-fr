import { describe, expect, it } from 'vitest';
import {
  BILLING_FR_ERROR_CODES,
  BillingFRError,
  isBillingFRError,
} from '../../../src/core/errors.ts';

describe('BillingFRError', () => {
  it('carries a code, a remediation and non-sensitive details', () => {
    const cause = new Error('socket closed');
    const error = new BillingFRError('PROVIDER_NETWORK_ERROR', 'Network failure.', {
      cause,
      remediation: 'Retry later.',
      retryable: true,
      details: { attempt: 2 },
    });
    expect(error).toMatchObject({
      name: 'BillingFRError',
      code: 'PROVIDER_NETWORK_ERROR',
      remediation: 'Retry later.',
      retryable: true,
      details: { attempt: 2 },
      cause,
    });
  });

  it('is not retryable by default', () => {
    expect(new BillingFRError('INVALID_DATE', 'x').retryable).toBe(false);
  });

  it('is recognized without relying on class identity', () => {
    const foreign = Object.assign(new Error('x'), {
      name: 'BillingFRError',
      code: 'INVALID_DATE',
    });
    expect(isBillingFRError(foreign)).toBe(true);
    expect(isBillingFRError(new Error('x'))).toBe(false);
    expect(isBillingFRError({ code: 'INVALID_DATE' })).toBe(false);
  });

  it('has no duplicate code', () => {
    expect(new Set(BILLING_FR_ERROR_CODES).size).toBe(BILLING_FR_ERROR_CODES.length);
  });
});
