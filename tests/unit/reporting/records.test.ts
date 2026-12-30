import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type ElectronicInvoice,
  loadStripePayments,
  mapStripeDocument,
  type StripePaymentsClient,
  toReportedPayment,
} from '../../../src/invoicing/index.ts';
import {
  reverseRecord,
  toReportedTransaction,
  totalPaymentsByDay,
  totalTransactionsByDay,
} from '../../../src/reporting/index.ts';
import {
  at,
  creditNoteDocument,
  invoiceDocument,
  options,
  taxRate,
} from '../../support/stripe-documents.ts';

function consumerInvoice(
  document: Parameters<typeof mapStripeDocument>[0] = invoiceDocument(),
): ElectronicInvoice {
  const result = mapStripeDocument(document, { ...options, scope: 'B2C', buyer: {} });
  if (result.status !== 'valid') throw new Error(JSON.stringify(result.issues));
  return result.invoice;
}

const mixed = consumerInvoice(
  invoiceDocument([{ amount: 10000 }, { amount: 1000, rate: taxRate(5.5) }]),
);

describe('toReportedTransaction', () => {
  it('keeps the amounts and nothing about the customer', () => {
    const transaction = toReportedTransaction(mixed, 'TPS1');
    expect(transaction).toEqual({
      id: 'own:test:in_1',
      livemode: false,
      date: '2026-12-29',
      category: 'TPS1',
      currency: 'EUR',
      vatDueOn: 'receipt',
      excludingVat: 11000,
      vat: 2055,
      breakdown: [
        { rate: '20', taxableAmount: 10000, taxAmount: 2000 },
        { rate: '5.5', taxableAmount: 1000, taxAmount: 55 },
      ],
    });
  });

  it('reports a credit note with negative amounts', () => {
    const credit = toReportedTransaction(consumerInvoice(creditNoteDocument()), 'TPS1');
    expect(credit).toMatchObject({
      id: 'own:test:cn_1',
      excludingVat: -500,
      vat: -100,
      breakdown: [{ rate: '20', taxableAmount: -500, taxAmount: -100 }],
    });
  });

  it('recognizes French VAT even when it rounds or adds up to nothing', () => {
    const tiny = consumerInvoice(invoiceDocument([{ amount: 2 }]));
    const swapped = consumerInvoice(invoiceDocument([{ amount: 2000 }, { amount: -2000 }]));
    for (const invoice of [tiny, swapped]) {
      expect(toReportedTransaction(invoice, 'TPS1')).toMatchObject({ category: 'TPS1', vat: 0 });
      expect(() => toReportedTransaction(invoice, 'TNT1')).toThrow();
    }
  });

  it('refuses a category that does not fit the VAT', () => {
    expect(() => toReportedTransaction(mixed, 'TNT1')).toThrowError(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    );
  });
});

