import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DraftInvoiceTax,
  type StripeTaxRateLike,
  StripeTaxRates,
} from '../../../src/stripe/index.ts';
import { resolveVat, type TaxDecision } from '../../../src/tax/index.ts';
import { FakeStripe, manualRate } from '../../support/fake-stripe.ts';

const decide = (country: string, postalCode?: string, vatNumber?: string): TaxDecision =>
  resolveVat({
    seller: { country: 'FR', vatStatus: 'taxable' },
    customer: {
      type: 'company',
      address: { country, postalCode },
      ...(vatNumber && {
        vatNumber,
        vatNumberValidation: { status: 'valid', vatNumber, checkedAt: null, source: 'test' },
      }),
    },
    serviceType: 'saas',
    transactionDate: '2026-12-29',
  });

function setup(stripeAccount?: string) {
  const stripe = new FakeStripe();
  const options = { stripe, ...(stripeAccount && { stripeAccount }) };
  const taxRates = new StripeTaxRates(options);
  return { stripe, drafts: new DraftInvoiceTax({ ...options, taxRates }) };
}

const codes = (plan: { issues: readonly { code: string }[] }) =>
  plan.issues.map((issue) => issue.code);

/** What each line would charge. */
async function percentages(stripe: FakeStripe, id: string): Promise<number[]> {
  const found: number[] = [];
  for await (const { taxes } of stripe.invoices.listLineItems(id)) {
    for (const tax of taxes ?? []) {
      const rate = await stripe.taxRates.retrieve(tax.tax_rate_details?.tax_rate ?? '');
      found.push(rate.percentage);
    }
  }
  return found;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('DraftInvoiceTax', () => {
  it('gives a renewal the rate of the new address, in two steps', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({ default_tax_rates: [manualRate()] });
    const plan = await drafts.plan(id, decide('GP'));
    expect(plan).toMatchObject({
      status: 'change',
      invoiceId: id,
      taxBehavior: 'exclusive',
      current: { managedBy: 'tax_rates', percentages: [20] },
      taxRate: { status: 'to_create', params: { percentage: 8.5 } },
      issues: [],
    });
    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
    expect(stripe.writes).toEqual([]);

    expect(await drafts.apply(plan)).toEqual({ changed: true });
    expect(await percentages(stripe, id)).toEqual([8.5]);

    const again = await drafts.plan(id, decide('GP'));
    expect(again).toMatchObject({ status: 'up_to_date', linesToChange: [] });
    const writes = stripe.writes.length;
    expect(await drafts.apply(again)).toEqual({ changed: false });
    expect(stripe.writes).toHaveLength(writes);
  });

  it('changes a line whose own rate hides the rate of the invoice', async () => {
    const { stripe, drafts } = setup();
    // Stripe shows the same thing for both lines.
    const { id } = stripe.addInvoice({
      default_tax_rates: [manualRate()],
      lines: [
        { id: 'il_own', amount: 1000, rates: [manualRate()] },
        { id: 'il_default', amount: 500 },
      ],
    });
    await drafts.apply(await drafts.plan(id, decide('RE')));
    expect(await percentages(stripe, id)).toEqual([8.5, 8.5]);
  });

  it('only removes a different rate of a line when asked to', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({
      default_tax_rates: [manualRate()],
      lines: [
        { id: 'il_book', amount: 1000, rates: [manualRate({ id: 'txr_book', percentage: 5.5 })] },
        { id: 'il_saas', amount: 500 },
      ],
    });
    const refused = await drafts.plan(id, decide('FR', '75001'));
    expect(codes(refused)).toEqual(['LINE_TAX_RATES_WOULD_BE_REPLACED']);
    await expect(drafts.apply(refused)).rejects.toMatchObject({
      code: 'TAX_DECISION_NOT_APPLICABLE',
      details: { issues: 'LINE_TAX_RATES_WOULD_BE_REPLACED' },
    });
    const plan = await drafts.plan(id, decide('FR', '75001'), { replaceLineTaxRates: true });
    expect(plan).toMatchObject({ status: 'change', linesToChange: ['il_book'] });
    await drafts.apply(plan);
    expect(await percentages(stripe, id)).toEqual([20, 20]);
  });

  it('only turns Stripe Tax off when asked to', async () => {
    const { stripe, drafts } = setup();
    const nothing = manualRate({ id: 'txr_auto', percentage: 0 });
    const { id } = stripe.addInvoice({
      automatic_tax: { enabled: true },
      lines: [{ id: 'il_1', amount: 1000, automatic: nothing }],
    });
    const refused = await drafts.plan(id, decide('MQ'));
    expect(refused.current).toEqual({ managedBy: 'stripe_tax', percentages: [] });
    expect(codes(refused)).toEqual(['STRIPE_TAX_ENABLED']);

    await drafts.apply(await drafts.plan(id, decide('MQ'), { replaceStripeTax: true }));
    expect(stripe.invoiceStore.get(id)?.automatic_tax).toEqual({ enabled: false });
    expect(await percentages(stripe, id)).toEqual([8.5]);
    expect(stripe.writes).toEqual(['taxRates.create', 'invoices.update']);
  });

  it('asks whether the price contains the VAT when nothing says it', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice();
    const refused = await drafts.plan(id, decide('FR', '75001'));
    expect(refused).toMatchObject({ status: 'blocked', current: { managedBy: 'none' } });
    expect(codes(refused)).toEqual(['PRICE_TAX_BEHAVIOR_UNKNOWN']);

    const plan = await drafts.plan(id, decide('FR', '75001'), { taxBehavior: 'inclusive' });
    await drafts.apply(plan);
    expect(stripe.invoiceStore.get(id)?.default_tax_rates).toMatchObject([
      { percentage: 20, inclusive: true },
    ]);
  });

  it('never changes what the price contains', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({ default_tax_rates: [manualRate({ inclusive: true })] });
    const conflict = await drafts.plan(id, decide('GP'), { taxBehavior: 'exclusive' });
    expect(codes(conflict)).toEqual(['PRICE_TAX_BEHAVIOR_CONFLICT']);
    expect(await drafts.plan(id, decide('GP'))).toMatchObject({
      status: 'change',
      taxBehavior: 'inclusive',
    });

    const mixed = stripe.addInvoice({
      default_tax_rates: [manualRate()],
      lines: [
        { id: 'il_1', amount: 1000 },
        { id: 'il_2', amount: 1000, rates: [manualRate({ id: 'txr_in', inclusive: true })] },
      ],
    });
    expect(codes(await drafts.plan(mixed.id, decide('GP')))).toEqual([
      'PRICE_TAX_BEHAVIOR_MIXED',
      'LINE_TAX_RATES_WOULD_BE_REPLACED',
    ]);
    // Both are right for Paris: there is nothing to choose.
    expect((await drafts.plan(mixed.id, decide('FR', '75001'))).status).toBe('up_to_date');
  });

  it('keeps the reason of a sale without VAT', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({ default_tax_rates: [manualRate()] });
    await drafts.apply(await drafts.plan(id, decide('BE', undefined, 'BE0123456789')));
    expect(stripe.invoiceStore.get(id)?.default_tax_rates).toMatchObject([
      { percentage: 0, metadata: { billing_fr_treatment: 'reverse_charge' } },
    ]);
  });

  it('refuses a customer that Stripe exempts, and a decision that is not made', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({
      default_tax_rates: [manualRate()],
      customer_tax_exempt: 'reverse',
    });
    expect(codes(await drafts.plan(id, decide('GP')))).toEqual(['CUSTOMER_TAX_EXEMPT']);
    const plan = await drafts.plan(id, decide('BE'));
    expect(plan).toMatchObject({ status: 'blocked', taxRate: null });
    expect(codes(plan)).toEqual(['TAX_NOT_DETERMINED']);
  });

  it('leaves an issued invoice alone, and says so when its VAT is wrong', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({ status: 'open', default_tax_rates: [manualRate()] });
    expect((await drafts.plan(id, decide('MC'))).status).toBe('up_to_date');
    expect(codes(await drafts.plan(id, decide('GP')))).toEqual(['INVOICE_NOT_DRAFT']);
  });

  it('ignores free lines, and prepares the rate of an empty draft', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({ lines: [{ id: 'il_trial', amount: 0 }] });
    expect((await drafts.plan(id, decide('GP'))).status).toBe('up_to_date');
    const priced = await drafts.plan(id, decide('GP'), { taxBehavior: 'exclusive' });
    expect(priced.status).toBe('change');
    const empty = stripe.addInvoice({ lines: [], default_tax_rates: [manualRate()] });
    const plan = await drafts.plan(empty.id, decide('GP'));
    expect(plan).toMatchObject({ status: 'change', taxBehavior: 'exclusive' });
  });

  it('never says that an empty draft without a rate is right', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({ lines: [] });
    expect(codes(await drafts.plan(id, decide('FR', '75001')))).toEqual([
      'PRICE_TAX_BEHAVIOR_UNKNOWN',
    ]);
    await drafts.apply(await drafts.plan(id, decide('GP'), { taxBehavior: 'exclusive' }));
    expect(stripe.invoiceStore.get(id)?.default_tax_rates).toMatchObject([{ percentage: 8.5 }]);
    const issued = stripe.addInvoice({ lines: [], status: 'paid' });
    expect((await drafts.plan(issued.id, decide('GP'))).status).toBe('up_to_date');
  });

  it('asks what a price contains when only some lines say it', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({
      lines: [
        { id: 'il_1', amount: 1000, rates: [manualRate()] },
        { id: 'il_2', amount: 12000 },
      ],
    });
    const options = { replaceLineTaxRates: true };
    expect(codes(await drafts.plan(id, decide('FR', '75001'), options))).toEqual([
      'PRICE_TAX_BEHAVIOR_UNKNOWN',
    ]);
    const plan = await drafts.plan(id, decide('FR', '75001'), {
      ...options,
      taxBehavior: 'exclusive',
    });
    expect(plan).toMatchObject({ status: 'change', linesToChange: ['il_2'] });
  });

  it('follows the rate that Checkout put on every item', async () => {
    const { stripe, drafts } = setup();
    const paris = decide('FR', '75001');
    if (paris.status !== 'determined') return expect.unreachable();
    const ours = await new StripeTaxRates({ stripe }).ensure(paris, 'exclusive');
    const { id } = stripe.addInvoice({
      lines: [
        { id: 'il_1', amount: 1000, rates: [ours] },
        { id: 'il_2', amount: 500, rates: [ours] },
      ],
    });
    await drafts.apply(await drafts.plan(id, decide('GP')));
    expect(await percentages(stripe, id)).toEqual([8.5, 8.5]);

    // The seller chose this one: it may be the rate of the product.
    const book = stripe.addInvoice({
      lines: [{ id: 'il_b', amount: 9, rates: [manualRate({ id: 'txr_book', percentage: 5.5 })] }],
    });
    expect(codes(await drafts.plan(book.id, decide('GP')))).toEqual([
      'LINE_TAX_RATES_WOULD_BE_REPLACED',
    ]);
  });

  it('leaves the credit of a proration alone, with the VAT of its sale', async () => {
    const { stripe, drafts } = setup();
    const archived = manualRate({ id: 'txr_sale', active: false });
    const { id } = stripe.addInvoice({
      default_tax_rates: [manualRate()],
      lines: [
        { id: 'il_unused', amount: -6129, proration: true, rates: [archived] },
        { id: 'il_remaining', amount: 2452, proration: true },
        { id: 'il_next', amount: 4000 },
      ],
    });
    const plan = await drafts.plan(id, decide('GP'));
    expect(plan).toMatchObject({ status: 'change', linesToChange: ['il_remaining', 'il_next'] });
    await drafts.apply(plan);
    expect(await percentages(stripe, id)).toEqual([20, 8.5, 8.5]);
    expect((await drafts.plan(id, decide('GP'))).status).toBe('up_to_date');
  });

  it('asks a person when a credit would lose the VAT of its sale', async () => {
    const { stripe, drafts } = setup();
    const withStripeTax = (automatic: StripeTaxRateLike) =>
      stripe.addInvoice({
        automatic_tax: { enabled: true },
        lines: [
          { id: 'il_unused', amount: -6129, proration: true, automatic },
          { id: 'il_next', amount: 4000, automatic },
        ],
      }).id;
    const options = { replaceStripeTax: true };
    const automatic = manualRate({ id: 'txr_auto' });
    const paris = decide('FR', '75001');
    const other = await drafts.plan(withStripeTax(automatic), decide('GP'), options);
    expect(codes(other)).toEqual(['CREDIT_AT_ANOTHER_RATE']);
    expect((await drafts.plan(withStripeTax(automatic), paris, options)).status).toBe('change');
    // Stripe Tax shows the rate, but collects nothing without a registration.
    const notCollected = manualRate({ id: 'txr_none', effective_percentage: 0 });
    expect(codes(await drafts.plan(withStripeTax(notCollected), paris, options))).toEqual([
      'CREDIT_AT_ANOTHER_RATE',
    ]);

    const neverTaxed = stripe.addInvoice({
      lines: [
        { id: 'il_unused', amount: -6129, proration: true },
        { id: 'il_next', amount: 4000 },
      ],
    });
    const behavior = { taxBehavior: 'exclusive' } as const;
    expect(codes(await drafts.plan(neverTaxed.id, paris, behavior))).toEqual([
      'CREDIT_AT_ANOTHER_RATE',
    ]);
  });

  it('accepts a credit for a customer that Stripe exempts', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({
      default_tax_rates: [manualRate()],
      customer_tax_exempt: 'reverse',
      lines: [
        { id: 'il_unused', amount: -6129, proration: true },
        { id: 'il_next', amount: 4000 },
      ],
    });
    const plan = await drafts.plan(id, decide('BE', undefined, 'BE0123456789'));
    expect(plan).toMatchObject({ status: 'change', issues: [] });
  });

  it('never holds a renewal that is free', async () => {
    const { stripe, drafts } = setup();
    for (const settings of [
      {},
      { customer_tax_exempt: 'exempt' },
      { automatic_tax: { enabled: true } },
    ]) {
      const { id } = stripe.addInvoice({ lines: [{ id: 'il_free', amount: 0 }], ...settings });
      for (const decision of [decide('BE'), decide('GP')]) {
        expect(await drafts.plan(id, decision)).toMatchObject({ status: 'up_to_date', issues: [] });
      }
    }
  });

  it('judges an issued invoice on its lines only', async () => {
    const { stripe, drafts } = setup();
    const { id } = stripe.addInvoice({
      status: 'open',
      default_tax_rates: [manualRate()],
      lines: [{ id: 'il_1', amount: 10, rates: [manualRate({ id: 'txr_85', percentage: 8.5 })] }],
    });
    expect((await drafts.plan(id, decide('GP'))).status).toBe('up_to_date');
  });

  it('refuses a rule that ends before the invoice is issued', async () => {
    const { stripe, drafts } = setup();
    vi.useFakeTimers({ now: new Date('2026-12-31T22:30:00Z') });
    const { id } = stripe.addInvoice({
      default_tax_rates: [manualRate()],
      automatically_finalizes_at: Date.parse('2026-12-31T23:30:00Z') / 1000,
    });
    const plan = await drafts.plan(id, {
      ...decide('GP'),
      effectiveTo: '2026-12-31',
    } as TaxDecision);
    await expect(drafts.apply(plan)).rejects.toMatchObject({ code: 'TAX_PLAN_STALE' });
  });

  it('finishes a change that was interrupted', async () => {
    const { stripe, drafts } = setup();
    const lines = Array.from({ length: 70 }, (_, index) => ({
      id: `il_${index}`,
      amount: 100,
      rates: [manualRate()],
    }));
    const { id } = stripe.addInvoice({ default_tax_rates: [manualRate()], lines });
    const plan = await drafts.plan(id, decide('GP'));
    const { updateLines } = stripe.invoices;
    let calls = 0;
    stripe.invoices.updateLines = async (...args) => {
      calls += 1;
      stripe.failNextUpdateLines = calls === 2;
      return updateLines(...args);
    };
    await expect(drafts.apply(plan)).rejects.toThrow('Stripe is down');
    expect(new Set(await percentages(stripe, id))).toEqual(new Set([8.5, 20]));

    const rest = await drafts.plan(id, decide('GP'));
    expect(rest).toMatchObject({ status: 'change', issues: [] });
    expect(rest.linesToChange).toHaveLength(20);
    await drafts.apply(rest);
    expect(new Set(await percentages(stripe, id))).toEqual(new Set([8.5]));
  });

  it('refuses a plan when the invoice or the rule changed', async () => {
    const { stripe, drafts } = setup();
    const invoice = stripe.addInvoice({ default_tax_rates: [manualRate()] });
    const plan = await drafts.plan(invoice.id, decide('GP'));
    for (const change of [
      { status: 'open' },
      { lines: [...invoice.lines, { id: 'il_2', amount: 5 }] },
      { customer_tax_exempt: 'exempt' },
    ]) {
      stripe.invoiceStore.set(invoice.id, { ...invoice, ...change });
      await expect(drafts.apply(plan)).rejects.toMatchObject({ code: 'TAX_PLAN_STALE' });
    }
    stripe.invoiceStore.set(invoice.id, invoice);
    const ended = { ...plan, decision: { ...plan.decision, effectiveTo: '2026-01-31' } };
    await expect(drafts.apply(ended as typeof plan)).rejects.toMatchObject({
      code: 'TAX_PLAN_STALE',
    });
    expect(stripe.writes).toEqual([]);
  });

  it('changes long invoices in several requests, on the right account', async () => {
    const { stripe, drafts } = setup('acct_1');
    const lines = Array.from({ length: 70 }, (_, index) => ({ id: `il_${index}`, amount: 100 }));
    const { id } = stripe.addInvoice({ default_tax_rates: [manualRate()], lines });
    await drafts.apply(await drafts.plan(id, decide('GP')));
    expect(stripe.writes).toEqual([
      'taxRates.create',
      'invoices.updateLines 50',
      'invoices.updateLines 20',
      'invoices.update',
    ]);
    expect(new Set(stripe.requestOptions.map((options) => options?.stripeAccount))).toEqual(
      new Set(['acct_1']),
    );
  });
});
