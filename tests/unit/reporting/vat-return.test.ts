import {
  euConsumerTurnover,
  totalVatReturn,
  type VatDueOptions,
  type VatSale,
  type VatSalePart,
  vatEntriesOf,
} from '@alk-innovations/billing-fr/reporting';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const receipt: VatDueOptions = {
  vatDueOn: 'receipt',
  euConsumerSales: { taxedIn: 'customer_country', collectedThrough: 'union_oss' },
};
const debit: VatDueOptions = { ...receipt, vatDueOn: 'debit' };

const part = (change: Partial<VatSalePart> = {}): VatSalePart => ({
  treatment: 'taxable',
  jurisdiction: 'FR',
  customerTerritory: 'FR',
  rate: '20',
  taxableAmount: 10_000,
  taxAmount: 2_000,
  suppliedOn: '2026-11-30',
  ...change,
});
const german = (change: Partial<VatSalePart> = {}) =>
  part({ jurisdiction: 'DE', customerTerritory: 'DE', rate: '19', taxAmount: 1_900, ...change });
const belgianBusiness = (change: Partial<VatSalePart> = {}) =>
  part({
    treatment: 'reverse_charge',
    jurisdiction: null,
    customerTerritory: 'BE',
    rate: '0',
    taxAmount: 0,
    ...change,
  });
const sale = (parts: VatSalePart[], change: Partial<VatSale> = {}): VatSale => ({
  id: 'in_1',
  livemode: false,
  issuedOn: '2026-11-01',
  currency: 'EUR',
  parts,
  ...change,
});
const dates = (entries: readonly { date: string; taxAmount: number }[]) =>
  entries.map(({ date, taxAmount }) => [date, taxAmount]);
const year = { start: '2026-01-01', end: '2026-12-31' };