describe('toReportedPayment', () => {
  const pay = (amount: number) =>
    toReportedPayment(mixed, { id: 'inpay_1', date: '2026-12-30', amount });

  it('splits a payment over the rates', () => {
    expect(pay(13055)).toEqual({
      id: 'own:test:inpay_1',
      livemode: false,
      date: '2026-12-30',
      currency: 'EUR',
      breakdown: [
        { rate: '20', amount: 12000 },
        { rate: '5.5', amount: 1055 },
      ],
      reason: null,
    });
  });

  it('refuses another currency', () => {
    const dollars = { ...mixed, currency: 'USD' };
    const payment = { id: 'inpay_1', date: '2026-12-30', amount: 1000 };
    const refused = expect.objectContaining({ code: 'UNSUPPORTED_CURRENCY' });
    expect(() => toReportedPayment(dollars, payment)).toThrow(refused);
    expect(() => toReportedTransaction(dollars, 'TPS1')).toThrow(refused);
  });

  it('gives a reason for money that was given back', () => {
    expect(pay(-13055).reason).toBe('Remboursement');
    const failed = { id: 'du_1', date: '2026-12-30', amount: -13055, reason: 'Impayé' };
    expect(toReportedPayment(mixed, failed).reason).toBe('Impayé');
  });

  /** A plan change after a move from Réunion to Lyon: the credit keeps the old rate. */
  const withCredit = consumerInvoice(
    invoiceDocument([{ amount: 5000 }, { amount: -1000, rate: taxRate(8.5) }]),
  );

  it('splits the payment of an invoice that has a credit at another rate', () => {
    const paid = { id: 'inpay_1', date: '2026-12-30', amount: 4915 };
    expect(toReportedPayment(withCredit, paid)).toMatchObject({
      breakdown: [
        { rate: '20', amount: 6000 },
        { rate: '8.5', amount: -1085 },
      ],
      // The administration wants a reason for every negative amount.
      reason: 'Crédit déduit sur la facture',
    });
    expect(toReportedPayment(withCredit, { ...paid, amount: -4915 }).reason).toBe('Remboursement');
  });

  it.each([
    ['two rates', mixed, 13055],
    ['a credit at another rate', withCredit, 4915],
  ])('never loses a cent on an invoice with %s', async (_name, invoice, total) => {
    await fc.assert(
      fc.property(fc.integer({ min: -total, max: total }), (amount) => {
        const { breakdown } = toReportedPayment(invoice, {
          id: 'inpay_1',
          date: '2026-12-30',
          amount,
        });
        expect(breakdown.reduce((sum, item) => sum + item.amount, 0)).toBe(amount);
      }),
    );
  });

  it('adds up to the invoice at each rate, whatever the payments', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 200_000 }), { minLength: 1, maxLength: 4 }),
        fc.array(fc.integer({ min: 1, max: 100 }), { maxLength: 11 }),
        (taxable, percentages) => {
          const vatBreakdown = taxable.map((taxableAmount, index) => ({
            ...(mixed.vatBreakdown[0] as (typeof mixed.vatBreakdown)[number]),
            rate: ['20', '10', '5.5', '2.1'][index] ?? '20',
            taxableAmount,
            taxAmount: Math.round(taxableAmount / 5),
          }));
          const billed = vatBreakdown.map((line) => line.taxableAmount + line.taxAmount);
          const total = billed.reduce((sum, amount) => sum + amount, 0);
          const received = new Map<string, number>();
          let previousAmount = 0;
          const pay = (amount: number) => {
            if (amount === 0) return;
            const input = { id: 'inpay_1', date: '2026-12-30', amount, previousAmount } as const;
            const payment = toReportedPayment({ ...mixed, vatBreakdown }, input);
            expect(payment.breakdown.reduce((sum, line) => sum + line.amount, 0)).toBe(amount);
            const isNegative = payment.breakdown.some((line) => line.amount < 0);
            expect(payment.reason).toBe(isNegative ? 'Arrondi' : null);
            for (const { rate, amount: share } of payment.breakdown) {
              received.set(rate, (received.get(rate) ?? 0) + share);
            }
            previousAmount += amount;
          };
          for (const percentage of percentages) {
            pay(Math.floor(((total - previousAmount) * percentage) / 100));
          }
          pay(total - previousAmount);
          expect(vatBreakdown.map(({ rate }) => received.get(rate))).toEqual(billed);
        },
      ),
    );
  });

  it('cancels a payment to the cent, from what was received until then', () => {
    const payment = { id: 'inpay_2', date: '2026-12-30', amount: 3333, previousAmount: 3334 };
    const cancellation = { id: 'x', date: '2026-12-30', amount: -3333, previousAmount: 6667 };
    const [paid, back] = [payment, cancellation].map((item) => toReportedPayment(mixed, item));
    expect(back?.breakdown).toEqual(
      paid?.breakdown.map(({ rate, amount }) => ({ rate, amount: -amount })),
    );
  });
});

describe('daily totals', () => {
  const sale = (id: string, date: string, amount = 1000) => ({
    ...toReportedTransaction(consumerInvoice(invoiceDocument([{ amount }])), 'TPS1'),
    id,
    date,
  });

  it('adds up sales by day, category and rate', () => {
    const reduced = {
      ...toReportedTransaction(mixed, 'TPS1'),
      id: 'mixed',
      date: '2027-09-02',
    };
    const totals = totalTransactionsByDay([
      sale('b', '2027-09-02'),
      sale('a', '2027-09-01'),
      sale('c', '2027-09-02', 500),
      reduced,
      sale('b', '2027-09-02'),
    ]);
    expect(totals).toMatchObject([
      { date: '2027-09-01', count: 1, excludingVat: 1000, vat: 200 },
      {
        date: '2027-09-02',
        count: 3,
        excludingVat: 12500,
        vat: 2355,
        breakdown: [
          { rate: '5.5', taxableAmount: 1000, taxAmount: 55 },
          { rate: '20', taxableAmount: 11500, taxAmount: 2300 },
        ],
      },
    ]);
  });

  it('refuses two contents for one identifier, and a mix of modes', () => {
    const both = [sale('a', '2027-09-01'), sale('a', '2027-09-02')];
    expect(() => totalTransactionsByDay(both)).toThrowError(
      expect.objectContaining({ code: 'INVALID_ARGUMENT', details: { id: 'a' } }),
    );
    const live = { ...sale('b', '2027-09-01'), livemode: true };
    expect(() => totalTransactionsByDay([sale('a', '2027-09-01'), live])).toThrowError(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    );
  });

  it('adds up payments and refunds by day', () => {
    const pay = (id: string, date: string, amount: number) =>
      toReportedPayment(mixed, { id, date, amount });
    const totals = totalPaymentsByDay([
      pay('re_1', '2027-09-02', -13055),
      pay('inpay_1', '2027-09-01', 13055),
      pay('inpay_2', '2027-09-02', 13055),
    ]);
    expect(totals).toEqual([
      {
        date: '2027-09-01',
        currency: 'EUR',
        breakdown: [
          { rate: '5.5', amount: 1055 },
          { rate: '20', amount: 12000 },
        ],
      },
      {
        date: '2027-09-02',
        currency: 'EUR',
        breakdown: [
          { rate: '5.5', amount: 0 },
          { rate: '20', amount: 0 },
        ],
      },
    ]);
  });

  it('cancels out a record with its reversal', () => {
    const wrong = sale('a', '2027-09-01');
    const reversal = reverseRecord(wrong, 'a-reversal');
    expect(reversal).toMatchObject({ id: 'a-reversal', date: '2027-09-01', excludingVat: -1000 });
    expect(totalTransactionsByDay([wrong, reversal])).toMatchObject([
      { excludingVat: 0, vat: 0, breakdown: [{ rate: '20', taxableAmount: 0, taxAmount: 0 }] },
    ]);
    const payment = toReportedPayment(mixed, { id: 'inpay_1', date: '2027-09-01', amount: 13055 });
    expect(reverseRecord(payment, 'x')).toMatchObject({ id: 'x', reason: 'Annulation' });
  });
});

