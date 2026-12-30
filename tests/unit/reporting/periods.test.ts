import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { reportingPeriod, type VatRegime } from '../../../src/reporting/index.ts';

const period = (kind: 'transactions' | 'payments', vatRegime: VatRegime, date: string) => {
  const { start, end, dueFrom, dueBy } = reportingPeriod({ kind, vatRegime, date });
  return [start, end, dueFrom, dueBy];
};

describe('reportingPeriod', () => {
  it('splits the month in three for the sales of a monthly regime', () => {
    expect(period('transactions', 'monthly', '2027-09-10')).toEqual([
      '2027-09-01',
      '2027-09-10',
      '2027-09-11',
      '2027-09-20',
    ]);
    expect(period('transactions', 'monthly', '2027-09-11')).toEqual([
      '2027-09-11',
      '2027-09-20',
      '2027-09-21',
      '2027-09-30',
    ]);
    expect(period('transactions', 'monthly', '2027-12-31')).toEqual([
      '2027-12-21',
      '2027-12-31',
      '2028-01-01',
      '2028-01-10',
    ]);
  });

  it('takes whole months for payments, and for a quarterly regime', () => {
    const february = ['2028-02-01', '2028-02-29', '2028-03-01', '2028-03-10'];
    expect(period('payments', 'monthly', '2028-02-14')).toEqual(february);
    expect(period('payments', 'quarterly', '2028-02-14')).toEqual(february);
    expect(period('transactions', 'quarterly', '2028-02-14')).toEqual(february);
  });

  it('gives a simplified regime until the 30th of the next month', () => {
    expect(period('transactions', 'simplified', '2027-09-14')).toEqual([
      '2027-09-01',
      '2027-09-30',
      '2027-10-25',
      '2027-10-30',
    ]);
    expect(period('payments', 'simplified', '2028-01-31')).toEqual([
      '2028-01-01',
      '2028-01-31',
      '2028-02-25',
      '2028-02-29',
    ]);
    expect(period('payments', 'simplified', '2027-12-01')[3]).toBe('2028-01-30');
  });

  it('takes two calendar months under the small business exemption', () => {
    const expected = ['2027-09-01', '2027-10-31', '2027-11-25', '2027-11-30'];
    expect(period('transactions', 'small_business_exemption', '2027-09-14')).toEqual(expected);
    expect(period('payments', 'small_business_exemption', '2027-10-31')).toEqual(expected);
    expect(period('payments', 'small_business_exemption', '2027-12-31')).toEqual([
      '2027-11-01',
      '2027-12-31',
      '2028-01-25',
      '2028-01-30',
    ]);
  });

  it('always contains the date, before a window that follows', async () => {
    await fc.assert(
      fc.property(
        fc.date({
          min: new Date('2026-09-01T00:00:00Z'),
          max: new Date('2040-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.constantFrom('transactions', 'payments'),
        fc.constantFrom<VatRegime>(
          'monthly',
          'quarterly',
          'simplified',
          'small_business_exemption',
        ),
        (instant, kind, vatRegime) => {
          const date = instant.toISOString().slice(0, 10);
          const { start, end, dueFrom, dueBy } = reportingPeriod({ kind, vatRegime, date });
          expect(start <= date && date <= end).toBe(true);
          expect(end < dueFrom && dueFrom < dueBy).toBe(true);
          expect(reportingPeriod({ kind, vatRegime, date: start }).end).toBe(end);
          expect(reportingPeriod({ kind, vatRegime, date: end }).start).toBe(start);
        },
      ),
    );
  });
});
