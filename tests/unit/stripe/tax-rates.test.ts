import { describe, expect, it } from 'vitest';
import { isTaxRateFor, StripeTaxRates } from '../../../src/stripe/index.ts';
import {
  type DeterminedTaxDecision,
  resolveTax,
  type SellerTaxProfile,
  type TaxCustomer,
} from '../../../src/tax/index.ts';
import { FakeStripe, manualRate } from '../../support/fake-stripe.ts';

const seller: SellerTaxProfile = {
  country: 'FR',
  vatStatus: 'taxable',
  euConsumerSales: { taxedIn: 'customer_country', collectedThrough: 'union_oss' },
};

function decide(country: string, type: TaxCustomer['type'] = 'company'): DeterminedTaxDecision {
  const postalCode = country === 'FR' ? '75001' : undefined;
  const decision = resolveTax({
    seller,
    customer: { type, address: { country, postalCode } },
    serviceType: 'saas',
    transactionDate: '2026-12-29',
  });
  if (decision.status !== 'determined') throw new Error(decision.message);
  return decision;
}

describe('StripeTaxRates', () => {
  it('creates a rate once and reuses it', async () => {
    const stripe = new FakeStripe();
    const taxRates = new StripeTaxRates({ stripe });
    const [first, second] = await Promise.all([
      taxRates.ensure(decide('FR'), 'exclusive'),
      taxRates.ensure(decide('MC'), 'exclusive'),
    ]);
    expect(second).toBe(first);
    // Another process, later: it recognizes the rate by its metadata.
    expect((await new StripeTaxRates({ stripe }).ensure(decide('FR'), 'exclusive')).id).toBe(
      first.id,
    );
    expect(stripe.writes).toEqual(['taxRates.create']);
    expect(stripe.rates.get(first.id)?.params).toEqual({
      display_name: 'TVA',
      percentage: 20,
      inclusive: false,
      country: 'FR',
      jurisdiction: 'France',
      tax_type: 'vat',
      metadata: {
        stripe_france_rate: 'v1:taxable:FR:20:exclusive',
        stripe_france_treatment: 'taxable',
      },
    });
  });

  it('gives each overseas territory, price type and country its own rate', async () => {
    const stripe = new FakeStripe();
    const taxRates = new StripeTaxRates({ stripe });
    await taxRates.ensure(decide('GP'), 'exclusive');
    await taxRates.ensure(decide('MQ'), 'exclusive');
    await taxRates.ensure(decide('RE'), 'exclusive');
    await taxRates.ensure(decide('RE'), 'inclusive');
    await taxRates.ensure(decide('BE', 'individual'), 'inclusive');
    expect(
      [...stripe.rates.values()].map(({ params }) => [
        params.country,
        params.jurisdiction,
        params.percentage,
        params.inclusive,
      ]),
    ).toEqual([
      ['FR', 'Guadeloupe', 8.5, false],
      ['FR', 'Martinique', 8.5, false],
      ['FR', 'La Réunion', 8.5, false],
      ['FR', 'La Réunion', 8.5, true],
      ['BE', 'Belgique', 21, true],
    ]);
  });

  it('keeps the reason of a sale without VAT', async () => {
    const stripe = new FakeStripe();
    const taxRates = new StripeTaxRates({ stripe });
    const outside = await taxRates.ensure(decide('US'), 'exclusive');
    expect((await taxRates.ensure(decide('YT'), 'exclusive')).id).toBe(outside.id);
    const reverseCharge = resolveTax({
      seller,
      customer: {
        type: 'company',
        address: { country: 'BE' },
        vatNumber: 'BE0123456789',
        vatNumberValidation: {
          status: 'valid',
          vatNumber: 'BE0123456789',
          checkedAt: '2026-12-29T10:00:00.000Z',
          source: 'vies',
        },
      },
      serviceType: 'saas',
      transactionDate: '2026-12-29',
    });
    await taxRates.ensure(reverseCharge as DeterminedTaxDecision, 'exclusive');
    expect([...stripe.rates.values()].map(({ params }) => params)).toMatchObject([
      {
        display_name: 'TVA non applicable',
        percentage: 0,
        metadata: { stripe_france_treatment: 'outside_scope' },
      },
      {
        display_name: 'Autoliquidation',
        percentage: 0,
        metadata: { stripe_france_treatment: 'reverse_charge' },
      },
    ]);
    expect([...stripe.rates.values()][0]?.params).not.toHaveProperty('country');
  });

  it('writes nothing when it only looks', async () => {
    const stripe = new FakeStripe();
    const taxRates = new StripeTaxRates({ stripe });
    expect(await taxRates.find(decide('GP'), 'exclusive')).toMatchObject({
      status: 'to_create',
      params: { percentage: 8.5 },
    });
    expect(stripe.writes).toEqual([]);
    const taxRate = await taxRates.ensure(decide('GP'), 'exclusive');
    expect(await taxRates.find(decide('GP'), 'exclusive')).toEqual({ status: 'found', taxRate });
  });

  it('replaces a rate that was archived, even within the life of the idempotency key', async () => {
    const stripe = new FakeStripe();
    const { id } = await new StripeTaxRates({ stripe }).ensure(decide('GP'), 'exclusive');
    const rate = stripe.rates.get(id);
    if (rate) rate.active = false;
    const replacement = await new StripeTaxRates({ stripe }).ensure(decide('GP'), 'exclusive');
    expect(replacement).toMatchObject({ active: true });
    expect(replacement.id).not.toBe(id);
  });

  it('notices that a rate was archived since the last call', async () => {
    const stripe = new FakeStripe();
    const taxRates = new StripeTaxRates({ stripe });
    const { id } = await taxRates.ensure(decide('GP'), 'exclusive');
    const rate = stripe.rates.get(id);
    if (rate) rate.active = false;
    expect(await taxRates.ensure(decide('GP'), 'exclusive')).toMatchObject({ active: true });
  });

  it('gets the same rate when two processes create it at once', async () => {
    const stripe = new FakeStripe();
    const rates = await Promise.all(
      [1, 2, 3].map(() => new StripeTaxRates({ stripe }).ensure(decide('GP'), 'exclusive')),
    );
    expect(new Set(rates.map((rate) => rate.id)).size).toBe(1);
    expect(stripe.writes).toHaveLength(1);
  });

  it('tries again after a failure', async () => {
    const stripe = new FakeStripe();
    stripe.failNextWrite = true;
    const taxRates = new StripeTaxRates({ stripe });
    await expect(taxRates.ensure(decide('GP'), 'exclusive')).rejects.toThrow('Stripe is down');
    expect(await taxRates.ensure(decide('GP'), 'exclusive')).toMatchObject({ percentage: 8.5 });
  });

  it('works on a connected account, with your own labels', async () => {
    const stripe = new FakeStripe();
    const taxRates = new StripeTaxRates({
      stripe,
      stripeAccount: 'acct_1',
      displayName: ({ jurisdiction, percentage }) => `VAT ${jurisdiction} ${percentage}%`,
    });
    const { id } = await taxRates.ensure(decide('GP'), 'exclusive');
    expect(stripe.rates.get(id)?.params.display_name).toBe('VAT GP 8.5%');
    expect(stripe.requestOptions).toEqual([
      { stripeAccount: 'acct_1' },
      {
        stripeAccount: 'acct_1',
        idempotencyKey: expect.stringMatching(/^stripe-france-tax-rate-[0-9a-f]{32}$/),
      },
    ]);
  });

  it('refuses a decision that is not determined, or that would charge 0% as a tax', async () => {
    const taxRates = new StripeTaxRates({ stripe: new FakeStripe() });
    const undecided = resolveTax({
      seller,
      customer: { address: { country: 'BE' } },
      serviceType: 'saas',
      transactionDate: '2026-12-29',
    });
    const broken = { ...decide('FR'), rate: null };
    for (const decision of [undecided, broken]) {
      await expect(taxRates.ensure(decision as never, 'exclusive')).rejects.toMatchObject({
        code: 'TAX_DECISION_NOT_APPLICABLE',
      });
    }
  });
});

