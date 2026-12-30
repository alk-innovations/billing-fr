import { afterEach, describe, expect, it, vi } from 'vitest';
import { DraftInvoiceTax, StripeTaxRates } from '../../../src/stripe/index.ts';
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
    expect(again).toMatchObject({ status: 'up_to_date', linesToClear: [] });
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
    expect(plan).toMatchObject({ status: 'change', linesToClear: ['il_book'] });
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
    await drafts.apply(await drafts.plan(id, decide('DE', undefined, 'DE123456788')));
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
    const empty = stripe.addInvoice({ lines: [], default_tax_rates: [manualRate()] });
    const plan = await drafts.plan(empty.id, decide('GP'));
    expect(plan).toMatchObject({ status: 'change', taxBehavior: 'exclusive' });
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

  it('clears long invoices in several requests, on the right account', async () => {
    const { stripe, drafts } = setup('acct_1');
    const lines = Array.from({ length: 150 }, (_, index) => ({ id: `il_${index}`, amount: 100 }));
    const { id } = stripe.addInvoice({ default_tax_rates: [manualRate()], lines });
    await drafts.apply(await drafts.plan(id, decide('GP')));
    expect(stripe.writes.slice(-2)).toEqual([
      'invoices.updateLines 100',
      'invoices.updateLines 50',
    ]);
    expect(new Set(stripe.requestOptions.map((options) => options?.stripeAccount))).toEqual(
      new Set(['acct_1']),
    );
  });
});
