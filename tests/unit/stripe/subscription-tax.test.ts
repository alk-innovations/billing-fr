import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertOneTaxSystem,
  StripeTaxRates,
  SubscriptionTax,
  taxManagementOf,
} from '../../../src/stripe/index.ts';
import { resolveVat, type TaxDecision } from '../../../src/tax/index.ts';
import { FakeStripe, item, manualRate } from '../../support/fake-stripe.ts';

const decide = (country: string, postalCode?: string): TaxDecision =>
  resolveVat({
    seller: { country: 'FR', vatStatus: 'taxable' },
    customer: { type: 'company', address: { country, postalCode } },
    serviceType: 'saas',
    transactionDate: '2026-12-29',
  });

function setup(stripeAccount?: string) {
  const stripe = new FakeStripe();
  const options = { stripe, ...(stripeAccount && { stripeAccount }) };
  const taxRates = new StripeTaxRates(options);
  return { stripe, taxRates, subscriptions: new SubscriptionTax({ ...options, taxRates }) };
}

const codes = (plan: { issues: readonly { code: string }[] }) =>
  plan.issues.map((issue) => issue.code);

afterEach(() => {
  vi.useRealTimers();
});

describe('SubscriptionTax', () => {
  it('moves a subscription to the rate of Guadeloupe, in two steps', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add({ default_tax_rates: [manualRate()] });
    const plan = await subscriptions.plan(id, decide('FR', '97110'));
    expect(plan).toMatchObject({
      status: 'change',
      subscriptionId: id,
      customerId: 'cus_1',
      taxBehavior: 'exclusive',
      current: { managedBy: 'tax_rates', percentages: [20] },
      taxRate: { status: 'to_create', params: { percentage: 8.5 } },
      issues: [],
    });
    // A plan can be stored and reviewed before it is applied.
    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
    expect(stripe.writes).toEqual([]);

    expect(await subscriptions.apply(plan)).toEqual({ changed: true });
    expect(stripe.writes).toEqual(['taxRates.create', 'subscriptions.update']);
    expect(stripe.store.get(id)?.default_tax_rates).toMatchObject([{ percentage: 8.5 }]);

    const again = await subscriptions.plan(id, decide('GP'));
    expect(again.status).toBe('up_to_date');
    expect(await subscriptions.apply(again)).toEqual({ changed: false });
    expect(stripe.writes).toHaveLength(2);
  });

  it('leaves a subscription that already charges the right VAT alone', async () => {
    const { stripe, subscriptions } = setup();
    const onItem = stripe.add({
      items: { data: [item('si_1', 'exclusive', [manualRate()])], has_more: false },
    });
    expect((await subscriptions.plan(onItem, decide('MC'))).status).toBe('up_to_date');
  });

  it('gives a rate to a subscription without tax', async () => {
    const { stripe, subscriptions } = setup();
    const plan = await subscriptions.plan(stripe.add(), decide('FR', '75001'));
    expect(plan).toMatchObject({ status: 'change', current: { managedBy: 'none' } });
  });

  it('changes a paused subscription, which refuses proration_behavior', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add({ status: 'paused', default_tax_rates: [] });
    const plan = await subscriptions.plan(id, decide('GP'), { taxBehavior: 'exclusive' });
    expect(await subscriptions.apply(plan)).toEqual({ changed: true });
    expect(stripe.store.get(id)).toMatchObject({
      status: 'paused',
      default_tax_rates: [{ percentage: 8.5 }],
    });
  });

  it('creates no proration for a subscription that resumes while the rate is created', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add({ status: 'paused' });
    const plan = await subscriptions.plan(id, decide('GP'), { taxBehavior: 'exclusive' });
    const create = stripe.taxRates.create;
    vi.spyOn(stripe.taxRates, 'create').mockImplementationOnce(async (...args) => {
      stripe.store.set(id, { ...stripe.add(), id, status: 'active' });
      return create(...args);
    });
    const update = vi.spyOn(stripe.subscriptions, 'update');
    await subscriptions.apply(plan);
    expect(update.mock.calls[0]?.[1]).toMatchObject({ proration_behavior: 'none' });
  });

  it('only turns Stripe Tax off when asked to', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add({ automatic_tax: { enabled: true } });
    const refused = await subscriptions.plan(id, decide('RE'));
    expect(refused).toMatchObject({ status: 'blocked', current: { managedBy: 'stripe_tax' } });
    expect(codes(refused)).toEqual(['STRIPE_TAX_ENABLED']);
    await expect(subscriptions.apply(refused)).rejects.toMatchObject({
      code: 'TAX_DECISION_NOT_APPLICABLE',
      details: { issues: 'STRIPE_TAX_ENABLED' },
    });
    expect(stripe.writes).toEqual([]);

    await subscriptions.apply(
      await subscriptions.plan(id, decide('RE'), { replaceStripeTax: true }),
    );
    expect(stripe.store.get(id)).toMatchObject({
      automatic_tax: { enabled: false },
      default_tax_rates: [{ percentage: 8.5 }],
    });
  });

  it('only removes the rates of single items when asked to', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add({
      default_tax_rates: [manualRate()],
      items: {
        data: [
          item('si_book', 'exclusive', [manualRate({ percentage: 5.5 })]),
          item('si_saas', 'exclusive'),
        ],
        has_more: false,
      },
    });
    const refused = await subscriptions.plan(id, decide('FR', '75001'));
    expect(codes(refused)).toEqual(['ITEM_TAX_RATES_WOULD_BE_REPLACED']);
    expect(refused.current.percentages).toEqual([5.5, 20]);

    const plan = await subscriptions.plan(id, decide('FR', '75001'), { replaceItemTaxRates: true });
    expect(plan).toMatchObject({ status: 'change', itemsToClear: ['si_book'] });
    await subscriptions.apply(plan);
    expect(stripe.store.get(id)?.items.data[0]?.tax_rates).toEqual([]);
  });

  it('asks whether prices contain the VAT when nothing says it', async () => {
    const { stripe, subscriptions } = setup();
    const unspecified = stripe.add({
      items: { data: [item('a', 'unspecified')], has_more: false },
    });
    expect(codes(await subscriptions.plan(unspecified, decide('RE')))).toEqual([
      'PRICE_TAX_BEHAVIOR_UNKNOWN',
    ]);
    const chosen = await subscriptions.plan(unspecified, decide('RE'), {
      taxBehavior: 'inclusive',
    });
    expect(chosen).toMatchObject({ status: 'change', taxBehavior: 'inclusive' });

    const fromRate = stripe.add({
      default_tax_rates: [manualRate({ inclusive: true })],
      items: { data: [item('a', null)], has_more: false },
    });
    expect((await subscriptions.plan(fromRate, decide('RE'))).taxBehavior).toBe('inclusive');

    const contradictory = stripe.add({
      default_tax_rates: [manualRate(), manualRate({ inclusive: true })],
      items: { data: [item('a', null)], has_more: false },
    });
    expect(codes(await subscriptions.plan(contradictory, decide('RE')))).toEqual([
      'PRICE_TAX_BEHAVIOR_UNKNOWN',
    ]);

    const mixed = stripe.add({
      items: { data: [item('a', 'inclusive'), item('b', 'exclusive')], has_more: false },
    });
    expect(codes(await subscriptions.plan(mixed, decide('RE')))).toEqual([
      'PRICE_TAX_BEHAVIOR_MIXED',
    ]);
  });

  it('refuses ended or scheduled subscriptions, and undetermined decisions', async () => {
    const { stripe, subscriptions } = setup();
    const ended = stripe.add({ status: 'canceled' });
    const expired = stripe.add({ status: 'incomplete_expired' });
    const scheduled = stripe.add({ schedule: 'sub_sched_1' });
    expect(codes(await subscriptions.plan(ended, decide('RE')))).toEqual(['SUBSCRIPTION_ENDED']);
    expect(codes(await subscriptions.plan(expired, decide('RE')))).toEqual(['SUBSCRIPTION_ENDED']);
    expect(codes(await subscriptions.plan(scheduled, decide('RE')))).toEqual([
      'SUBSCRIPTION_HAS_SCHEDULE',
    ]);
    // Stripe only accepts metadata and default_source on these.
    const incomplete = stripe.add({ status: 'incomplete' });
    expect(codes(await subscriptions.plan(incomplete, decide('RE')))).toEqual([
      'SUBSCRIPTION_INCOMPLETE',
    ]);
    const undecided = await subscriptions.plan(stripe.add(), decide('BE'));
    expect(undecided).toMatchObject({ status: 'blocked', taxRate: null });
    expect(codes(undecided)).toEqual(['TAX_NOT_DETERMINED']);
  });

  it('refuses prices and tax rates that disagree on what the customer pays', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add({ default_tax_rates: [manualRate({ inclusive: true })] });
    const refused = await subscriptions.plan(id, decide('FR', '75001'));
    expect(refused.status).toBe('blocked');
    expect(codes(refused)).toEqual(['PRICE_TAX_BEHAVIOR_CONFLICT']);
    const kept = await subscriptions.plan(id, decide('FR', '75001'), { taxBehavior: 'inclusive' });
    expect(kept.status).toBe('up_to_date');
  });

  it('never lets the option change what the customer pays', async () => {
    const { stripe, subscriptions } = setup();
    const inclusive = { data: [item('a', 'inclusive')], has_more: false };
    const byStripeTax = stripe.add({ automatic_tax: { enabled: true }, items: inclusive });
    const silent = { data: [item('a', null)], has_more: false };
    const byRate = stripe.add({
      default_tax_rates: [manualRate({ inclusive: true })],
      items: silent,
    });
    for (const subscription of [byStripeTax, byRate]) {
      const plan = await subscriptions.plan(subscription, decide('RE'), {
        replaceStripeTax: true,
        taxBehavior: 'exclusive',
      });
      expect(plan).toMatchObject({ status: 'blocked', taxBehavior: 'inclusive' });
      expect(codes(plan)).toEqual(['PRICE_TAX_BEHAVIOR_CONFLICT']);
    }
    // The option says the same thing, or there is nothing to change.
    const same = { replaceStripeTax: true, taxBehavior: 'inclusive' } as const;
    expect((await subscriptions.plan(byStripeTax, decide('RE'), same)).status).toBe('change');
    const right = await subscriptions.plan(byRate, decide('FR', '75001'), {
      taxBehavior: 'exclusive',
    });
    expect(right).toMatchObject({ status: 'up_to_date', issues: [] });
  });

  it('refuses a customer that Stripe exempts when VAT is due', async () => {
    const { stripe, subscriptions } = setup();
    for (const taxExempt of ['reverse', 'exempt']) {
      const { id } = stripe.add({
        customer: { id: 'cus_1', tax_exempt: taxExempt },
        default_tax_rates: [manualRate()],
      });
      const plan = await subscriptions.plan(id, decide('FR', '75001'));
      expect(plan.status).toBe('blocked');
      expect(codes(plan)).toEqual(['CUSTOMER_TAX_EXEMPT']);
      // No VAT is due in Mayotte: the exemption changes nothing.
      expect(codes(await subscriptions.plan(id, decide('YT')))).toEqual([]);
    }
  });

  it('reads the customer again when it was not expanded', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add({
      customer: { id: 'cus_1', tax_exempt: 'reverse' },
      default_tax_rates: [manualRate()],
    });
    const received = { ...stripe.add(), id, customer: 'cus_1' };
    expect(codes(await subscriptions.plan(received, decide('FR', '75001')))).toEqual([
      'CUSTOMER_TAX_EXEMPT',
    ]);
  });

  it('accepts prices of both kinds when each item has the right rate', async () => {
    const { stripe, subscriptions } = setup();
    const items = {
      data: [
        item('a', 'inclusive', [manualRate({ inclusive: true })]),
        item('b', 'exclusive', [manualRate()]),
      ],
      has_more: false,
    };
    const right = await subscriptions.plan(stripe.add({ items }), decide('FR', '75001'));
    expect(right).toMatchObject({ status: 'up_to_date', issues: [] });
    const wrong = await subscriptions.plan(stripe.add({ items }), decide('RE'));
    expect(codes(wrong)).toEqual(['PRICE_TAX_BEHAVIOR_MIXED']);
  });

  it('corrects a wrong default rate even when every item has the right one', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add({
      default_tax_rates: [manualRate()],
      items: {
        data: [item('a', 'exclusive', [manualRate({ percentage: 8.5 })])],
        has_more: false,
      },
    });
    const plan = await subscriptions.plan(id, decide('GP'));
    expect(plan).toMatchObject({ status: 'change', itemsToClear: [] });
    await subscriptions.apply(plan);
    expect(stripe.store.get(id)?.default_tax_rates).toMatchObject([{ percentage: 8.5 }]);
  });

  it('refuses a plan whose rule has ended', async () => {
    const { stripe, subscriptions } = setup();
    const decision = resolveVat({
      seller: { country: 'FR', vatStatus: 'taxable', overseasConsumerRate: 'european_france' },
      customer: { type: 'individual', address: { country: 'RE' } },
      serviceType: 'saas',
      transactionDate: '2026-12-29',
    });
    expect(decision).toMatchObject({ rate: 20, effectiveTo: '2026-12-31' });
    const plan = await subscriptions.plan(stripe.add().id, decision);
    vi.useFakeTimers({ now: new Date('2027-01-04T10:00:00Z') });
    await expect(subscriptions.apply(plan)).rejects.toMatchObject({ code: 'TAX_PLAN_STALE' });
    vi.setSystemTime(new Date('2026-12-31T10:00:00Z'));
    expect(await subscriptions.apply(plan)).toEqual({ changed: true });
  });

  it('refuses a plan made before another change', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add();
    const plan = await subscriptions.plan(id, decide('RE'));
    stripe.store.set(id, { ...stripe.add(), id, automatic_tax: { enabled: true } });
    await expect(subscriptions.apply(plan)).rejects.toMatchObject({ code: 'TAX_PLAN_STALE' });
    expect(stripe.writes).toEqual([]);
  });

  it('reads every item of a long subscription', async () => {
    const { stripe, subscriptions } = setup();
    const { id } = stripe.add({ items: { data: [item('si_1')], has_more: true } });
    stripe.allItems.set(id, [
      item('si_1'),
      item('si_11', 'exclusive', [manualRate({ percentage: 10 })]),
    ]);
    const plan = await subscriptions.plan(id, decide('RE'), { replaceItemTaxRates: true });
    expect(plan.itemsToClear).toEqual(['si_11']);
  });

  it('reviews every subscription without writing', async () => {
    const { stripe, subscriptions } = setup('acct_1');
    stripe.add({ customer: { id: 'cus_re' }, automatic_tax: { enabled: true } });
    stripe.add({ customer: { id: 'cus_be' } });
    const plans = [];
    for await (const plan of subscriptions.planAll(
      ({ customer }) =>
        decide(typeof customer === 'object' && customer.id === 'cus_re' ? 'RE' : 'BE'),
      { replaceStripeTax: true },
    )) {
      plans.push([plan.customerId, plan.status]);
    }
    expect(plans).toEqual([
      ['cus_re', 'change'],
      ['cus_be', 'blocked'],
    ]);
    expect(stripe.writes).toEqual([]);
    expect(new Set(stripe.requestOptions.map((options) => options?.stripeAccount))).toEqual(
      new Set(['acct_1']),
    );
  });
});

