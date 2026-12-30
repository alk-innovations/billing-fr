import {
  loadStripeVatReturn,
  type StripeListedCreditNoteLike,
  type StripeListedInvoiceLike,
  type StripeListedPaymentLike,
  type StripeListedRefundLike,
  type StripeTaxRateLike,
  type StripeVatReturnClient,
  type StripeVatReturnOptions,
} from '@alk-innovations/billing-fr/stripe';
import { describe, expect, it } from 'vitest';
import { creditNoteDocument, invoiceDocument, taxRate } from '../../support/stripe-documents.ts';

const at = (date: string) => Date.parse(`${date}T12:00:00Z`) / 1000;
const own = (treatment: string, place: string, percentage: number) =>
  taxRate(percentage, {
    id: `txr_${treatment}_${place}_${percentage}`,
    metadata: {
      billing_fr_rate: `v1:${treatment}:${place}:${percentage}:exclusive`,
      billing_fr_treatment: treatment,
    },
  });
const FR = own('taxable', 'FR', 20);
const DE = own('taxable', 'DE', 19);
const REVERSE = own('reverse_charge', '-', 0);

type Lines = NonNullable<Parameters<typeof invoiceDocument>[0]>;

/** An account of Stripe, with lists that filter by date as Stripe does. */
class Account {
  readonly invoices: StripeListedInvoiceLike[] = [];
  readonly notes: StripeListedCreditNoteLike[] = [];
  readonly payments: (StripeListedPaymentLike & { created: number })[] = [];
  readonly refunds: StripeListedRefundLike[] = [];
  readonly rates = new Map<string, StripeTaxRateLike>();
  readonly requests: string[] = [];
  /** Most requests that were waiting for an answer at the same time. */
  busiest = 0;
  #waiting = 0;
  /** Stripe gives the last payment of a page again at the top of the next one. */
  repeatsPayments = false;
  /** Lines that do not fit in the list. */
  readonly longLines = new Set<string>();

  bill(
    id: string,
    date: string,
    lines: Lines,
    change: Partial<StripeListedInvoiceLike> = {},
    paid: readonly (readonly [date: string, amount?: number])[] = [],
  ) {
    const document = invoiceDocument(lines, {
      id,
      effective_at: at(date),
      status_transitions: { finalized_at: at(date), paid_at: null, voided_at: null },
      ...(paid.length > 0 && { status: 'paid' }),
      ...change,
    });
    for (const rate of document.taxRates) this.rates.set(rate.id, rate);
    this.invoices.push({
      ...document.invoice,
      status_transitions: { finalized_at: at(date), paid_at: null, voided_at: null },
      lines: { data: document.lines, has_more: false },
      ...change,
    });
    for (const [index, [day, amount]] of paid.entries()) {
      this.payments.push({
        id: `inpay_${id}_${index}`,
        invoice: id,
        created: at(day),
        amount_paid: amount ?? document.invoice.total,
        status_transitions: { paid_at: at(day) },
        payment: { payment_intent: `pi_${id}` },
      });
    }
    return document.invoice.total;
  }

  credit(
    invoice: string,
    date: string,
    lines: Lines,
    change: Partial<StripeListedCreditNoteLike> = {},
  ) {
    const { creditNote, taxRates } = creditNoteDocument(lines, {
      id: `cn_${invoice}`,
      invoice,
      created: at(date),
    });
    for (const rate of taxRates) this.rates.set(rate.id, rate);
    this.notes.push({ ...creditNote, out_of_band_amount: null, voided_at: null, ...change });
  }

  refund(invoice: string, date: string, amount: number, status = 'succeeded') {
    this.refunds.push({
      id: `re_${invoice}`,
      amount,
      created: at(date),
      status,
      payment_intent: `pi_${invoice}`,
      charge: null,
    });
  }

  async #answer<Item>(item: Item): Promise<Item> {
    this.#waiting += 1;
    this.busiest = Math.max(this.busiest, this.#waiting);
    await new Promise((resolve) => setTimeout(resolve, 1));
    this.#waiting -= 1;
    return item;
  }

