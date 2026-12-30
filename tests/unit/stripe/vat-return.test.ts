import { euConsumerTurnover } from '@alk-innovations/billing-fr/reporting';
import {
  loadStripeVatReturn,
  type StripeListedChargeLike,
  type StripeListedCreditNoteLike,
  type StripeListedInvoiceLike,
  type StripeListedPaymentLike,
  type StripeListedRefundLike,
  type StripeTaxRateLike,
  type StripeVatReturnClient,
  type StripeVatReturnOptions,
} from '@alk-innovations/billing-fr/stripe';
import * as fc from 'fast-check';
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
  readonly charges: StripeListedChargeLike[] = [];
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
        // Stripe makes it with the invoice, and marks it as paid later.
        created: at(date),
        amount_paid: amount ?? document.invoice.total,
        status_transitions: { paid_at: at(day) },
        payment: { payment_intent: `pi_${id}` },
      });
      this.charge(`ch_${id}_${index}`, day, `pi_${id}`);
    }
    return document.invoice.total;
  }

  credit(
    invoice: string,
    date: string,
    lines: Lines,
    change: Partial<StripeListedCreditNoteLike> = {},
    /** Position of the invoice line that each line credits. By default, the first at the same rate. */
    credited: readonly (number | null)[] = [],
  ) {
    const document = creditNoteDocument(lines, {
      id: `cn_${invoice}`,
      invoice,
      created: at(date),
    });
    for (const rate of document.taxRates) this.rates.set(rate.id, rate);
    const billed = this.invoices.find((item) => item.id === invoice)?.lines.data ?? [];
    const rateOf = (line: { taxes?: (typeof billed)[number]['taxes'] } | undefined) =>
      line?.taxes?.[0]?.tax_rate_details?.tax_rate;
    const data = document.lines.map((line, index) => {
      const position = credited[index];
      const same = billed.find((item) => rateOf(item) === rateOf(line));
      const source = position === undefined ? same : billed[position ?? -1];
      const { id, amount, taxes, discount_amounts } = line;
      return { id, amount, taxes, discount_amounts, invoice_line_item: source?.id ?? null };
    });
    this.notes.push({
      ...document.creditNote,
      lines: { data, has_more: false },
      pre_payment_amount: 0,
      out_of_band_amount: null,
      refunds: [],
      voided_at: null,
      ...change,
    });
  }

  charge(id: string, date: string, intent: string | null, change: object = {}) {
    const charge = { id, status: 'succeeded', captured: true, created: at(date) };
    this.charges.push({ ...charge, payment_intent: intent, ...change });
  }

  refund(
    invoice: string,
    date: string,
    amount: number,
    status = 'succeeded',
    failedOn: string | null = null,
  ) {
    this.refunds.push({
      id: `re_${invoice}`,
      amount,
      created: at(date),
      status,
      payment_intent: `pi_${invoice}`,
      charge: null,
      failure_balance_transaction: failedOn ? { created: at(failedOn) } : null,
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
      created: { gte: number; lt?: number } | undefined,
      dateOf: (item: Item) => number,
    ) {
      yield* items.filter(
        (item) =>
          !created || (dateOf(item) >= created.gte && dateOf(item) < (created.lt ?? Infinity)),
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
      creditNotes: {
        list: ({ created, invoice }) =>
          list(
            this.notes
              .filter((note) => !invoice || note.invoice === invoice)
              .map((note) =>
                this.longLines.has(note.id)
                  ? { ...note, lines: { data: note.lines.data.slice(0, 1), has_more: true } }
                  : note,
              ),
            created,
            (note) => note.created,
          ),
        listLineItems: (id) => {
          log(`creditNotes.listLineItems ${id}`);
          const note = this.notes.find((item) => item.id === id);
          return list(note?.lines.data ?? [], undefined, () => 0);
        },
      },
      charges: { list: ({ created }) => list(this.charges, created, (charge) => charge.created) },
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
        list: ({ created, payment_intent: intent, charge }) =>
          list(
            this.refunds.filter(
              (item) =>
                (!intent || item.payment_intent === intent) && (!charge || item.charge === charge),
            ),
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

const german = { ...address('DE', '10115') };
const codesOf = ({ issues }: { issues: readonly { code: string; documentId: string }[] }) =>
  issues.map(({ code, documentId }) => `${code} ${documentId}`);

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
    expect(codesOf(vat)).toEqual(['PAYMENT_WITHOUT_INVOICE re_2']);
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
    account.credit('in_1', '2027-04-10', [{ amount: 1_000, rate: DE }], {
      refunds: [{ amount_refunded: 1_190, refund: 're_in_1' }],
    });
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
      account.bill(`in_${index}`, '2024-05-01', lines, {}, [['2024-05-02']]);
      account.refund(`in_${index}`, '2026-12-02', 600);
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

  it('finds a service invoiced after its end, in the return it belongs to', async () => {
    const account = new Account();
    const line = { amount: 10_000, rate: DE, period: ['2027-02-20', '2027-03-21'] } as const;
    account.bill('in_late', '2027-04-05', [line], german);
    const first = await account.load({ start: '2027-01-01', end: '2027-03-31' });
    expect(first.oneStopShop.sales).toMatchObject([{ memberState: 'DE', taxAmount: 1_900 }]);
    const second = await account.load({ start: '2027-04-01', end: '2027-06-30' });
    expect(second.oneStopShop).toEqual({ sales: [], corrections: [] });
    expect(second.dueEarlier).toMatchObject([
      { saleId: 'in_late', date: '2027-03-21', taxAmount: 1_900 },
    ]);
    expect((await account.load({ start: '2027-07-01', end: '2027-09-30' })).dueEarlier).toEqual([]);
  });

  it('corrects the quarter in which a yearly plan was paid, not the one in which it ends', async () => {
    const account = new Account();
    const line = { amount: 12_000, rate: DE, period: ['2027-01-05', '2028-01-05'] } as const;
    account.bill('in_1', '2027-01-05', [line], german, [['2027-01-05']]);
    account.credit('in_1', '2027-07-10', [{ amount: 6_000, rate: DE }]);
    const vat = await account.load({ start: '2027-07-01', end: '2027-09-30' });
    expect(vat.oneStopShop.corrections).toEqual([
      { memberState: 'DE', quarter: '2027-Q1', taxAmount: -1_140 },
    ]);
  });

  it('never takes VAT back before it was due', async () => {
    const account = new Account();
    const line = { amount: 10_000, rate: DE, period: ['2027-03-10', '2027-04-10'] } as const;
    account.bill('in_1', '2027-03-10', [line], german);
    account.credit('in_1', '2027-03-20', [{ amount: 4_000, rate: DE }]);
    const quarter = async (start: '2027-01-01' | '2027-04-01', end: '2027-03-31' | '2027-06-30') =>
      (await account.load({ start, end })).oneStopShop;
    expect(await quarter('2027-01-01', '2027-03-31')).toEqual({ sales: [], corrections: [] });
    expect(await quarter('2027-04-01', '2027-06-30')).toEqual({
      sales: [{ memberState: 'DE', rate: '19', taxableAmount: 6_000, taxAmount: 1_140 }],
      corrections: [],
    });
  });

  it('says when a payment belongs to no invoice it has read', async () => {
    const account = new Account();
    account.bill('in_old', '2026-11-20', [{ amount: 10_000, rate: FR }], {}, [['2026-12-10']]);
    account.charge('ch_alone', '2026-12-11', 'pi_alone');
    account.charge('ch_failed', '2026-12-11', 'pi_failed', { status: 'failed' });
    account.charge('ch_held', '2026-12-11', 'pi_held', { captured: false });
    account.charge('ch_before', '2026-11-30', 'pi_before');
    const vat = await account.load();
    expect(codesOf(vat)).toEqual(['PAYMENT_WITHOUT_INVOICE ch_alone']);
    expect(vat.totals).toMatchObject([{ taxAmount: 2_000 }]);
    expect(codesOf(await account.load({ lookbackDays: 7 }))).toEqual([
      'PAYMENT_WITHOUT_INVOICE ch_in_old_0',
      'PAYMENT_WITHOUT_INVOICE ch_alone',
    ]);
  });

  it('counts a customer of another member state in the threshold without a postal code', async () => {
    const account = new Account();
    const bill = (id: string, change: Partial<StripeListedInvoiceLike>) =>
      account.bill(id, '2026-12-05', [{ amount: 10_000, rate: FR }], change, [['2026-12-05']]);
    bill('in_de', address('DE'));
    bill('in_es', address('es', '?'));
    bill('in_fr', address('FR'));
    bill('in_unknown', { customer_address: null });
    const period = { start: '2026-12-01', end: '2026-12-31' } as const;
    const { entries, issues } = await account.load({ euConsumerSales: { taxedIn: 'france' } });
    expect(issues).toEqual([]);
    expect(entries.map((entry) => entry.customerTerritory)).toEqual(['DE', 'ES', 'FR', 'FR']);
    expect(euConsumerTurnover(entries, period)).toBe(20_000);
  });

  it('takes back the VAT of the line that was credited', async () => {
    const account = new Account();
    const low = own('taxable', 'FR', 5.5);
    const lines = [
      { amount: 10_000, rate: FR },
      { amount: 10_000, rate: low },
    ];
    account.bill('in_1', '2026-11-05', lines, {}, [['2026-11-05']]);
    account.credit('in_1', '2026-12-05', [{ amount: 10_000, rate: low }], {
      refunds: [{ amount_refunded: 10_550, refund: 're_in_1' }],
    });
    // A part of it that no credit note explains.
    account.refund('in_1', '2026-12-05', 10_550 + 1_200);
    const { entries, issues } = await account.load();
    expect(issues).toEqual([]);
    expect(entries.map(({ rate, taxAmount }) => [rate, taxAmount])).toEqual([
      ['20', -200],
      ['5.5', -550],
    ]);
  });

  it('splits a payment over what was left to pay', async () => {
    const account = new Account();
    const low = own('taxable', 'FR', 5.5);
    const lines = [
      { amount: 10_000, rate: FR },
      { amount: 10_000, rate: low },
    ];
    const change = { pre_payment_credit_notes_amount: 10_550 };
    account.bill('in_1', '2026-12-05', lines, change, [['2026-12-20', 12_000]]);
    account.credit('in_1', '2026-12-10', [{ amount: 10_000, rate: low }], {
      pre_payment_amount: 10_550,
    });
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.frenchReturn).toMatchObject([
      { line: 'A1', taxableEuros: 100 },
      { line: '08', taxEuros: 20 },
    ]);
  });

  it.each([
    ['the One Stop Shop', { rate: DE }, german, 'receipt'],
    ['a reverse charge', { rate: REVERSE }, address('BE'), 'receipt'],
    ['a seller who pays on invoicing', { rate: FR }, {}, 'debit'],
  ] as const)(
    'asks for a credit note when a refund has none: %s',
    async (_, rate, change, vatDueOn) => {
      const account = new Account();
      const line = { ...rate, amount: 10_000, period: ['2027-01-05', '2027-02-05'] } as const;
      const total = account.bill('in_1', '2027-01-05', [line], change, [['2027-01-05']]);
      account.refund('in_1', '2027-05-10', total);
      const period = { start: '2027-04-01', end: '2027-06-30', vatDueOn } as const;
      const vat = await account.load(period);
      expect(codesOf(vat)).toEqual(['REFUND_WITHOUT_CREDIT_NOTE re_in_1']);
      expect(vat.entries).toEqual([]);
      account.credit('in_1', '2027-05-10', [{ ...rate, amount: 10_000 }], {
        refunds: [{ amount_refunded: total, refund: { id: 're_in_1' } }],
      });
      const explained = await account.load(period);
      expect(explained.issues).toEqual([]);
      expect(explained.entries).toMatchObject([{ taxableAmount: -10_000 }]);
    },
  );

  it('knows when an invoice was settled with the credit of the customer', async () => {
    const account = new Account();
    const line = { amount: 10_000, rate: DE, period: ['2027-03-15', '2027-04-15'] } as const;
    const settled = (starting_balance: number) => ({
      ...german,
      status: 'paid',
      starting_balance,
      status_transitions: {
        finalized_at: at('2027-03-15'),
        paid_at: at('2027-03-15'),
        voided_at: null,
      },
    });
    account.bill('in_half', '2027-03-15', [line], settled(-5_950), [['2027-03-15', 5_950]]);
    account.bill('in_all', '2027-03-15', [line], settled(-11_900));
    const vat = await account.load({ start: '2027-01-01', end: '2027-03-31' });
    expect(vat.issues).toEqual([]);
    expect(vat.oneStopShop.sales).toMatchObject([{ taxableAmount: 20_000, taxAmount: 3_800 }]);
  });

  it('follows a refund that is not over', async () => {
    const account = new Account();
    const bill = (id: string) =>
      account.bill(id, '2026-11-05', [{ amount: 10_000, rate: FR }], {}, [['2026-11-05']]);
    for (const id of ['in_pending', 'in_failed', 'in_never']) bill(id);
    account.refund('in_pending', '2026-12-31', 1_200, 'pending');
    account.refund('in_failed', '2026-12-31', 1_200, 'failed', '2027-01-08');
    account.refund('in_never', '2026-12-30', 1_200, 'failed', '2026-12-31');
    const december = await account.load();
    expect(codesOf(december)).toEqual(['REFUND_PENDING re_in_pending']);
    // It had not failed yet when the period ended.
    expect(december.entries).toMatchObject([{ saleId: 'in_failed', taxAmount: -200 }]);
    const january = await account.load({ start: '2027-01-01', end: '2027-01-31' });
    expect(codesOf(january)).toEqual(['REFUND_FAILED re_in_failed']);
    expect(january.entries).toEqual([]);
    // Refunds do not count for a seller who pays on invoicing.
    expect((await account.load({ vatDueOn: 'debit' })).issues).toMatchObject([
      { code: 'REFUND_WITHOUT_CREDIT_NOTE', documentId: 're_in_failed' },
    ]);
  });

  it('says when the refund of an old charge belongs to no invoice it has read', async () => {
    const account = new Account();
    account.refunds.push({
      id: 're_1',
      amount: 1_200,
      created: at('2026-12-07'),
      status: 'succeeded',
      payment_intent: null,
      charge: 'ch_1',
    });
    expect(codesOf(await account.load())).toEqual(['PAYMENT_WITHOUT_INVOICE re_1']);
  });

  it('reads the refunds of an old invoice paid with a charge', async () => {
    const account = new Account();
    account.bill('in_old', '2024-05-01', [{ amount: 10_000, rate: FR }], { status: 'paid' });
    account.payments.push({
      id: 'inpay_1',
      invoice: 'in_old',
      created: at('2024-05-01'),
      amount_paid: 12_000,
      status_transitions: { paid_at: at('2024-05-01') },
      payment: { charge: { id: 'ch_1' } },
    });
    const refund = { status: 'succeeded', payment_intent: null, charge: 'ch_1' };
    account.refunds.push({ ...refund, id: 're_1', amount: 6_000, created: at('2024-06-01') });
    account.credit('in_old', '2026-12-05', [{ amount: 1_000, rate: FR }], {
      out_of_band_amount: 1_200,
    });
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.totals).toMatchObject([{ taxAmount: 0, correctedTaxAmount: 200 }]);
  });

  it('knows a credit note without a tax rate from its invoice', async () => {
    const account = new Account();
    const line = { amount: 100_000, rate: null, period: ['2026-11-05', '2026-12-05'] } as const;
    const belgian = { ...address('BE'), customer_tax_exempt: 'reverse' };
    account.bill('in_1', '2026-11-05', [line], belgian);
    account.credit('in_1', '2026-12-20', [{ amount: 20_000, rate: null }]);
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.frenchReturn).toMatchObject([
      { line: 'E2', taxableEuros: 1_000 },
      { line: 'F8', taxableEuros: 200 },
    ]);
  });

  it('takes VAT back once when a service of 2026 is invoiced in 2027', async () => {
    const account = new Account();
    const usage = { amount: 10_000, rate: DE, period: ['2026-11-20', '2026-12-20'] } as const;
    const plan = { amount: 10_000, rate: DE, period: ['2027-01-05', '2027-02-05'] } as const;
    const quarter = { start: '2027-01-01', end: '2027-03-31' } as const;
    account.bill('in_1', '2027-01-05', [usage], german, [['2027-01-06']]);
    account.credit('in_1', '2027-02-10', [{ amount: 10_000, rate: DE }], {
      refunds: [{ amount_refunded: 11_900, refund: 're_in_1' }],
    });
    account.refund('in_1', '2027-02-10', 11_900);
    const one = await account.load(quarter);
    expect(one.issues).toEqual([]);
    expect(one.entries.map(({ taxAmount }) => taxAmount)).toEqual([1_900, -1_900]);

    // Each service follows its own rule: this note is for the one of 2027.
    account.bill('in_2', '2027-01-05', [usage, plan], german, [['2027-01-06']]);
    account.credit(
      'in_2',
      '2027-02-10',
      [{ amount: 10_000, rate: DE }],
      {
        id: 'cn_2',
        refunds: [{ amount_refunded: 11_900, refund: 're_in_2' }],
      },
      [1],
    );
    account.refund('in_2', '2027-02-10', 11_900);
    const both = await account.load(quarter);
    expect(both.issues).toEqual([]);
    expect(both.oneStopShop.sales).toMatchObject([{ taxableAmount: 10_000, taxAmount: 1_900 }]);
  });

  it('says when an invoice made and voided in the same period was due earlier', async () => {
    const account = new Account();
    const line = { amount: 10_000, rate: DE, period: ['2027-02-20', '2027-03-21'] } as const;
    account.bill('in_1', '2027-04-05', [line], {
      ...german,
      status: 'void',
      status_transitions: {
        finalized_at: at('2027-04-05'),
        paid_at: null,
        voided_at: at('2027-04-06'),
      },
    });
    // The return of the first quarter holds it when it is made before the invoice is voided.
    const [first, second] = [
      await account.load({ start: '2027-01-01', end: '2027-03-31' }),
      await account.load({ start: '2027-04-01', end: '2027-06-30' }),
    ];
    expect(first.entries).toMatchObject([{ date: '2027-03-21', taxAmount: 1_900 }]);
    expect(second.dueEarlier).toMatchObject([{ date: '2027-03-21', taxAmount: 1_900 }]);
    expect(second.oneStopShop.corrections).toEqual([
      { memberState: 'DE', quarter: '2027-Q1', taxAmount: -1_900 },
    ]);
  });

  it('does not take a payment outside Stripe for the source of every other one', async () => {
    const account = new Account();
    const total = account.bill('in_1', '2026-12-05', [{ amount: 10_000, rate: FR }], {
      status: 'paid',
    });
    account.payments.push({
      id: 'inpay_1',
      invoice: 'in_1',
      created: at('2026-12-08'),
      amount_paid: total,
      status_transitions: { paid_at: at('2026-12-08') },
      payment: {},
    });
    account.charge('ch_1', '2026-12-10', null);
    account.refunds.push({
      id: 're_1',
      amount: 1_200,
      created: at('2026-12-11'),
      status: 'succeeded',
      payment_intent: null,
      charge: null,
    });
    const vat = await account.load();
    expect(vat.totals).toMatchObject([{ taxAmount: 2_000, correctedTaxAmount: 0 }]);
    expect(codesOf(vat)).toEqual(['PAYMENT_WITHOUT_INVOICE ch_1', 'PAYMENT_WITHOUT_INVOICE re_1']);
  });

  it('finds an old invoice marked as paid outside Stripe', async () => {
    const account = new Account();
    account.bill('in_old', '2025-01-05', [{ amount: 10_000, rate: FR }], { status: 'paid' });
    // Stripe makes this payment on the day the invoice is marked.
    account.payments.push({
      id: 'inpay_1',
      invoice: 'in_old',
      created: at('2026-12-08'),
      amount_paid: 12_000,
      status_transitions: { paid_at: at('2026-12-08') },
      payment: {},
    });
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.totals).toMatchObject([{ taxAmount: 2_000 }]);
  });

  it('lists a direct debit that has no invoice before it succeeds', async () => {
    const account = new Account();
    account.charge('ch_alone', '2026-12-30', 'pi_alone', { status: 'pending' });
    account.bill('in_1', '2026-12-30', [{ amount: 10_000, rate: FR }], { status: 'open' });
    account.payments.push({
      id: 'inpay_1',
      invoice: 'in_1',
      created: at('2026-12-30'),
      amount_paid: null,
      status_transitions: { paid_at: null },
      payment: { payment_intent: 'pi_in_1' },
    });
    account.charge('ch_1', '2026-12-30', 'pi_in_1', { status: 'pending' });
    expect(codesOf(await account.load())).toEqual(['PAYMENT_WITHOUT_INVOICE ch_alone']);
  });

  it.each(['receipt', 'debit'] as const)(
    'gives a refund to the invoice of its credit note, not to the first one paid: %s',
    async (vatDueOn) => {
      const account = new Account();
      const low = own('taxable', 'FR', 5.5);
      const together = { payment: { payment_intent: 'pi_both' } };
      account.bill('in_a', '2026-11-05', [{ amount: 10_000, rate: FR }], {}, [['2026-11-05']]);
      account.bill('in_b', '2026-11-05', [{ amount: 10_000, rate: low }], {}, [['2026-11-06']]);
      account.payments.forEach((payment, index) => {
        account.payments[index] = { ...payment, ...together };
      });
      account.credit('in_b', '2026-12-10', [{ amount: 10_000, rate: low }], {
        refunds: [{ amount_refunded: 10_550, refund: 're_both' }],
      });
      account.refund('both', '2026-12-10', 10_550);
      const vat = await account.load({ vatDueOn });
      expect(vat.issues).toEqual([]);
      expect(vat.totals).toMatchObject([{ rate: '5.5', correctedTaxAmount: 550 }]);
    },
  );

  it('does not need the payments of an invoice whose VAT is due when it is made', async () => {
    const account = new Account();
    account.bill('in_1', '2026-12-05', [{ amount: 10_000, rate: FR }], { status: 'paid' });
    expect(codesOf(await account.load())).toEqual(['PAYMENT_NOT_FOUND in_1']);
    const vat = await account.load({ vatDueOn: 'debit' });
    expect(vat.issues).toEqual([]);
    expect(vat.totals).toMatchObject([{ taxAmount: 2_000 }]);
  });

  it.each([
    { start: '2027-01-31', end: '2027-01-01' },
    { lookbackDays: -1 },
    { lookbackDays: NaN },
  ])('refuses %o, which would look like nothing to declare', async (options) => {
    const account = new Account();
    await expect(account.load(options as Partial<StripeVatReturnOptions>)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(account.requests).toEqual([]);
  });

  it('corrects each quarter in which the VAT was due, the latest first', async () => {
    const account = new Account();
    const line = { amount: 20_000, rate: DE, period: ['2027-03-01', '2027-06-01'] } as const;
    account.bill('in_1', '2027-03-01', [line], german, [
      ['2027-03-20', 11_900],
      ['2027-04-10', 11_900],
    ]);
    account.credit('in_1', '2027-10-05', [{ amount: 5_000, rate: DE }], { id: 'cn_1' });
    account.credit('in_1', '2027-10-06', [{ amount: 15_000, rate: DE }], { id: 'cn_2' });
    const vat = await account.load({ start: '2027-10-01', end: '2027-12-31' });
    expect(vat.oneStopShop.corrections).toEqual([
      { memberState: 'DE', quarter: '2027-Q1', taxAmount: -1_900 },
      { memberState: 'DE', quarter: '2027-Q2', taxAmount: -1_900 },
    ]);
  });

  it('lists a direct debit that succeeds after its invoice was settled another way', async () => {
    const account = new Account();
    account.bill('in_1', '2026-12-05', [{ amount: 10_000, rate: FR }], { status: 'void' });
    account.payments.push({
      id: 'inpay_1',
      invoice: 'in_1',
      created: at('2026-12-05'),
      amount_paid: null,
      status_transitions: { paid_at: null },
      payment: { payment_intent: 'pi_in_1' },
    });
    account.charge('ch_1', '2026-12-08', 'pi_in_1');
    expect(codesOf(await account.load())).toEqual(['PAYMENT_WITHOUT_INVOICE ch_1']);
  });

  describe('with two services at the same rate, one before 2027 and one after', () => {
    const usage = { amount: 10_000, rate: DE, period: ['2026-11-20', '2026-12-20'] } as const;
    const plan = { amount: 10_000, rate: DE, period: ['2027-01-05', '2027-02-05'] } as const;
    const first = { start: '2027-01-01', end: '2027-03-31' } as const;
    const second = { start: '2027-04-01', end: '2027-06-30' } as const;

    it('takes back all the VAT of the service that was credited, and corrects its day', async () => {
      const account = new Account();
      account.bill('in_1', '2027-01-05', [usage, plan], german, [['2027-05-10']]);
      account.credit('in_1', '2027-03-10', [{ amount: 10_000, rate: DE }], {}, [1]);
      const [early, late] = [await account.load(first), await account.load(second)];
      expect(early.entries.map((item) => [item.date, item.corrects, item.taxAmount])).toEqual([
        ['2027-02-05', null, 1_900],
        ['2027-03-10', '2027-02-05', -1_900],
      ]);
      // The usage of 2026 is due when it is paid, whatever happens to the plan.
      expect(late.oneStopShop.corrections).toEqual([]);
    });

    it('does not guess which one was credited', async () => {
      const account = new Account();
      account.bill('in_1', '2027-01-05', [usage, plan], german);
      account.credit('in_1', '2027-02-10', [{ amount: 10_000, rate: DE }], {}, [null]);
      expect(codesOf(await account.load(first))).toEqual(['VAT_NOT_EXPLAINED cn_in_1']);
    });

    it('says it again when money is split without the credit note, and when it is voided', async () => {
      const account = new Account();
      const partly = { ...german, pre_payment_credit_notes_amount: 11_900 };
      account.bill('in_1', '2027-01-05', [usage, plan], partly, [['2027-05-10', 11_900]]);
      account.credit('in_1', '2027-02-10', [{ amount: 10_000, rate: DE }], {}, [null]);
      // What the customer still had to pay is for one of the two services: only the note knows.
      expect(codesOf(await account.load(second))).toEqual(['VAT_NOT_EXPLAINED cn_in_1']);

      const other = new Account();
      other.bill('in_1', '2027-01-05', [usage, plan], german);
      const voided = { status: 'void', voided_at: at('2027-05-10') };
      other.credit('in_1', '2027-02-10', [{ amount: 10_000, rate: DE }], voided, [null]);
      expect(codesOf(await other.load(first))).toEqual(['VAT_NOT_EXPLAINED cn_in_1']);
      expect(codesOf(await other.load(second))).toEqual(['VAT_NOT_EXPLAINED cn_in_1']);
    });

    it('reads every line of a long credit note, and accepts a cent of rounding', async () => {
      const account = new Account();
      account.bill('in_1', '2027-01-05', [usage, plan, plan], german);
      const lines = [
        { amount: 5_000, rate: DE },
        { amount: 5_001, rate: DE },
      ];
      account.longLines.add('cn_in_1');
      account.credit('in_1', '2027-02-10', lines, {}, [1, 2]);
      const [note] = account.notes;
      const [tax] = note?.total_taxes ?? [];
      // Stripe rounds on the total: the lines add up to 950 + 950 of VAT, and not to 1,901.
      if (note && tax) {
        const total_taxes = [{ ...tax, amount: tax.amount + 1 }];
        account.notes[0] = { ...note, total: note.total + 1, total_taxes };
      }
      const vat = await account.load(first);
      expect(account.requests).toContain('creditNotes.listLineItems cn_in_1');
      expect(vat.issues).toEqual([]);
      expect(vat.entries.map((item) => [item.corrects, item.taxAmount])).toEqual([
        [null, 1_900],
        [null, 1_900],
        ...vat.entries.slice(2).map((item) => ['2027-02-05', item.taxAmount]),
      ]);
      expect(vat.oneStopShop.sales).toMatchObject([{ taxAmount: 3_800 - 1_901 }]);
    });

    it('needs no line when all of them were credited', async () => {
      const account = new Account();
      account.bill('in_1', '2027-01-05', [usage, plan], german);
      account.credit('in_1', '2027-02-10', [{ amount: 20_000, rate: DE }], {}, [null]);
      const vat = await account.load(first);
      expect(vat.issues).toEqual([]);
      expect(vat.entries.map(({ taxAmount }) => taxAmount)).toEqual([1_900, -1_900]);
    });
  });

  it('gives the same totals after a credit note is voided in a later period', async () => {
    const account = new Account();
    const line = { amount: 20_000, rate: DE, period: ['2027-03-01', '2027-06-01'] } as const;
    account.bill('in_1', '2027-03-01', [line], german, [
      ['2027-03-20', 11_900],
      ['2027-04-10', 11_900],
    ]);
    account.credit('in_1', '2027-10-05', [{ amount: 10_000, rate: DE }], { id: 'cn_1' });
    account.credit('in_1', '2027-10-06', [{ amount: 10_000, rate: DE }], { id: 'cn_2' });
    const period = { start: '2027-10-01', end: '2027-12-31' } as const;
    const before = await account.load(period);
    const [note] = account.notes;
    if (note) account.notes[0] = { ...note, status: 'void', voided_at: at('2028-01-10') };
    const after = await account.load(period);
    expect(after.oneStopShop.corrections).toHaveLength(2);
    expect(after.oneStopShop).toEqual(before.oneStopShop);
  });

  it('corrects each service of a credit note with its own sign', async () => {
    const account = new Account();
    // A new plan, less the time left on the old one.
    const plan = { amount: 10_000, rate: DE, period: ['2027-03-15', '2027-04-15'] } as const;
    const unused = { amount: -2_000, rate: DE, period: ['2027-03-15', '2027-03-20'] } as const;
    account.bill('in_1', '2027-03-15', [plan, unused], german);
    const lines = [
      { amount: 10_000, rate: DE },
      { amount: -2_000, rate: DE },
    ];
    account.credit('in_1', '2027-07-10', lines, {}, [0, 1]);
    const vat = await account.load({ start: '2027-07-01', end: '2027-09-30' });
    expect(vat.issues).toEqual([]);
    expect(vat.oneStopShop.corrections).toEqual([
      { memberState: 'DE', quarter: '2027-Q1', taxAmount: 380 },
      { memberState: 'DE', quarter: '2027-Q2', taxAmount: -1_900 },
    ]);
  });

  it('says that a refund was split without its credit note, also when the note is made later', async () => {
    const account = new Account();
    const lines = [
      { amount: 10_000, rate: FR },
      { amount: 10_000, rate: own('taxable', 'FR', 5.5) },
    ];
    account.bill('in_1', '2026-11-05', lines, {}, [['2026-11-05']]);
    account.refund('in_1', '2026-12-10', 5_000);
    // Made for an amount: Stripe does not record what it is for.
    const refunds = [{ amount_refunded: 5_000, refund: 're_in_1' }];
    account.credit('in_1', '2027-01-02', [{ amount: 5_000, rate: null }], { refunds });
    expect(codesOf(await account.load())).toEqual(['VAT_NOT_EXPLAINED cn_in_1']);
  });

  it('does not take a credited reduction for a new sale', async () => {
    const account = new Account();
    const plan = { amount: 10_000, rate: REVERSE, period: ['2027-03-15', '2027-04-15'] } as const;
    const unused = { amount: -2_000, rate: REVERSE, period: ['2027-03-15', '2027-03-20'] } as const;
    const belgian = { customer_address: { country: 'BE', postal_code: '1000' } };
    account.bill('in_1', '2027-03-15', [plan, unused], {
      ...belgian,
      customer_tax_exempt: 'reverse',
    });
    const lines = [
      { amount: 10_000, rate: REVERSE },
      { amount: -2_000, rate: REVERSE },
    ];
    account.credit('in_1', '2027-07-10', lines, {}, [0, 1]);
    const vat = await account.load({ start: '2027-07-01', end: '2027-07-31' });
    expect(vat.issues).toEqual([]);
    expect(vat.totals).toMatchObject([{ taxableAmount: 0, correctedTaxableAmount: 8_000 }]);
  });

  it('knows the rate of credited lines too small to have VAT', async () => {
    const account = new Account();
    const lines = [5, 5].map((amount) => ({ amount, rate: own('taxable', 'FR', 5.5) }));
    account.bill('in_1', '2026-12-05', lines);
    account.credit('in_1', '2026-12-10', lines, {}, [0, 1]);
    const vat = await account.load({ vatDueOn: 'debit' });
    expect(vat.issues).toEqual([]);
    expect(vat.totals).toMatchObject([
      { rate: '5.5', taxableAmount: 10, correctedTaxableAmount: 10, correctedTaxAmount: 0 },
    ]);
  });

  it('counts the VAT of a credit note that Stripe rounded on the total', async () => {
    const account = new Account();
    const low = own('taxable', 'FR', 5.5);
    account.bill('in_1', '2026-12-05', [{ amount: 1_000, rate: low }]);
    account.credit(
      'in_1',
      '2026-12-10',
      [10, 10].map((amount) => ({ amount, rate: low })),
    );
    const [note] = account.notes;
    const [line, other] = note?.lines.data ?? [];
    const [tax] = note?.total_taxes ?? [];
    if (!note || !line || !other || !tax) throw new Error('No credit note.');
    // 1.1 cents on the total: none on the first line, and one on the second.
    const data = [
      { ...line, taxes: (line.taxes ?? []).map((item) => ({ ...item, amount: 0 })) },
      other,
    ];
    const total_taxes = [{ ...tax, amount: 1 }];
    account.notes[0] = { ...note, lines: { data, has_more: false }, total: 21, total_taxes };
    const vat = await account.load({ vatDueOn: 'debit' });
    expect(vat.issues).toEqual([]);
    expect(vat.totals).toMatchObject([{ rate: '5.5', taxAmount: 55, correctedTaxAmount: 1 }]);
  });

  it('knows from the invoice that a rate was not applied, also for a few cents', async () => {
    const account = new Account();
    // Stripe keeps the rate on the lines of a customer it does not tax.
    const kept = taxRate(5.5, { id: 'txr_kept', metadata: {} });
    const waived = { customer_tax_exempt: 'reverse', customer_address: { country: 'BE' } } as const;
    account.bill('in_1', '2026-12-05', [{ amount: 1_000, rate: kept }], waived);
    const [invoice] = account.invoices;
    if (!invoice) throw new Error('No invoice.');
    const untaxed = (taxes: (typeof invoice)['total_taxes']) =>
      (taxes ?? []).map((tax) => ({ ...tax, amount: 0 }));
    account.invoices[0] = {
      ...invoice,
      total: 1_000,
      total_taxes: untaxed(invoice.total_taxes),
      lines: {
        data: invoice.lines.data.map((line) => ({ ...line, taxes: untaxed(line.taxes ?? []) })),
        has_more: false,
      },
    };
    account.credit(
      'in_1',
      '2026-12-31',
      [5, 5].map((amount) => ({ amount, rate: kept })),
    );
    const vat = await account.load({ vatDueOn: 'debit', end: '2027-01-31' });
    expect(vat.issues).toEqual([]);
    expect(vat.totals).toMatchObject([
      { treatment: 'reverse_charge', taxableAmount: 1_000, correctedTaxableAmount: 10 },
    ]);
  });

  it('subtracts the discount of a credited line without VAT', async () => {
    const account = new Account();
    const belgian = { customer_address: { country: 'BE', postal_code: '1000' } };
    const service = (from: string, to: string) =>
      ({ amount: 10_000, discount: 1_000, rate: REVERSE, period: [from, to] }) as const;
    account.bill(
      'in_1',
      '2026-11-01',
      [service('2026-11-01', '2026-11-30'), service('2026-12-01', '2026-12-31')],
      { ...belgian, customer_tax_exempt: 'reverse' },
    );
    account.credit(
      'in_1',
      '2026-12-31',
      [{ amount: 10_000, discount: 1_000, rate: null }],
      {},
      [1],
    );
    const vat = await account.load();
    expect(vat.issues).toEqual([]);
    expect(vat.entries.map((item) => [item.date, item.corrects, item.taxableAmount])).toEqual([
      ['2026-12-31', null, 9_000],
      ['2026-12-31', '2026-12-31', -9_000],
    ]);
  });

  it.each(['receipt', 'debit'] as const)(
    'leaves no VAT on an invoice that was credited in full, whatever its lines: %s',
    async (vatDueOn) => {
      const day = fc.integer({ min: 0, max: 200 }).map((days) => {
        const start = Date.parse('2026-10-01') + days * 86_400_000;
        return [start, start + 30 * 86_400_000].map((ms) =>
          new Date(ms).toISOString().slice(0, 10),
        );
      });
      const line = fc.record({
        amount: fc.integer({ min: 1, max: 100_000 }),
        rate: fc.constantFrom(DE, FR, own('taxable', 'FR', 5.5)),
        period: day.map(([start = '', end = '']) => [start, end] as const),
      });
      await fc.assert(
        fc.asyncProperty(
          fc.array(line, { minLength: 1, maxLength: 5 }),
          fc.nat(5),
          fc.boolean(),
          async (lines, cut, isPaid) => {
            const account = new Account();
            const paid = isPaid ? ([['2027-05-20']] as const) : [];
            account.bill('in_1', '2026-10-15', lines, german, paid);
            const kept = lines.map((item, index) => ({ item, index }));
            const halves = [kept.slice(0, cut), kept.slice(cut)].filter((half) => half.length > 0);
            halves.forEach((half, number) => {
              const date = `2027-06-0${number + 1}`;
              const id = `cn_${number}`;
              const credited = half.map(({ item }) => item);
              account.credit(
                'in_1',
                date,
                credited,
                { id },
                half.map(({ index }) => index),
              );
              const note = account.notes.at(-1);
              if (!note) return;
              const refund = { amount_refunded: note.total, refund: `re_${number}` };
              const change = isPaid ? { refunds: [refund] } : { pre_payment_amount: note.total };
              account.notes[number] = { ...note, ...change };
              if (isPaid) {
                account.refund('in_1', date, note.total);
                const last = account.refunds.at(-1);
                if (last) account.refunds[number] = { ...last, id: `re_${number}` };
              }
            });
            const vat = await account.load({ vatDueOn, start: '2026-01-01', end: '2027-12-31' });
            expect(vat.issues).toEqual([]);
            const left = new Map<string, number>();
            for (const { rate, jurisdiction, taxableAmount, taxAmount } of vat.entries) {
              const key = `${jurisdiction} ${rate}`;
              left.set(key, (left.get(key) ?? 0) + taxableAmount + taxAmount);
            }
            expect([...left.values()].filter((amount) => amount !== 0)).toEqual([]);
          },
        ),
      );
    },
  );
});