describe('vatEntriesOf', () => {
  it('counts French VAT when money is received, in proportion', () => {
    const money = [
      { date: '2026-12-02', amount: 9_000 },
      { date: '2026-11-05', amount: 3_000 },
    ];
    const entries = vatEntriesOf(sale([part()]), money, receipt);
    expect(dates(entries)).toEqual([
      ['2026-11-05', 500],
      ['2026-12-02', 1_500],
    ]);
    expect(entries.map(({ taxableAmount }) => taxableAmount)).toEqual([2_500, 7_500]);
  });

  it('gives every cent to the right rate when an invoice is paid in several times', () => {
    const cent = { taxableAmount: 1, taxAmount: 0 };
    const parts = [part(cent), part({ ...cent, jurisdiction: 'GP', rate: '8.5' })];
    const money = [
      { date: '2026-11-05', amount: 1 },
      { date: '2026-11-06', amount: 1 },
    ];
    const entries = vatEntriesOf(sale(parts), money, receipt);
    expect(entries.map(({ rate, taxableAmount }) => [rate, taxableAmount])).toEqual([
      ['20', 1],
      ['8.5', 1],
    ]);
  });

  it('counts nothing for an unpaid invoice', () => {
    expect(vatEntriesOf(sale([part()]), [], receipt)).toEqual([]);
  });

  it('counts the whole invoice on its date for a seller who opted for it', () => {
    const money = [{ date: '2026-12-02', amount: 12_000 }];
    expect(dates(vatEntriesOf(sale([part()]), money, debit))).toEqual([['2026-11-01', 2_000]]);
  });

  it('takes back what is refunded, and says what it corrects', () => {
    const money = [
      { date: '2026-11-05', amount: 12_000 },
      { date: '2027-01-08', amount: -6_000 },
    ];
    const [, refund] = vatEntriesOf(sale([part()]), money, receipt);
    expect(refund).toMatchObject({
      date: '2027-01-08',
      corrects: '2026-11-05',
      taxableAmount: -5_000,
      taxAmount: -1_000,
    });
  });

  it.each([
    ['paid in advance', [{ date: '2026-11-02', amount: 10_000 }], ['2026-11-02']],
    ['paid later', [{ date: '2026-12-20', amount: 10_000 }], ['2026-11-30']],
    ['never paid', [], ['2026-11-30']],
    ['paid in part', [{ date: '2026-11-02', amount: 4_000 }], ['2026-11-02', '2026-11-30']],
  ])('counts a reverse charge that is %s with the service', (_name, money, expected) => {
    const entries = vatEntriesOf(sale([belgianBusiness()]), money, receipt);
    expect(entries.map(({ date }) => date)).toEqual(expected);
    expect(entries.reduce((sum, { taxableAmount }) => sum + taxableAmount, 0)).toBe(10_000);
  });

  it.each([
    ['2026-12-31', []],
    ['2027-01-01', [['2027-01-01', 1_900]]],
  ])(
    'counts an unpaid One Stop Shop sale supplied on %s as the law of that day says',
    (suppliedOn, expected) => {
      expect(dates(vatEntriesOf(sale([german({ suppliedOn })]), [], receipt))).toEqual(expected);
    },
  );

  it('counts a One Stop Shop sale of 2027 when it is paid in advance', () => {
    const money = [{ date: '2026-12-31', amount: 11_900 }];
    const entries = vatEntriesOf(sale([german({ suppliedOn: '2027-01-30' })]), money, receipt);
    expect(dates(entries)).toEqual([['2026-12-31', 1_900]]);
  });

  it('counts an invoice that a credit covers entirely', () => {
    const parts = [
      part(),
      part({ jurisdiction: 'GP', rate: '8.5', taxableAmount: -11_060, taxAmount: -940 }),
    ];
    expect(dates(vatEntriesOf(sale(parts), [], receipt))).toEqual([
      ['2026-11-01', 2_000],
      ['2026-11-01', -940],
    ]);
  });

  it('counts a credit note on its date, unless only money counts', () => {
    const credit = sale([part({ taxableAmount: -10_000, taxAmount: -2_000 })], {
      issuedOn: '2026-12-15',
      corrects: '2026-11-01',
    });
    expect(vatEntriesOf(credit, [], receipt)).toEqual([]);
    expect(vatEntriesOf(credit, [], debit)).toMatchObject([
      { date: '2026-12-15', corrects: '2026-11-01', taxAmount: -2_000 },
    ]);
  });

  it('refuses what it cannot date or declare', () => {
    const credit = sale([part({ taxableAmount: -100, taxAmount: -20 })]);
    const invalid = { code: 'INVALID_ARGUMENT' };
    const thrown = (run: () => unknown) => {
      try {
        run();
      } catch (error) {
        return error;
      }
      return undefined;
    };
    expect(thrown(() => vatEntriesOf(credit, [], debit))).toMatchObject(invalid);
    const refund = [{ date: '2026-12-01', amount: -120 }];
    const complete = { ...credit, corrects: '2026-11-01' };
    expect(thrown(() => vatEntriesOf(complete, refund, debit))).toMatchObject(invalid);
    const inFrance: VatDueOptions = { vatDueOn: 'debit', euConsumerSales: { taxedIn: 'france' } };
    expect(thrown(() => vatEntriesOf(sale([german()]), [], inFrance))).toMatchObject(invalid);
    const dollars = { ...sale([part()]), currency: 'USD' } as unknown as VatSale;
    expect(thrown(() => vatEntriesOf(dollars, [], debit))).toMatchObject({
      code: 'UNSUPPORTED_CURRENCY',
    });
  });

  it('adds up to the VAT of the invoice, however it is paid', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 1, maxLength: 4 }),
        fc.array(fc.integer({ min: 1, max: 99 }), { maxLength: 5 }),
        (nets, cuts) => {
          const parts = nets.map((taxableAmount, index) => {
            const rate = ['20', '8.5', '5.5', '2.1'][index] ?? '20';
            const taxAmount = Math.round((taxableAmount * Number(rate)) / 100);
            return part({ rate, taxableAmount, taxAmount });
          });
          const total = parts.reduce((sum, p) => sum + p.taxableAmount + p.taxAmount, 0);
          let left = total;
          const money = cuts.map((cut, index) => {
            const amount = Math.floor((left * cut) / 100);
            left -= amount;
            return { date: `2026-11-${10 + index}`, amount };
          });
          const entries = vatEntriesOf(
            sale(parts),
            [...money, { date: '2026-11-20', amount: left }],
            receipt,
          );
          for (const { rate, taxableAmount, taxAmount } of parts) {
            const own = entries.filter((entry) => entry.rate === rate);
            expect(own.reduce((sum, entry) => sum + entry.taxAmount, 0)).toBe(taxAmount);
            expect(own.reduce((sum, entry) => sum + entry.taxableAmount, 0)).toBe(taxableAmount);
          }
        },
      ),
    );
  });

  it('corrects each payment that was given back, the latest first', () => {
    const money = [
      { date: '2026-03-20', amount: 11_900 },
      { date: '2026-04-10', amount: 11_900 },
      { date: '2026-10-05', amount: -14_280 },
      { date: '2026-10-06', amount: -9_520 },
    ];
    const double = german({ taxableAmount: 20_000, taxAmount: 3_800 });
    const entries = vatEntriesOf(sale([double]), money, receipt);
    expect(
      entries.slice(2).map(({ date, corrects, taxAmount }) => [date, corrects, taxAmount]),
    ).toEqual([
      ['2026-10-05', '2026-04-10', -1_900],
      ['2026-10-05', '2026-03-20', -380],
      ['2026-10-06', '2026-03-20', -1_520],
    ]);
  });

  it('corrects the last payment when a refund takes more than a part still holds', () => {
    const [de, fr] = [german(), part({ taxableAmount: 10_000, taxAmount: 2_000 })];
    const money = [
      { date: '2026-11-05', amount: 23_900 },
      { date: '2026-12-05', amount: -10_000 },
      { date: '2027-02-05', amount: -11_900, credits: [de] },
    ];
    const entries = vatEntriesOf(sale([de, fr]), money, receipt);
    const back = entries.filter(({ taxableAmount }) => taxableAmount < 0);
    expect(back.length).toBeGreaterThan(2);
    expect(new Set(back.map(({ corrects }) => corrects))).toEqual(new Set(['2026-11-05']));
  });

  it('adds up to what is left, for any payments and refunds', async () => {
    const amount = fc.integer({ min: 1, max: 100_000 });
    const rates = ['20', '10', '5.5', '2.1'];
    await fc.assert(
      fc.property(
        fc.array(amount, { minLength: 1, maxLength: 4 }),
        fc.array(fc.tuple(fc.integer({ min: 1, max: 100 }), fc.boolean(), fc.nat(3)), {
          maxLength: 8,
        }),
        (nets, steps) => {
          const parts = nets.map((taxableAmount, index) => {
            const rate = rates[index] ?? '20';
            return part({
              rate,
              taxableAmount,
              taxAmount: Math.round((taxableAmount * Number(rate)) / 100),
            });
          });
          const total = parts.reduce((sum, p) => sum + p.taxableAmount + p.taxAmount, 0);
          let held = 0;
          let paid = 0;
          const money = steps.flatMap(([share, isRefund, index], day) => {
            const date = `2026-0${day + 1}-15` as const;
            if (!isRefund) {
              const more = Math.floor(((total - paid) * share) / 100);
              paid += more;
              held += more;
              return { date, amount: more };
            }
            const back = Math.floor((held * share) / 100);
            held -= back;
            const credit = parts[index];
            return { date, amount: -back, ...(credit && { credits: [credit] }) };
          });
          // Everything that is left goes back at the end.
          const entries = vatEntriesOf(sale(parts), money, receipt);
          const sumOf = (items: typeof entries) =>
            items.reduce((sum, e) => sum + e.taxableAmount + e.taxAmount, 0);
          expect(sumOf(entries)).toBe(held);
          const last = { date: '2026-12-31', amount: -held } as const;
          const empty = vatEntriesOf(sale(parts), [...money, last], receipt);
          expect(sumOf(empty)).toBe(0);
          if (steps.every(([, isRefund]) => !isRefund) && paid === total) {
            expect(entries.reduce((sum, e) => sum + e.taxAmount, 0)).toBe(
              parts.reduce((sum, p) => sum + p.taxAmount, 0),
            );
          }
        },
      ),
    );
  });
});

