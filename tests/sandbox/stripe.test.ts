import { setTimeout as wait } from 'node:timers/promises';
import {
  loadStripeCreditNote,
  loadStripeInvoice,
  loadStripePayments,
  mapStripeDocument,
} from '@alk-innovations/billing-fr/invoicing';
import {
  loadStripeVatReturn,
  StripeAdapter,
  type TaxBehavior,
  toTaxCustomer,
} from '@alk-innovations/billing-fr/stripe';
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
const now = Math.floor(today.getTime() / 1000);
const calendarDay = (date: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(date);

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

  /** Gives a clock that can move forward, and deletes it with everything it holds. */
  async function withClock(
    run: (clock: string, advanceTo: (time: number) => Promise<void>) => Promise<void>,
  ) {
    const { id } = await stripe.testHelpers.testClocks.create({ frozen_time: now });
    try {
      await run(id, async (time) => {
        await stripe.testHelpers.testClocks.advance(id, { frozen_time: time });
        // Stripe renews everything on the way. It takes from ten seconds to more than a minute. Not
        // `expect.poll`: it does not know its test when several run at once.
        for (let attempt = 0; attempt < 80; attempt += 1) {
          await wait(1500);
          const { status } = await stripe.testHelpers.testClocks.retrieve(id);
          if (status === 'ready') return;
        }
        throw new Error('The clock of Stripe did not move in two minutes.');
      });
    } finally {
      // Refused while the clock moves, and that would hide why the test failed. Stripe deletes it later.
      await stripe.testHelpers.testClocks.del(id).catch(() => undefined);
    }
  }

  it.concurrent('keeps the rate on a renewal', async () => {
    await withClock(async (clock, advanceTo) => {
      const customer = await stripe.customers.create({
        name: 'Exemple Client SARL',
        address: { line1: '1 rue de l’Exemple', city: 'Exemple', country: 'GP' },
        payment_method: 'pm_card_visa',
        invoice_settings: { default_payment_method: 'pm_card_visa' },
        test_clock: clock,
      });
      const decision = await decide(customer.id);
      const taxRate = await adapter.taxRates.ensure(decision, 'exclusive');
      const price = await priceOf(1000, 'exclusive');
      const subscription = await stripe.subscriptions.create({
        customer: customer.id,
        items: [{ price: price.id }],
        default_tax_rates: [taxRate.id],
      });
      await advanceTo(now + 33 * 24 * 3600);

      const invoices = await stripe.invoices.list({ subscription: subscription.id });
      expect(invoices.data.map(({ billing_reason, total }) => [billing_reason, total])).toEqual([
        ['subscription_cycle', 1085],
        ['subscription_create', 1085],
      ]);
      expect((await convert(invoices.data[0]?.id ?? '', decision)).status).toBe('valid');
    });
  }, 180_000);

  it.concurrent('gives a paused subscription its rate before it resumes', async () => {
    await withClock(async (clock, advanceTo) => {
      const customer = await stripe.customers.create({
        name: 'Exemple Client SARL',
        address: { line1: '1 rue de l’Exemple', city: 'Exemple', country: 'GP' },
        test_clock: clock,
      });
      const price = await priceOf(1000, 'exclusive');
      const { id } = await stripe.subscriptions.create({
        customer: customer.id,
        items: [{ price: price.id }],
        trial_period_days: 1,
        trial_settings: { end_behavior: { missing_payment_method: 'pause' } },
      });
      await advanceTo(now + 2 * 24 * 3600);
      expect((await stripe.subscriptions.retrieve(id)).status).toBe('paused');

      const decision = await decide(customer.id);
      await adapter.subscriptions.apply(await adapter.subscriptions.plan(id, decision));
      expect((await adapter.subscriptions.plan(id, decision)).status).toBe('up_to_date');
      const { data } = await stripe.invoiceItems.list({ customer: customer.id, pending: true });
      expect(data).toEqual([]);
    });
  }, 180_000);

  it.concurrent('corrects a renewal before it is issued', async () => {
    await withClock(async (clock, advanceTo) => {
      const price = await priceOf(1000, 'exclusive');
      const inParis = { line1: '1 rue de l’Exemple', city: 'Paris', postal_code: '75001' };
      const subscribe = async (params: Partial<Stripe.SubscriptionCreateParams>) => {
        const customer = await stripe.customers.create({
          name: 'Exemple Client SARL',
          address: { ...inParis, country: 'FR' },
          payment_method: 'pm_card_visa',
          invoice_settings: { default_payment_method: 'pm_card_visa' },
          test_clock: clock,
        });
        const subscription = await stripe.subscriptions.create({
          customer: customer.id,
          items: [{ price: price.id }],
          ...params,
        });
        return { customer: customer.id, subscription };
      };
      const taxRate = await adapter.taxRates.ensure(
        resolveVat({
          seller: { country: 'FR', vatStatus: 'taxable' },
          customer: { type: 'company', address: { country: 'FR', postalCode: '75001' } },
          serviceType: 'saas',
          transactionDate: today,
        }) as DeterminedTaxDecision,
        'exclusive',
      );
      // The rate of the item hides the rate of the subscription.
      const [moved, held] = await Promise.all([
        subscribe({
          default_tax_rates: [taxRate.id],
          items: [
            { price: price.id, tax_rates: [taxRate.id] },
            { price: (await priceOf(500, 'exclusive')).id },
          ],
        }),
        subscribe({ default_tax_rates: [taxRate.id] }),
      ]);
      const renewal = moved.subscription.items.data[0]?.current_period_end ?? 0;
      await advanceTo(renewal + 120);

      const draftOf = async (subscription: string) => {
        const { data } = await stripe.invoices.list({ subscription, limit: 1 });
        expect(data[0]).toMatchObject({ status: 'draft', billing_reason: 'subscription_cycle' });
        return data[0]?.id ?? '';
      };
      const [draft, waiting] = await Promise.all([
        draftOf(moved.subscription.id),
        draftOf(held.subscription.id),
      ]);
      await stripe.customers.update(moved.customer, {
        address: { line1: '1 rue de l’Exemple', city: 'Pointe-à-Pitre', country: 'GP' },
      });
      const plan = await adapter.draftInvoices.plan(draft, await decide(moved.customer));
      expect(plan).toMatchObject({ status: 'change', current: { percentages: [20] } });
      await adapter.draftInvoices.apply(plan);
      const again = await adapter.draftInvoices.plan(draft, await decide(moved.customer));
      expect(again.status).toBe('up_to_date');
      // What to do when nobody knows the VAT yet.
      await stripe.invoices.update(waiting, { auto_advance: false });

      await advanceTo(renewal + 2 * 3600);
      const [issued, notIssued] = await Promise.all([
        stripe.invoices.retrieve(draft),
        stripe.invoices.retrieve(waiting),
      ]);
      expect(issued).toMatchObject({
        status: 'paid',
        total: 1628,
        customer_address: { country: 'GP' },
      });
      expect(notIssued.status).toBe('draft');
    });
  }, 300_000);

  it.concurrent('keeps the VAT of a sale that is given back', async () => {
    await withClock(async (clock, advanceTo) => {
      const customer = await stripe.customers.create({
        name: 'Exemple Client SARL',
        address: {
          line1: '1 rue de l’Exemple',
          city: 'Paris',
          postal_code: '75001',
          country: 'FR',
        },
        payment_method: 'pm_card_visa',
        invoice_settings: { default_payment_method: 'pm_card_visa' },
        test_clock: clock,
      });
      const paris = await adapter.taxRates.ensure(await decide(customer.id), 'exclusive');
      const [large, small] = await Promise.all([
        priceOf(10_000, 'exclusive'),
        priceOf(8000, 'exclusive'),
      ]);
      const subscription = await stripe.subscriptions.create({
        customer: customer.id,
        items: [{ price: large.id }],
        default_tax_rates: [paris.id],
      });
      const [item] = subscription.items.data;
      await advanceTo(now + 20 * 24 * 3600);
      await stripe.subscriptions.update(subscription.id, {
        items: [{ id: item?.id ?? '', price: small.id }],
      });
      await advanceTo((item?.current_period_end ?? 0) + 120);

      await stripe.customers.update(customer.id, {
        address: { line1: '1 rue de l’Exemple', city: 'Pointe-à-Pitre', country: 'GP' },
      });
      const decision = await decide(customer.id);
      const { data } = await stripe.invoices.list({ subscription: subscription.id, limit: 1 });
      const id = data[0]?.id ?? '';
      const plan = await adapter.draftInvoices.plan(id, decision);
      expect(plan).toMatchObject({ status: 'change', issues: [] });
      expect(plan.linesToChange).toHaveLength(2);
      await adapter.draftInvoices.apply(plan);
      await stripe.invoices.finalizeInvoice(id);

      const converted = await convert(id, decision);
      expect(converted.status).toBe('valid');
      const amounts = converted.invoice?.vatBreakdown.map(({ rate, taxableAmount }) => [
        rate,
        Math.sign(taxableAmount),
      ]);
      expect(new Map(amounts as [string, number][])).toEqual(
        new Map([
          ['20', -1],
          ['8.5', 1],
        ]),
      );
    });
  }, 300_000);

  it.concurrent('gives a rate to an invoice that belongs to no subscription', async () => {
    const customer = await newCustomer({ country: 'MQ', postal_code: '97200' });
    const invoice = await stripe.invoices.create({ customer: customer.id, auto_advance: false });
    const id = invoice.id ?? '';
    const paris = await adapter.taxRates.ensure(
      await decide((await newCustomer({ country: 'FR', postal_code: '75001' })).id),
      'exclusive',
    );
    // More lines than Stripe accepts in one request, each with a rate of its own.
    const line = { amount: 100, description: 'Exemple', tax_rates: [paris.id] };
    for (const length of [50, 10]) {
      await stripe.invoices.addLines(id, { lines: Array.from({ length }, () => line) });
    }
    const decision = await decide(customer.id);
    const plan = await adapter.draftInvoices.plan(id, decision);
    expect(plan.linesToChange).toHaveLength(60);
    await adapter.draftInvoices.apply(plan);

    const issued = await stripe.invoices.finalizeInvoice(id);
    expect(issued.total_taxes).toMatchObject([{ taxable_amount: 6000 }]);
    expect((await adapter.draftInvoices.plan(id, decision)).status).toBe('up_to_date');
  });

  it('changes the rate of a Checkout Session while the customer types an address', async () => {
    const price = await priceOf(1000, 'exclusive');
    const customer = await newCustomer({ country: 'GP', postal_code: '97110' });
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      ui_mode: 'elements',
      return_url: 'https://example.com/done',
      line_items: [{ price: price.id, quantity: 1 }],
      expand: ['line_items'],
    });
    expect(session.amount_total).toBe(1000);
    const taxRate = await adapter.taxRates.ensure(await decide(customer.id), 'exclusive');
    const updated = await stripe.checkout.sessions.update(session.id, {
      line_items: (session.line_items?.data ?? []).map(({ id, quantity }) => ({
        id,
        quantity: quantity ?? 1,
        tax_rates: [taxRate.id],
      })),
    });
    expect(updated.amount_total).toBe(1085);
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

  it.concurrent('totals the VAT to declare from what Stripe recorded', async () => {
    const paris = await newCustomer({ country: 'FR', postal_code: '75001' });
    const reunion = await newCustomer({ country: 'FR', postal_code: '97400' });
    const bill = async (customer: Stripe.Customer, amount: number, behavior: TaxBehavior) => {
      const rate = await adapter.taxRates.ensure(await decide(customer.id), behavior);
      const { id } = await stripe.invoices.create({
        customer: customer.id,
        auto_advance: false,
        default_tax_rates: [rate.id],
        pending_invoice_items_behavior: 'exclude',
      });
      await stripe.invoiceItems.create({
        customer: customer.id,
        invoice: id,
        amount,
        currency: 'eur',
        tax_behavior: behavior,
      });
      return stripe.invoices.finalizeInvoice(id);
    };
    const [paid, included, elsewhere, unpaid] = await Promise.all([
      bill(paris, 10_000, 'exclusive'),
      bill(reunion, 10_850, 'inclusive'),
      bill(paris, 5_000, 'exclusive'),
      bill(paris, 7_000, 'exclusive'),
    ]);
    await Promise.all([
      stripe.invoices.pay(paid.id),
      stripe.invoices.pay(included.id),
      stripe.invoices.pay(elsewhere.id, { paid_out_of_band: true }),
    ]);
    const [line] = paid.lines.data;
    if (!line) throw new Error('A line is expected');
    const lines = [
      { type: 'invoice_line_item' as const, invoice_line_item: line.id, amount: 1_000 },
    ];
    const refunded = await stripe.creditNotes.create({
      invoice: paid.id,
      lines,
      refund_amount: 1_200,
    });
    const outside = await stripe.creditNotes.create({
      invoice: elsewhere.id,
      amount: 600,
      out_of_band_amount: 600,
    });

    const day = calendarDay(today);
    const read = async (vatDueOn: 'receipt' | 'debit') => {
      // The other tests bill at the same time, with dates of their own.
      const vat = await loadStripeVatReturn(stripe, {
        start: day,
        end: day,
        vatDueOn,
        lookbackDays: 1,
      });
      const own = [paid, included, elsewhere, unpaid, refunded, outside].map(({ id }) => id);
      return {
        amounts: vat.entries
          .filter(({ saleId }) => own.includes(saleId))
          .map((e) => [e.jurisdiction, e.taxableAmount, e.taxAmount])
          .sort((a, b) => Number(a[2]) - Number(b[2])),
        issues: vat.issues.filter(({ documentId }) => own.includes(documentId)),
      };
    };
    const receipt = await read('receipt');
    const debit = await read('debit');
    expect(receipt).toEqual({
      amounts: [
        ['FR', -1_000, -200],
        ['FR', -500, -100],
        ['RE', 10_000, 850],
        ['FR', 5_000, 1_000],
        ['FR', 10_000, 2_000],
      ],
      issues: [],
    });
    expect(debit).toEqual({
      amounts: [
        ['FR', -1_000, -200],
        ['RE', 10_000, 850],
        ['FR', 5_000, 1_000],
        ['FR', 7_000, 1_400],
        ['FR', 10_000, 2_000],
      ],
      // Stripe records no VAT on a credit note made for an amount.
      issues: [{ code: 'VAT_NOT_EXPLAINED', documentId: outside.id }],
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