  get client(): StripeVatReturnClient {
    const log = (name: string) => this.requests.push(name);
    async function* list<Item>(
      items: readonly Item[],
      created: { gte: number; lt: number } | undefined,
      dateOf: (item: Item) => number,
    ) {
      yield* items.filter(
        (item) => !created || (dateOf(item) >= created.gte && dateOf(item) < created.lt),
      );
    }
    const find = (id: string) => {
      const invoice = this.invoices.find((item) => item.id === id);
      if (!invoice) throw new Error(`No such invoice: ${id}`);
      return invoice;
    };
    return {
      invoices: {
        list: ({ created }) => {
          log('invoices.list');
          const shown = this.invoices.map((invoice) =>
            this.longLines.has(invoice.id ?? '')
              ? { ...invoice, lines: { data: invoice.lines.data.slice(0, 1), has_more: true } }
              : invoice,
          );
          return list(shown, created, ({ effective_at: date }) => date ?? 0);
        },
        retrieve: async (id) => {
          log(`invoices.retrieve ${id}`);
          return this.#answer(find(id));
        },
        listLineItems: (id) => {
          log(`invoices.listLineItems ${id}`);
          return list(find(id).lines.data, undefined, () => 0);
        },
      },
      creditNotes: { list: ({ created }) => list(this.notes, created, (note) => note.created) },
      invoicePayments: {
        list: ({ created, invoice, payment }) =>
          list(
            (this.repeatsPayments
              ? this.payments.flatMap((item) => [item, item])
              : this.payments
            ).filter(
              (item) =>
                (!invoice || item.invoice === invoice) &&
                (!payment || item.payment.payment_intent === payment.payment_intent),
            ),
            created,
            (item) => item.created,
          ),
      },
      refunds: {
        list: ({ created, payment_intent: intent }) =>
          list(
            this.refunds.filter((item) => !intent || item.payment_intent === intent),
            created,
            (refund) => refund.created,
          ),
      },
      taxRates: {
        retrieve: async (id) => {
          log(`taxRates.retrieve ${id}`);
          const rate = this.rates.get(id);
          if (!rate) throw new Error(`No such tax rate: ${id}`);
          return this.#answer(rate);
        },
      },
    };
  }

  load(options: Partial<StripeVatReturnOptions> = {}) {
    return loadStripeVatReturn(this.client, {
      start: '2026-12-01',
      end: '2026-12-31',
      vatDueOn: 'receipt',
      euConsumerSales: { taxedIn: 'customer_country', collectedThrough: 'union_oss' },
      ...options,
    });
  }
}

const address = (country: string, postalCode: string | null = null) => ({
  customer_address: { country, postal_code: postalCode },
});

