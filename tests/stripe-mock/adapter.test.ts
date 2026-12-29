import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import {
  loadStripeCreditNote,
  loadStripeInvoice,
  loadStripePayments,
  mapStripeDocument,
} from '../../src/invoicing/index.ts';
import { StripeTaxRates, SubscriptionTax, toTaxCustomer } from '../../src/stripe/index.ts';
import { type DeterminedTaxDecision, resolveVat } from '../../src/tax/index.ts';
import { options } from '../support/stripe-documents.ts';

/**
 * Sends the requests of the adapters to stripe-mock, the server Stripe generates from its OpenAPI
 * specification. It checks the names and types of the parameters, and answers with fixtures. It has
 * no state and no billing engine, so these tests prove that Stripe understands the requests, not
 * that it bills as expected.
 */
const url = new URL(process.env['STRIPE_MOCK_URL'] ?? 'http://127.0.0.1:12111');
const stripe = new Stripe('sk_test_123', {
  host: url.hostname,
  port: url.port,
  protocol: 'http',
  maxNetworkRetries: 0,
});

const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'GP' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
}) as DeterminedTaxDecision;

const taxRates = new StripeTaxRates({ stripe });

describe('requests accepted by the Stripe specification', () => {
  it('rejects unknown parameters, so that the other tests mean something', async () => {
    await expect(
      stripe.taxRates.create({
        display_name: 'TVA',
        percentage: 20,
        inclusive: false,
        not_a_parameter: true,
      } as never),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('lists and creates tax rates', async () => {
    expect(await taxRates.find(decision, 'exclusive')).toMatchObject({ status: 'to_create' });
    expect(await taxRates.ensure(decision, 'exclusive')).toMatchObject({ object: 'tax_rate' });
  });

  it('reads and updates a subscription', async () => {
    const subscriptions = new SubscriptionTax({ stripe, taxRates });
    const plan = await subscriptions.plan('sub_123', decision, {
      taxBehavior: 'exclusive',
      replaceStripeTax: true,
      replaceItemTaxRates: true,
    });
    expect(plan.status).toBe('change');
    // The fixture has neither Stripe Tax nor item rates: send every parameter the adapter can use.
    const everything = {
      ...plan,
      current: { ...plan.current, managedBy: 'stripe_tax' as const },
      itemsToClear: ['si_123'],
    };
    expect(await subscriptions.apply(everything)).toEqual({ changed: true });
  });

  it('lists every subscription with its customer', async () => {
    const subscriptions = new SubscriptionTax({ stripe, taxRates });
    const plans = [];
    for await (const plan of subscriptions.planAll(
      (subscription) => {
        const { customer } = subscription;
        if (typeof customer === 'string' || customer.deleted) throw new Error('Not expanded');
        expect(toTaxCustomer(customer).address).toBeDefined();
        return decision;
      },
      { taxBehavior: 'exclusive' },
    )) {
      plans.push(plan);
    }
    expect(plans.length).toBeGreaterThan(0);
  });

  it('lists the payments of an invoice and their refunds', async () => {
    expect(await loadStripePayments(stripe, 'in_123')).toBeInstanceOf(Array);
    // The fixture has no payment intent: send both requests for refunds directly.
    for (const params of [{ payment_intent: 'pi_123' }, { charge: 'ch_123' }]) {
      for await (const refund of stripe.refunds.list({ ...params, limit: 100 })) {
        expect(refund.object).toBe('refund');
        break;
      }
    }
  });

  it('reads invoices and credit notes, with their lines and tax rates', async () => {
    const invoice = await loadStripeInvoice(stripe, 'in_123');
    expect(invoice).toMatchObject({ type: 'invoice', invoice: { object: 'invoice' } });
    const creditNote = await loadStripeCreditNote(stripe, 'cn_123');
    expect(creditNote).toMatchObject({
      type: 'credit_note',
      creditNote: { object: 'credit_note' },
      invoice: { object: 'invoice' },
    });
    // The fixtures are drafts in dollars: what matters is that they are read without failing.
    for (const document of [invoice, creditNote]) {
      expect(mapStripeDocument(document, options).status).toBe('invalid');
    }
  });
});