describe('tax configuration', () => {
  it('tells who calculates the tax', () => {
    const stripe = new FakeStripe();
    expect(taxManagementOf(stripe.add({ automatic_tax: { enabled: true } }))).toBe('stripe_tax');
    expect(taxManagementOf(stripe.add({ default_tax_rates: [manualRate()] }))).toBe('tax_rates');
    expect(taxManagementOf(stripe.add({ default_tax_rates: null }))).toBe('none');
  });

  it('refuses Stripe Tax together with tax rates, wherever they are', () => {
    const automatic = { automatic_tax: { enabled: true } };
    for (const [params, path] of [
      [{ default_tax_rates: ['txr_1'] }, 'default_tax_rates'],
      [{ line_items: [{}, { tax_rates: ['txr_1'] }] }, 'line_items[1].tax_rates'],
      [
        { subscription_data: { default_tax_rates: ['txr_1'] } },
        'subscription_data.default_tax_rates',
      ],
    ] as const) {
      expect(() => assertOneTaxSystem({ ...automatic, ...params })).toThrowError(
        expect.objectContaining({ code: 'INCOMPATIBLE_TAX_CONFIGURATION', details: { path } }),
      );
      const allowed = { automatic_tax: { enabled: false }, ...params };
      expect(assertOneTaxSystem(allowed)).toBe(allowed);
    }
    const stripeTax = { ...automatic, default_tax_rates: [], customer: null };
    expect(assertOneTaxSystem(stripeTax)).toBe(stripeTax);
  });
});
