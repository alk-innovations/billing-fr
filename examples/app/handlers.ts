import type { StripeFrance } from '@alk-innovations/stripe-france';
import {
  type CustomerTaxFacts,
  type SubscriptionTaxPlan,
  toTaxCustomer,
} from '@alk-innovations/stripe-france/stripe';
import type { TaxDecision } from '@alk-innovations/stripe-france/tax';
import { mayAffectTax, type WebhookHandlers } from '@alk-innovations/stripe-france/webhooks';
import type Stripe from 'stripe';
import type { Sale, SaleStore } from './sales.ts';

export interface Dependencies {
  readonly stripe: Stripe;
  readonly billing: StripeFrance;
  readonly sales: SaleStore;
  /** Legal form and VAT status, which Stripe does not know. */
  readonly customerFacts: (customerId: string) => Promise<CustomerTaxFacts>;
  /** Shows someone a subscription whose VAT should change. */
  readonly onTaxChange: (plan: SubscriptionTaxPlan) => Promise<void>;
}

const idOf = (value: string | { readonly id: string }) =>
  typeof value === 'string' ? value : value.id;

/** Every handler can run twice for the same event: nothing is sent twice. */
export function createHandlers(dependencies: Dependencies): WebhookHandlers {
  const { stripe, billing, sales, customerFacts, onTaxChange } = dependencies;

  async function decide(customerId: string, date: Date): Promise<TaxDecision> {
    const customer = await stripe.customers.retrieve(customerId, { expand: ['tax_ids'] });
    if (customer.deleted) throw new Error('This customer was deleted.');
    return billing.tax.resolve({
      customer: toTaxCustomer(customer, await customerFacts(customerId)),
      serviceType: 'saas',
      transactionDate: date,
    });
  }

  async function send(sale: Sale): Promise<void> {
    const review = (note: string) => sales.save({ ...sale, status: 'review', note });
    if (!sale.decision) return review('The VAT could not be decided.');

    const prepared = await billing.invoices.prepare(sale.stripeId, { decision: sale.decision });
    if (prepared.status === 'undetermined') return review(prepared.route.message);
    if (prepared.status === 'invalid') {
      const codes = prepared.issues.map(({ code }) => code);
      // The invoice of a trial, for example.
      if (codes.includes('NOTHING_INVOICED')) return sales.save({ ...sale, status: 'done' });
      return review(codes.join(', '));
    }

    // Errors are not caught: the inbox tries the event again later.
    const result = await billing.invoices.submit(prepared);
    switch (result.status) {
      case 'submitted':
        return sales.save({
          ...sale,
          status: 'done',
          providerReference: result.providerReference,
        });
      case 'reported':
        return sales.save({ ...sale, status: 'done' });
      case 'in_progress':
        throw new Error('Another attempt is not settled yet.');
      default:
        return review(`The submission answered ${result.status}.`);
    }
  }

  async function reportPayments(invoiceId: string): Promise<void> {
    const sale = await sales.find(invoiceId);
    if (sale?.status === 'review') return;
    // Stripe does not deliver events in order.
    if (sale?.status !== 'done') throw new Error('The invoice was not sent yet.');
    if (!sale.decision) return;
    const prepared = await billing.invoices.prepare(invoiceId, { decision: sale.decision });
    if (prepared.status !== 'ready') return;
    for (const payment of await billing.invoices.payments(invoiceId)) {
      const { status } = await billing.invoices.reportPayment(
        prepared,
        payment,
        sale.providerReference ?? undefined,
      );
      if (status === 'in_progress') throw new Error('Another attempt is not settled yet.');
      if (status === 'conflict') {
        await sales.save({ ...sale, status: 'review', note: `Payment ${payment.id} changed.` });
        return;
      }
    }
  }

  async function reportRefund(refundId: string): Promise<void> {
    const refund = await stripe.refunds.retrieve(refundId);
    if (refund.status !== 'succeeded' || !refund.payment_intent) return;
    const payments = stripe.invoicePayments.list({
      payment: { type: 'payment_intent', payment_intent: idOf(refund.payment_intent) },
    });
    for await (const { invoice } of payments) await reportPayments(idOf(invoice));
  }

  async function reviewSubscriptions(customerId: string): Promise<void> {
    const decision = await decide(customerId, new Date());
    for await (const { id } of stripe.subscriptions.list({ customer: customerId })) {
      const plan = await billing.subscriptions.plan(id, decision);
      if (plan.status !== 'up_to_date') await onTaxChange(plan);
    }
  }

  return {
    'invoice.finalized': async ({ objectId, customerId, created }) => {
      if (!objectId || !customerId) return;
      const known = await sales.find(objectId);
      if (known && known.status !== 'new') return;
      if (known) return send(known);
      const decision = await decide(customerId, new Date(created * 1000));
      const sale: Sale = {
        stripeId: objectId,
        decision: decision.status === 'determined' ? decision : null,
        status: 'new',
        providerReference: null,
        note: null,
      };
      await sales.save(sale);
      await send(sale);
    },

    'credit_note.created': async ({ objectId }) => {
      if (!objectId) return;
      const known = await sales.find(objectId);
      if (known && known.status !== 'new') return;
      const creditNote = await stripe.creditNotes.retrieve(objectId);
      const original = await sales.find(idOf(creditNote.invoice));
      if (!original) throw new Error('The invoice was not sent yet.');
      // A credit note follows the VAT of the invoice it corrects, even if the customer has moved.
      const sale: Sale = {
        stripeId: objectId,
        decision: original.decision,
        status: 'new',
        providerReference: null,
        note: null,
      };
      await sales.save(sale);
      await send(sale);
    },

    'invoice_payment.paid': async ({ objectId }) => {
      if (!objectId) return;
      const { invoice } = await stripe.invoicePayments.retrieve(objectId);
      await reportPayments(idOf(invoice));
    },
    'refund.created': async ({ objectId }) => (objectId ? reportRefund(objectId) : undefined),
    'refund.updated': async ({ objectId }) => (objectId ? reportRefund(objectId) : undefined),

    'customer.updated': async (event) => {
      if (mayAffectTax(event) && event.customerId) await reviewSubscriptions(event.customerId);
    },
    'customer.tax_id.created': async ({ customerId }) =>
      customerId ? reviewSubscriptions(customerId) : undefined,
    'customer.tax_id.updated': async ({ customerId }) =>
      customerId ? reviewSubscriptions(customerId) : undefined,
    'customer.tax_id.deleted': async ({ customerId }) =>
      customerId ? reviewSubscriptions(customerId) : undefined,
  };
}
