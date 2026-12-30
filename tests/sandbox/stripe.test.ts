import {
  loadStripeCreditNote,
  loadStripeInvoice,
  loadStripePayments,
  mapStripeDocument,
} from '@alk-innovations/billing-fr/invoicing';
import { StripeAdapter, toTaxCustomer } from '@alk-innovations/billing-fr/stripe';
import {
  type DeterminedTaxDecision,
  frenchVatNumberFromSiren,
  resolveVat,
} from '@alk-innovations/billing-fr/tax';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { options } from '../support/stripe-documents.ts';

/**
 * Bills invented customers in a Stripe sandbox, to compare what Stripe really does with what the
 * library expects. Runs by hand, with STRIPE_SECRET_KEY set to the key of a sandbox.
 */
const key = process.env['STRIPE_SECRET_KEY'] ?? '';
if (key && !/^[rs]k_test_/.test(key)) throw new Error('Use a test key: these tests create data.');

const SIREN = '200000008';
const today = new Date();

describe.skipIf(!key)('Stripe sandbox', () => {
  const stripe = new Stripe(key || 'sk_test_none');
  const adapter = new StripeAdapter({ stripe });
  const created: string[] = [];

  afterAll(async () => {
    // Deleting a customer also cancels its subscriptions.
    await Promise.all(created.map((id) => stripe.customers.del(id)));
  });

  async function newCustomer(address: Stripe.AddressParam, vatNumber?: string) {
    const customer = await stripe.customers.create({
      name: 'Exemple Client SARL',
      email: 'client@example.com',
      address: { line1: '1 rue de l’Exemple', city: 'Exemple', ...address },
      payment_method: 'pm_card_visa',
      invoice_settings: { default_payment_method: 'pm_card_visa' },
      ...(vatNumber ? { tax_id_data: [{ type: 'eu_vat' as const, value: vatNumber }] } : {}),
    });
    created.push(customer.id);
    return customer;
  }

  const priceOf = (amount: number, taxBehavior: 'exclusive' | 'inclusive') =>
    stripe.prices.create({
      currency: 'eur',
      unit_amount: amount,
      tax_behavior: taxBehavior,
      recurring: { interval: 'month' },
      product_data: { name: 'Abonnement Exemple' },
    });

  async function decide(customerId: string): Promise<DeterminedTaxDecision> {
    const customer = await adapter.customer(customerId, { type: 'company', vatStatus: 'taxable' });
    const decision = resolveVat({
      seller: { country: 'FR', vatStatus: 'taxable' },
      customer,
      serviceType: 'saas',
      transactionDate: today,
    });
    if (decision.status !== 'determined') throw new Error(decision.reasonCode);
    return decision;
  }

  async function convert(id: string, decision: DeterminedTaxDecision) {
    const document = id.startsWith('cn_')
      ? await loadStripeCreditNote(stripe, id)
      : await loadStripeInvoice(stripe, id);
    return mapStripeDocument(document, {
      ...options,
      taxDecision: decision,
      buyer: { siren: SIREN, electronicAddress: { scheme: '0225', value: SIREN } },
    });
  }

  const latestInvoiceOf = (subscription: Stripe.Subscription) => {
    const invoice = subscription.latest_invoice;
    if (!invoice || typeof invoice === 'string') throw new Error('Expand latest_invoice');
    return invoice;
  };

  it.concurrent.each([
    ['Paris', { country: 'FR', postal_code: '75001' }, 20, 2388],
    ['Pointe-à-Pitre', { country: 'FR', postal_code: '97110' }, 8.5, 2159],
    ['Monaco', { country: 'MC', postal_code: '98000' }, 20, 2388],
    ['Cayenne', { country: 'FR', postal_code: '97300' }, 0, 1990],
  ])('bills a new subscription in %s', async (_place, address, percentage, total) => {
    const customer = await newCustomer(address, frenchVatNumberFromSiren(SIREN));
    const decision = await decide(customer.id);
    const taxRate = await adapter.taxRates.ensure(decision, 'exclusive');
    const price = await priceOf(1990, 'exclusive');
    const subscription = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: price.id }],
      default_tax_rates: [taxRate.id],
      expand: ['latest_invoice'],
    });
    const invoice = latestInvoiceOf(subscription);

    expect(taxRate.percentage).toBe(percentage);
    expect({ status: invoice.status, total: invoice.total }).toEqual({ status: 'paid', total });

    const mapping = await convert(invoice.id ?? '', decision);
    expect(mapping.issues.filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(mapping.invoice?.totals).toMatchObject({
      excludingVat: 1990,
      vat: total - 1990,
      includingVat: total,
      due: 0,
    });
    expect(await loadStripePayments(stripe, invoice.id ?? '')).toHaveLength(1);
  });

  it('finds the tax rate it created', async () => {
    const customer = await newCustomer({ country: 'RE', postal_code: '97400' });
    const decision = await decide(customer.id);
    const taxRate = await adapter.taxRates.ensure(decision, 'exclusive');

    expect((await new StripeAdapter({ stripe }).taxRates.ensure(decision, 'exclusive')).id).toBe(
      taxRate.id,
    );
  });

  it('converts a discount, a proration and a credit note', async () => {
    const customer = await newCustomer({ country: 'FR', postal_code: '97110' });
    const decision = await decide(customer.id);
    const taxRate = await adapter.taxRates.ensure(decision, 'exclusive');
    const price = await priceOf(3333, 'exclusive');
    const coupon = await stripe.coupons.create({ percent_off: 15, duration: 'forever' });
    const subscription = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: price.id, quantity: 3 }],
      discounts: [{ coupon: coupon.id }],
      default_tax_rates: [taxRate.id],
      expand: ['latest_invoice'],
    });
    const first = latestInvoiceOf(subscription);
    expect((await convert(first.id ?? '', decision)).status).toBe('valid');

    const changed = await stripe.subscriptions.update(subscription.id, {
      items: [{ id: subscription.items.data[0]?.id ?? '', quantity: 5 }],
      proration_behavior: 'always_invoice',
      expand: ['latest_invoice'],
    });
    const proration = latestInvoiceOf(changed);
    expect(proration.id).not.toBe(first.id);
    expect((await convert(proration.id ?? '', decision)).status).toBe('valid');

    const line = (await stripe.invoices.listLineItems(first.id ?? '')).data[0];
    const creditNote = await stripe.creditNotes.create({
      invoice: first.id ?? '',
      lines: [{ type: 'invoice_line_item', invoice_line_item: line?.id ?? '', quantity: 1 }],
      refund_amount: Math.round((first.total ?? 0) / 3),
    });
    const mapping = await convert(creditNote.id, decision);
    expect(mapping.issues.filter(({ severity }) => severity === 'error')).toEqual([]);
  });

  it('corrects the VAT of a subscription that exists, with prices that contain it', async () => {
    const customer = await newCustomer({ country: 'FR', postal_code: '97200' });
    const wrong = await stripe.taxRates.create({
      display_name: 'TVA',
      percentage: 20,
      inclusive: true,
    });
    const price = await priceOf(2400, 'inclusive');
    const subscription = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: price.id }],
      default_tax_rates: [wrong.id],
    });

    const decision = await decide(customer.id);
    const plan = await adapter.subscriptions.plan(subscription.id, decision);
    expect(plan).toMatchObject({ status: 'change', taxBehavior: 'inclusive' });
    if (plan.status === 'change') await adapter.subscriptions.apply(plan);

    expect((await adapter.subscriptions.plan(subscription.id, decision)).status).toBe('up_to_date');
    const preview = await stripe.invoices.createPreview({ subscription: subscription.id });
    expect(preview.total).toBe(2400);
    expect(preview.total_taxes?.[0]?.amount).toBe(188); // 24.00 - 24.00 / 1.085
  });

  it('keeps the rate on a renewal', async () => {
    const clock = await stripe.testHelpers.testClocks.create({
      frozen_time: Math.floor(today.getTime() / 1000),
    });
    try {
      const customer = await stripe.customers.create({
        name: 'Exemple Client SARL',
        address: { line1: '1 rue de l’Exemple', city: 'Exemple', country: 'GP' },
        payment_method: 'pm_card_visa',
        invoice_settings: { default_payment_method: 'pm_card_visa' },
        test_clock: clock.id,
      });
      const decision = await decide(customer.id);
      const taxRate = await adapter.taxRates.ensure(decision, 'exclusive');
      const price = await priceOf(1000, 'exclusive');
      const subscription = await stripe.subscriptions.create({
        customer: customer.id,
        items: [{ price: price.id }],
        default_tax_rates: [taxRate.id],
      });
      await stripe.testHelpers.testClocks.advance(clock.id, {
        frozen_time: Math.floor(today.getTime() / 1000) + 33 * 24 * 3600,
      });
      await expect
        .poll(async () => (await stripe.testHelpers.testClocks.retrieve(clock.id)).status, {
          interval: 2000,
          timeout: 50_000,
        })
        .toBe('ready');

      const invoices = await stripe.invoices.list({ subscription: subscription.id });
      expect(invoices.data.map(({ billing_reason, total }) => [billing_reason, total])).toEqual([
        ['subscription_cycle', 1085],
        ['subscription_create', 1085],
      ]);
      expect((await convert(invoices.data[0]?.id ?? '', decision)).status).toBe('valid');
    } finally {
      await stripe.testHelpers.testClocks.del(clock.id);
    }
  });

  describe('with Stripe Tax', () => {
    beforeAll(async () => {
      await stripe.tax.settings.update({
        defaults: { tax_behavior: 'exclusive', tax_code: 'txcd_10103001' }, // SaaS, for businesses
        head_office: {
          address: {
            line1: '1 rue de l’Exemple',
            postal_code: '75001',
            city: 'Paris',
            country: 'FR',
          },
        },
      });
      const { data } = await stripe.tax.registrations.list({ status: 'active' });
      if (!data.some(({ country }) => country === 'FR')) {
        await stripe.tax.registrations.create({
          country: 'FR',
          active_from: 'now',
          country_options: {
            fr: { type: 'standard', standard: { place_of_supply_scheme: 'standard' } },
          },
        });
      }
    });

    it.concurrent.each([
      ['Paris', { country: 'FR', postal_code: '75001' }, 200, 1200],
      ['Pointe-à-Pitre', { country: 'GP', postal_code: '97110' }, 0, 1085],
      ['Monaco', { country: 'MC', postal_code: '98000' }, 0, 1200],
    ])('takes over a subscription in %s', async (_place, address, stripeTax, total) => {
      const customer = await newCustomer(address);
      const price = await priceOf(1000, 'exclusive');
      const subscription = await stripe.subscriptions.create({
        customer: customer.id,
        items: [{ price: price.id }],
        automatic_tax: { enabled: true },
        expand: ['latest_invoice'],
      });
      expect((latestInvoiceOf(subscription).total ?? 0) - 1000).toBe(stripeTax);

      const decision = await decide(customer.id);
      const refused = await adapter.subscriptions.plan(subscription.id, decision);
      expect(refused.issues.map(({ code }) => code)).toEqual(['STRIPE_TAX_ENABLED']);

      const plan = await adapter.subscriptions.plan(subscription.id, decision, {
        replaceStripeTax: true,
      });
      if (plan.status !== 'change') throw new Error(plan.status);
      await adapter.subscriptions.apply(plan);

      const next = await stripe.invoices.createPreview({ subscription: subscription.id });
      expect([next.automatic_tax.enabled, next.total]).toEqual([false, total]);
    });
  });

  it('reads the address and the VAT number of a customer', async () => {
    const vatNumber = frenchVatNumberFromSiren(SIREN);
    const { id } = await newCustomer({ country: 'FR', postal_code: '75001' }, vatNumber);
    const customer = await stripe.customers.retrieve(id, { expand: ['tax_ids'] });
    if (customer.deleted) throw new Error('Deleted');

    expect(toTaxCustomer(customer, { type: 'company' })).toMatchObject({
      vatNumber,
      address: { country: 'FR', postalCode: '75001' },
    });
  });
});
