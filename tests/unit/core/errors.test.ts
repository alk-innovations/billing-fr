import { describe, expect, it } from 'vitest';
import {
  isStripeFranceError,
  STRIPE_FRANCE_ERROR_CODES,
  StripeFranceError,
} from '../../../src/core/errors.ts';

describe('StripeFranceError', () => {
  it('carries a code, a remediation and non-sensitive details', () => {
    const cause = new Error('socket closed');
    const error = new StripeFranceError('PROVIDER_NETWORK_ERROR', 'Network failure.', {
      cause,
      remediation: 'Retry later.',
      retryable: true,
      details: { attempt: 2 },
    });
    expect(error).toMatchObject({
      name: 'StripeFranceError',
      code: 'PROVIDER_NETWORK_ERROR',
      remediation: 'Retry later.',
      retryable: true,
      details: { attempt: 2 },
      cause,
    });
  });

  it('is not retryable by default', () => {
    expect(new StripeFranceError('INVALID_DATE', 'x').retryable).toBe(false);
  });

  it('is recognized without relying on class identity', () => {
    const foreign = Object.assign(new Error('x'), {
      name: 'StripeFranceError',
      code: 'INVALID_DATE',
    });
    expect(isStripeFranceError(foreign)).toBe(true);
    expect(isStripeFranceError(new Error('x'))).toBe(false);
    expect(isStripeFranceError({ code: 'INVALID_DATE' })).toBe(false);
  });

  it('has no duplicate code', () => {
    expect(new Set(STRIPE_FRANCE_ERROR_CODES).size).toBe(STRIPE_FRANCE_ERROR_CODES.length);
  });
});