describe('loadStripePayments', () => {
  async function* iterate<Item>(items: readonly Item[]) {
    yield* items;
  }
  const paid = (id: string, date: string, amount: number, payment: object) => ({
    id,
    amount_paid: amount,
    status_transitions: { paid_at: at(date) },
    payment,
  });

  it('reads payments and successful refunds', async () => {
    const requests: unknown[] = [];
    const stripe: StripePaymentsClient = {
      invoicePayments: {
        list: (...args) => {
          requests.push(args);
          if (args[0].payment) return iterate([]);
          return iterate([
            paid('inpay_2', '2027-09-05', 1400, { charge: 'ch_1' }),
            paid('inpay_1', '2027-09-01', 1000, { payment_intent: { id: 'pi_1' } }),
            paid('inpay_3', '2027-09-06', 100, {}),
            { ...paid('inpay_4', '2027-09-06', 0, {}), amount_paid: null },
          ]);
        },
      },
      refunds: {
        list: (...args) => {
          requests.push(args);
          return args[0].payment_intent
            ? iterate([
                { id: 're_1', amount: 300, created: at('2027-09-03'), status: 'succeeded' },
                { id: 're_2', amount: 700, created: at('2027-09-04'), status: 'failed' },
              ])
            : iterate([]);
        },
      },
    };
    const payments = await loadStripePayments(stripe, 'in_1', { stripeAccount: 'acct_1' });
    expect(
      payments.map((item) => [item.type, item.id, item.date, item.previousAmount, item.amount]),
    ).toEqual([
      ['payment', 'inpay_1', '2027-09-01', 0, 1000],
      ['refund', 're_1', '2027-09-03', 0, -300],
      ['payment', 'inpay_2', '2027-09-05', 1000, 1400],
      ['payment', 'inpay_3', '2027-09-06', 2400, 100],
    ]);
    const account = { stripeAccount: 'acct_1' };
    expect(requests).toEqual([
      [{ invoice: 'in_1', status: 'paid', limit: 100 }, account],
      [{ payment_intent: 'pi_1', limit: 100 }, account],
      [
        {
          payment: { type: 'payment_intent', payment_intent: 'pi_1' },
          status: 'paid',
          limit: 100,
        },
        account,
      ],
      [{ charge: 'ch_1', limit: 100 }, account],
    ]);
  });

  it('gives back the same cents at each rate when a whole payment is refunded', async () => {
    const payments = [
      paid('inpay_1', '2027-09-01', 4351, { payment_intent: 'pi_1' }),
      paid('inpay_2', '2027-09-02', 4351, { payment_intent: 'pi_2' }),
    ];
    const refund = { id: 're_2', amount: 4351, created: at('2027-09-03'), status: 'succeeded' };
    const stripe: StripePaymentsClient = {
      invoicePayments: { list: ({ payment }) => iterate(payment ? payments.slice(1) : payments) },
      refunds: { list: (params) => iterate(params.payment_intent === 'pi_2' ? [refund] : []) },
    };
    const [, second, back] = (await loadStripePayments(stripe, 'in_1')).map(
      (item) => toReportedPayment(mixed, item).breakdown,
    );
    expect(second).toHaveLength(2);
    expect(back).toEqual(second?.map(({ rate, amount }) => ({ rate, amount: -amount })));
  });

  it('counts the refund of a payment of several invoices once', async () => {
    const intent = { payment_intent: 'pi_1' };
    const all = {
      in_1: paid('inpay_9', '2027-09-01', 1000, intent),
      in_2: paid('inpay_1', '2027-09-02', 2000, intent),
      in_3: paid('inpay_2', '2027-09-02', 3000, intent),
    };
    const stripe: StripePaymentsClient = {
      invoicePayments: {
        list: ({ invoice }) =>
          iterate(invoice ? [all[invoice as keyof typeof all]] : Object.values(all)),
      },
      refunds: {
        list: () =>
          iterate([{ id: 're_1', amount: 500, created: at('2027-09-03'), status: 'succeeded' }]),
      },
    };
    const refunds = async (invoiceId: string) =>
      (await loadStripePayments(stripe, invoiceId)).filter(({ type }) => type === 'refund').length;
    expect([await refunds('in_1'), await refunds('in_2'), await refunds('in_3')]).toEqual([
      1, 0, 0,
    ]);
  });
});