describe('loadStripeVatReturn', () => {
  it('totals what was paid in the period, and nothing else', async () => {
    const account = new Account();
    account.bill('in_paid', '2026-12-05', [{ amount: 10_000, rate: FR }], {}, [['2026-12-06']]);
    account.bill('in_earlier', '2026-11-20', [{ amount: 5_000, rate: FR }], {}, [['2026-12-02']]);
    account.bill('in_later', '2026-12-28', [{ amount: 7_000, rate: FR }], {}, [['2027-01-01']]);
    account.bill('in_unpaid', '2026-12-10', [{ amount: 3_000, rate: FR }]);
    account.bill('in_void', '2026-12-10', [{ amount: 9_000, rate: FR }], { status: 'void' });
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.entries.map(({ saleId }) => saleId).sort()).toEqual(['in_earlier', 'in_paid']);
    expect(vat.frenchReturn).toMatchObject([
      { line: 'A1', taxableEuros: 150 },
      { line: '08', taxableEuros: 150, taxEuros: 30 },
    ]);
  });

  it('follows the date of invoices for a seller who opted for it', async () => {
    const account = new Account();
    account.bill('in_1', '2026-12-10', [{ amount: 3_000, rate: FR }]);
    account.bill('in_2', '2026-11-30', [{ amount: 9_000, rate: FR }], {}, [['2026-12-02']]);
    account.credit('in_2', '2026-12-15', [{ amount: 1_000, rate: FR }]);
    const vat = await account.load({ vatDueOn: 'debit' });
    expect(vat.frenchReturn).toMatchObject([
      { line: 'A1', taxableEuros: 30 },
      { line: 'B5', taxableEuros: 10 },
      { line: '08', taxEuros: 6 },
      { line: '21', taxEuros: 2 },
    ]);
  });

  it('knows each territory and each reason', async () => {
    const account = new Account();
    const stripeRate = (percentage: number, country: string) =>
      taxRate(percentage, { id: `txr_${country}_${percentage}`, country, metadata: {} });
    const sales: [string, Lines[number], Partial<StripeListedInvoiceLike>][] = [
      ['monaco', { amount: 10_000, rate: FR }, address('MC', '98000')],
      ['own_gp', { amount: 10_000, rate: own('taxable', 'GP', 8.5) }, address('GP', '97110')],
      ['stripe_re', { amount: 10_000, rate: stripeRate(8.5, 'FR') }, address('FR', '97400')],
      ['no_country', { amount: 10_000, rate: taxRate(20, { id: 'txr_plain', country: null }) }, {}],
      ['belgium', { amount: 10_000, rate: REVERSE }, address('BE')],
      ['new_york', { amount: 10_000, rate: own('outside_scope', '-', 0) }, address('US')],
      ['berlin', { amount: 10_000, rate: DE }, address('DE', '10115')],
    ];
    for (const [id, line, change] of sales) {
      const period = ['2026-12-05', '2026-12-20'] as const;
      account.bill(id, '2026-12-05', [{ ...line, period }], change, [['2026-12-05']]);
    }
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(
      Object.fromEntries(
        vat.entries.map((e) => [e.saleId, [e.jurisdiction, e.customerTerritory, e.declaredIn]]),
      ),
    ).toEqual({
      monaco: ['FR', 'MC', 'french_return'],
      own_gp: ['GP', 'GP', 'french_return'],
      stripe_re: ['RE', 'RE', 'french_return'],
      no_country: ['FR', 'FR', 'french_return'],
      belgium: [null, 'BE', null],
      new_york: [null, 'US', null],
      berlin: ['DE', 'DE', 'union_oss'],
    });
    expect(vat.oneStopShop.sales).toEqual([
      { memberState: 'DE', rate: '19', taxableAmount: 10_000, taxAmount: 1_900 },
    ]);
  });

  it('takes back a refund, wherever its invoice is', async () => {
    const account = new Account();
    account.bill('in_1', '2026-12-05', [{ amount: 10_000, rate: FR }], {}, [['2026-12-06']]);
    account.refund('in_1', '2026-12-20', 6_000);
    account.bill('in_old', '2024-05-01', [{ amount: 10_000, rate: FR }], {}, [['2024-05-02']]);
    account.refund('in_old', '2026-12-21', 1_200);
    account.bill('in_failed', '2026-12-05', [{ amount: 10_000, rate: FR }], {}, [['2026-12-06']]);
    account.refund('in_failed', '2026-12-20', 6_000, 'failed');
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.entries.filter(({ corrects }) => corrects)).toMatchObject([
      { saleId: 'in_1', date: '2026-12-20', corrects: '2026-12-06', taxAmount: -1_000 },
      { saleId: 'in_old', date: '2026-12-21', corrects: '2024-05-02', taxAmount: -200 },
    ]);
    expect(account.requests).toContain('invoices.retrieve in_old');
  });

  it('takes back the refund of an old payment, which has a charge only', async () => {
    const account = new Account();
    const total = account.bill('in_1', '2026-12-05', [{ amount: 10_000, rate: FR }], {
      status: 'paid',
    });
    account.payments.push({
      id: 'inpay_1',
      invoice: 'in_1',
      created: at('2026-12-05'),
      amount_paid: total,
      status_transitions: { paid_at: at('2026-12-05') },
      payment: { charge: 'ch_1' },
    });
    const refund = { id: 're_1', amount: 1_200, created: at('2026-12-07'), status: 'succeeded' };
    account.refunds.push({ ...refund, payment_intent: null, charge: 'ch_1' });
    // A refund of something that was not invoiced.
    account.refunds.push({ ...refund, id: 're_2', payment_intent: null, charge: null });
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.entries.map(({ taxAmount }) => taxAmount)).toEqual([2_000, -200]);
  });

  it('counts once a payment that Stripe lists twice', async () => {
    const account = new Account();
    account.repeatsPayments = true;
    account.bill('in_1', '2026-12-05', [{ amount: 10_000, rate: FR }], {}, [['2026-12-06']]);
    account.bill('in_old', '2024-05-01', [{ amount: 10_000, rate: FR }], {}, [['2024-05-02']]);
    account.refund('in_old', '2026-12-21', 1_200);
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.entries.map(({ saleId, taxAmount }) => [saleId, taxAmount])).toEqual([
      ['in_1', 2_000],
      ['in_old', -200],
    ]);
  });

  it('counts money given back outside Stripe on the date of its credit note', async () => {
    const account = new Account();
    account.bill('in_1', '2026-11-05', [{ amount: 10_000, rate: FR }], {}, [['2026-11-06']]);
    account.credit('in_1', '2026-12-10', [{ amount: 1_000, rate: FR }], {
      out_of_band_amount: 1_200,
    });
    account.bill('in_old', '2024-05-01', [{ amount: 10_000, rate: FR }], {}, [['2024-05-02']]);
    account.credit('in_old', '2026-12-11', [{ amount: 1_000, rate: FR }], {
      id: 'cn_old',
      out_of_band_amount: 1_200,
    });
    const { entries } = await account.load();
    expect(entries.map(({ date, taxAmount }) => [date, taxAmount])).toEqual([
      ['2026-12-10', -200],
      ['2026-12-11', -200],
    ]);
  });

  it('corrects the right quarter of the One Stop Shop from 2027, without counting a refund twice', async () => {
    const account = new Account();
    const line = { amount: 10_000, rate: DE, period: ['2027-01-05', '2027-02-05'] } as const;
    account.bill('in_1', '2027-01-05', [line], address('DE', '10115'), [['2027-02-20']]);
    account.credit('in_1', '2027-04-10', [{ amount: 1_000, rate: DE }]);
    account.credit('in_1', '2027-04-11', [{ amount: 1_000, rate: DE }], {
      id: 'cn_v',
      status: 'void',
      voided_at: at('2027-04-12'),
    });
    account.refund('in_1', '2027-04-10', 1_190);
    const first = await account.load({ start: '2027-01-01', end: '2027-03-31' });
    expect(first.oneStopShop).toEqual({
      sales: [{ memberState: 'DE', rate: '19', taxableAmount: 10_000, taxAmount: 1_900 }],
      corrections: [],
    });
    const second = await account.load({ start: '2027-04-01', end: '2027-06-30' });
    expect(second.oneStopShop).toEqual({
      sales: [],
      corrections: [{ memberState: 'DE', quarter: '2027-Q1', taxAmount: -190 }],
    });
  });

  it('takes back what was voided after it was declared', async () => {
    const account = new Account();
    const voided = (date: string, id: string, on: string) =>
      account.bill(id, date, [{ amount: 10_000, rate: FR }], {
        status: 'void',
        status_transitions: { finalized_at: at(date), paid_at: null, voided_at: at(on) },
      });
    voided('2026-11-10', 'in_late', '2026-12-03');
    voided('2026-12-10', 'in_same_month', '2026-12-20');
    voided('2026-12-15', 'in_next_month', '2027-01-04');
    account.bill('in_1', '2026-10-01', [{ amount: 9_000, rate: FR }]);
    account.credit('in_1', '2026-11-20', [{ amount: 1_000, rate: FR }], {
      status: 'void',
      voided_at: at('2026-12-01'),
      out_of_band_amount: 1_200,
    });
    const totals = async (options: Partial<StripeVatReturnOptions>) =>
      (await account.load({ vatDueOn: 'debit', ...options })).entries
        .map(({ saleId, date, taxAmount }) => [saleId, date, taxAmount])
        .sort();
    expect(await totals({})).toEqual([
      ['cn_in_1', '2026-12-01', 200],
      ['in_late', '2026-12-03', -2_000],
      ['in_next_month', '2026-12-15', 2_000],
    ]);
    // The return of November stays what it was.
    expect(await totals({ start: '2026-11-01', end: '2026-11-30' })).toEqual([
      ['cn_in_1', '2026-11-20', -200],
      ['in_late', '2026-11-10', 2_000],
    ]);
    // Without a payment, nothing was ever due.
    expect(await totals({ vatDueOn: 'receipt' })).toEqual([]);
  });

  it('leaves room for the other requests of the application', async () => {
    const account = new Account();
    for (let index = 0; index < 11; index += 1) {
      const rate = taxRate(20, { id: `txr_${index}` });
      const lines = [{ amount: 1_000, rate }];
      account.bill(`in_${index}`, '2024-05-01', lines, {}, [['2026-12-02']]);
    }
    expect((await account.load()).entries).toHaveLength(11);
    expect(account.busiest).toBe(4);
  });

  it('refuses a date that does not exist, before any request', async () => {
    const account = new Account();
    await expect(account.load({ end: '2026-12-32' })).rejects.toMatchObject({
      code: 'INVALID_DATE',
    });
    expect(account.requests).toEqual([]);
  });

  it('reads the lines that Stripe leaves out of a list, and VAT rounded on the total', async () => {
    const account = new Account();
    const lines = [
      { amount: 333, rate: FR },
      { amount: 333, rate: FR },
      { amount: 334, rate: FR },
    ];
    const document = invoiceDocument(lines);
    const [tax] = document.invoice.total_taxes ?? [];
    if (!tax) throw new Error('A tax is expected');
    account.longLines.add('in_1');
    account.bill(
      'in_1',
      '2026-12-05',
      lines,
      { total: 1_200, total_taxes: [{ ...tax, amount: 200 }] },
      [['2026-12-05', 1_200]],
    );
    const vat = await account.load();
    expect(account.requests).toContain('invoices.listLineItems in_1');
    expect(vat.totals).toMatchObject([{ taxableAmount: 1_000, taxAmount: 200 }]);
  });

  it('accepts an invoice paid in part by the credit of the customer', async () => {
    const account = new Account();
    const change = { starting_balance: -1_200, ending_balance: 0 };
    account.bill('in_1', '2026-12-05', [{ amount: 2_000, rate: FR }], change, [
      ['2026-12-05', 1_200],
    ]);
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.totals).toMatchObject([{ taxableAmount: 1_000, taxAmount: 200 }]);
  });

  it('knows a reverse charge without a tax rate, after its discount', async () => {
    const account = new Account();
    account.bill(
      'in_1',
      '2026-12-05',
      [{ amount: 2_000, discount: 500, rate: null, period: ['2026-12-05', '2026-12-20'] }],
      { ...address('BE'), customer_tax_exempt: 'reverse' },
      [['2026-12-05', 1_500]],
    );
    expect((await account.load()).totals).toMatchObject([
      { treatment: 'reverse_charge', customerTerritory: 'BE', taxableAmount: 1_500 },
    ]);
  });

  it.each<[string, Lines[number], Partial<StripeListedInvoiceLike>]>([
    ['CURRENCY', { amount: 1_000, rate: FR }, { currency: 'usd' }],
    ['VAT_NOT_EXPLAINED', { amount: 1_000, rate: null }, {}],
    ['UNKNOWN_TERRITORY', { amount: 1_000, rate: REVERSE }, { customer_address: null }],
    [
      'FOREIGN_TAX',
      { amount: 1_000, rate: taxRate(20, { id: 'gb', country: 'GB' }) },
      address('GB'),
    ],
    [
      'FOREIGN_TAX',
      { amount: 1_000, rate: taxRate(20, { id: 'txr_plain', country: null }) },
      address('AT'),
    ],
    ['AMOUNTS_DIFFER', { amount: 1_000, rate: FR }, { total: 1_700 }],
    ['PAYMENT_NOT_FOUND', { amount: 1_000, rate: FR }, { status: 'paid' }],
  ])('says %s instead of guessing', async (code, line, change) => {
    const account = new Account();
    account.bill('in_1', '2026-12-05', [line], change);
    account.bill('in_2', '2026-10-05', [{ ...line, period: ['2026-10-05', '2026-11-05'] }], change);
    const vat = await account.load();
    expect(vat.issues).toEqual([{ code, documentId: 'in_1' }]);
    expect(vat.totals).toEqual([]);
  });

  it.each([
    ['AMOUNTS_DIFFER', { total: 999 }],
    ['VAT_NOT_EXPLAINED', { total_taxes: [] }],
  ])('reports %s for a credit note, when it matters', async (code, change) => {
    const account = new Account();
    account.bill('in_1', '2026-12-05', [{ amount: 1_000, rate: FR }], {}, [['2026-12-05']]);
    account.credit('in_1', '2026-12-10', [{ amount: 100, rate: FR }], change);
    expect((await account.load({ vatDueOn: 'debit' })).issues).toEqual([
      { code, documentId: 'cn_in_1' },
    ]);
    // Only the refund counts here, and there is none.
    expect((await account.load()).issues).toEqual([]);
  });

  it('gives the same totals for a period that is over, when an invoice was paid since', async () => {
    const account = new Account();
    account.bill(
      'in_1',
      '2026-12-05',
      [{ amount: 1_000, rate: FR }],
      {
        status_transitions: {
          finalized_at: at('2026-12-05'),
          paid_at: at('2027-02-10'),
          voided_at: null,
        },
      },
      [['2027-02-10']],
    );
    expect(await account.load()).toMatchObject({ issues: [], totals: [] });
  });
});