describe('totalVatReturn', () => {
  it('refuses a period that ends before it starts', () => {
    expect(() => totalVatReturn([], { start: '2026-12-31', end: '2026-01-01' })).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    );
  });

  const entriesOf = (parts: VatSalePart[], change: Partial<VatSale> = {}) =>
    vatEntriesOf(sale(parts, change), [], debit);

  it('fills in the lines of the French return in whole euros', () => {
    const entries = [
      ...entriesOf([part({ taxableAmount: 10_050, taxAmount: 2_010 })]),
      ...entriesOf([part({ customerTerritory: 'MC' })], { id: 'in_2' }),
      ...entriesOf(
        [part({ jurisdiction: 'RE', customerTerritory: 'RE', rate: '8.5', taxAmount: 850 })],
        { id: 'in_3' },
      ),
      ...entriesOf([belgianBusiness()], { id: 'in_4' }),
      ...entriesOf([german()], { id: 'in_5' }),
      ...entriesOf([part({ taxableAmount: -1_000, taxAmount: -200 })], {
        id: 'cn_1',
        corrects: '2026-10-01',
      }),
    ];
    const box = (
      line: string,
      code: string,
      taxableEuros: number | null,
      taxEuros: number | null,
    ) => ({
      line,
      code,
      taxableEuros,
      taxEuros,
    });
    expect(totalVatReturn(entries, year).frenchReturn).toEqual([
      box('A1', '0979', 301, null),
      box('B5', '0036', 10, null),
      box('E2', '0033', 200, null),
      box('08', '0207', 201, 40),
      box('10', '0201', 100, 9),
      box('18', '0038', null, 20),
      box('21', '0059', null, 2),
    ]);
  });

  it('keeps a rate without a line apart, instead of guessing', () => {
    const { frenchReturn, withoutLine } = totalVatReturn(
      entriesOf([
        part({ rate: '19.6', taxAmount: 1_960 }),
        part({ jurisdiction: 'GF', rate: '20' }),
      ]),
      year,
    );
    expect(frenchReturn).toEqual([]);
    expect(withoutLine.map(({ rate }) => rate).sort()).toEqual(['19.6', '20']);
  });

  it('deducts a credited line from its own invoice', () => {
    const unused = part({ taxableAmount: -4_000, taxAmount: -800, suppliedOn: '2026-11-15' });
    const [total] = totalVatReturn(entriesOf([part(), unused]), year).totals;
    expect(total).toMatchObject({ taxableAmount: 6_000, taxAmount: 1_200, correctedTaxAmount: 0 });
  });

  it('leaves out what is due in another period', () => {
    const october = { start: '2026-10-01', end: '2026-10-31' };
    expect(totalVatReturn(entriesOf([part()]), october)).toEqual({
      totals: [],
      frenchReturn: [],
      withoutLine: [],
      oneStopShop: { sales: [], corrections: [] },
    });
  });

  it('totals the One Stop Shop by member state and rate, and corrects earlier quarters apart', () => {
    const credit = { taxableAmount: -1_000, taxAmount: -190 };
    const entries = [
      ...entriesOf([german()]),
      ...entriesOf([german({ jurisdiction: 'AT', customerTerritory: 'AT', rate: '20' })], {
        id: 'in_2',
      }),
      ...entriesOf([german(credit)], { id: 'cn_1', corrects: '2026-10-05' }),
      ...entriesOf([german(credit)], { id: 'cn_2', corrects: '2026-09-30' }),
    ];
    const quarter = { start: '2026-10-01', end: '2026-12-31' };
    expect(totalVatReturn(entries, quarter).oneStopShop).toEqual({
      sales: [
        { memberState: 'AT', rate: '20', taxableAmount: 10_000, taxAmount: 1_900 },
        { memberState: 'DE', rate: '19', taxableAmount: 9_000, taxAmount: 1_710 },
      ],
      corrections: [{ memberState: 'DE', quarter: '2026-Q3', taxAmount: -190 }],
    });
  });

  it('refuses to mix the live mode and a test mode', () => {
    const entries = [...entriesOf([part()]), ...entriesOf([part()], { livemode: true })];
    expect(() => totalVatReturn(entries, year)).toThrow('live mode');
  });
});

describe('euConsumerTurnover', () => {
  it('counts consumers of the other member states only, wherever they are taxed', () => {
    const entries = [
      german(),
      part({ customerTerritory: 'DE', taxableAmount: 5_000, taxAmount: 1_000 }),
      belgianBusiness(),
      part(),
    ].flatMap((item, index) => vatEntriesOf(sale([item], { id: `in_${index}` }), [], debit));
    expect(euConsumerTurnover(entries, year)).toBe(15_000);
    expect(euConsumerTurnover(entries, { start: '2027-01-01', end: '2027-12-31' })).toBe(0);
  });
});