describe('isTaxRateFor', () => {
  it('accepts a rate made by hand that charges the same VAT', () => {
    expect(isTaxRateFor(manualRate(), decide('FR'), 'exclusive')).toBe(true);
    expect(isTaxRateFor(manualRate({ country: null }), decide('FR'), 'exclusive')).toBe(true);
    const guadeloupe = manualRate({ percentage: 8.5, country: 'GP', metadata: null });
    expect(isTaxRateFor(guadeloupe, decide('GP'), 'exclusive')).toBe(true);
  });

  it('refuses another percentage, price type or country', () => {
    expect(isTaxRateFor(manualRate({ percentage: 19.6 }), decide('FR'), 'exclusive')).toBe(false);
    expect(isTaxRateFor(manualRate({ inclusive: true }), decide('FR'), 'exclusive')).toBe(false);
    expect(isTaxRateFor(manualRate({ country: 'SK' }), decide('FR'), 'exclusive')).toBe(false);
    // 20% as well, but owed to Bulgaria.
    const bulgaria = decide('BG', 'individual');
    expect(bulgaria.rate).toBe(20);
    expect(isTaxRateFor(manualRate({ country: null }), bulgaria, 'exclusive')).toBe(false);
    expect(isTaxRateFor(manualRate({ country: 'BG' }), bulgaria, 'exclusive')).toBe(true);
  });

  it('refuses a 0% rate made by hand, because it does not say why', () => {
    const zero = manualRate({ percentage: 0, country: null });
    expect(isTaxRateFor(zero, decide('US'), 'exclusive')).toBe(false);
  });
});
