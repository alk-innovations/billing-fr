import { describe, expect, it } from 'vitest';
import { exceedsEuConsumerThreshold } from '../../../src/tax/index.ts';

describe('exceedsEuConsumerThreshold', () => {
  it('is crossed above EUR 10,000, not at EUR 10,000', () => {
    const turnover = { previousYear: 1_000_000, currentYear: 990_000, sale: 10_000 };
    expect(exceedsEuConsumerThreshold(turnover)).toBe(false);
    expect(exceedsEuConsumerThreshold({ ...turnover, sale: 10_001 })).toBe(true);
    expect(exceedsEuConsumerThreshold({ ...turnover, previousYear: 1_000_001 })).toBe(true);
  });

  it('refuses amounts in euros', () => {
    expect(() =>
      exceedsEuConsumerThreshold({ previousYear: 0, currentYear: 0, sale: 12.5 }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_AMOUNT' }));
  });
});
