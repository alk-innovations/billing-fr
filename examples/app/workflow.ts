import type { BillingFR } from '@alk-innovations/billing-fr';
import type { PaymentInput } from '@alk-innovations/billing-fr/invoicing';
import {
  type CustomerTaxFacts,
  type DraftInvoiceTaxPlan,
  type SubscriptionTaxPlan,
  toTaxCustomer,
} from '@alk-innovations/billing-fr/stripe';
import type { TaxDecision } from '@alk-innovations/billing-fr/tax';
import { mayAffectTax, type WebhookHandlers } from '@alk-innovations/billing-fr/webhooks';
import type Stripe from 'stripe';
import type { Sale, SaleStore } from './sales.ts';

export interface Dependencies {
  readonly stripe: Stripe;
  readonly billing: BillingFR;
  readonly sales: SaleStore;
  /** Legal form and VAT status, which Stripe does not know. */
  readonly customerFacts: (customerId: string) => Promise<CustomerTaxFacts>;
  /** Shows someone a subscription whose VAT should change. */
  readonly onTaxChange: (plan: SubscriptionTaxPlan) => Promise<void>;
  /** Shows someone a renewal that Stripe will not issue until its VAT is known. */
  readonly onDraftHeld: (plan: DraftInvoiceTaxPlan) => Promise<void>;
}

export interface Workflow {
  /** For the worker. When one throws, the inbox tries the event again later. */
  readonly handlers: WebhookHandlers;
  /**
   * Call it when someone has fixed what the `note` of a sale in `review` says. Sends the sale, then
   * reports the payments received in the meantime. If it throws, call it again.
   */
  readonly resume: (stripeId: string) => Promise<void>;
}

const idOf = (value: string | { readonly id: string }) =>
  typeof value === 'string' ? value : value.id;
const isCreditNote = (stripeId: string) => stripeId.startsWith('cn_');

/** Every step can run twice for the same document: nothing is sent twice. */
export function createWorkflow(dependencies: Dependencies): Workflow {
  const { stripe, billing, sales, customerFacts, onTaxChange, onDraftHeld } = dependencies;

  async function decide(customerId: string, date: Date): Promise<TaxDecision> {
    const customer = await stripe.customers.retrieve(customerId, { expand: ['tax_ids'] });
    if (customer.deleted) throw new Error('This customer was deleted.');
    const decision = await billing.tax.resolve({
      customer: toTaxCustomer(customer, await customerFacts(customerId)),
      serviceType: 'saas',
      transactionDate: date,
    });
    if (
      decision.status === 'missing_information' &&
      decision.reasonCode === 'VAT_NUMBER_VALIDATION_UNAVAILABLE'
    ) {
      const check = decision.evidence.find(({ type }) => type === 'vat_number_validation');
      const reason = check && 'reason' in check ? check.reason : 'not_checked';
      // An outage ends by itself: it is worth another try. These need someone.
      if (reason === 'request_refused' || reason === 'unexpected_response') return decision;
      throw new Error(`The VAT number could not be checked yet: ${reason}.`);
    }
    return decision;
  }

  async function decideInvoice(invoiceId: string): Promise<TaxDecision> {
    const { customer, status_transitions } = await stripe.invoices.retrieve(invoiceId);
    if (!customer || !status_transitions.finalized_at) throw new Error('Not a finalized invoice.');
    return decide(idOf(customer), new Date(status_transitions.finalized_at * 1000));
  }

  async function send(stripeId: string): Promise<void> {
    let sale: Sale = (await sales.find(stripeId)) ?? {
      stripeId,
      decision: null,
      prepared: null,
      status: 'new',
      providerReference: null,
      note: null,
    };
    const save = async (changes: Partial<Sale>) => {
      sale = { ...sale, ...changes };
      await sales.save(sale);
    };
    const review = (note: string) => save({ status: 'review', note });

    let { decision, prepared } = sale;
    if (!decision && isCreditNote(stripeId)) {
      const creditNote = await stripe.creditNotes.retrieve(stripeId);
      const original = await sales.find(idOf(creditNote.invoice));
      // The platform must have the invoice first, and Stripe does not deliver events in order.
      if (!original || original.status === 'new') throw new Error('The invoice was not sent yet.');
      if (original.status === 'review') return review('Its invoice is waiting for someone.');
      // A credit note follows the VAT of the invoice it corrects, even if the customer has moved.
      decision = original.decision;
    }
    if (!decision) {
      const answer = await decideInvoice(stripeId);
      if (answer.status !== 'determined') return review(answer.message);
      decision = answer;
    }
    if (!prepared) {
      const answer = await billing.invoices.prepare(stripeId, { decision });
      if (answer.status === 'undetermined') return review(answer.route.message);
      if (answer.status === 'invalid') {
        const codes = answer.issues.map(({ code }) => code);
        // The invoice of a trial, for example.
        if (codes.includes('NOTHING_INVOICED')) return save({ status: 'done', decision });
        await save({ decision });
        return review(codes.join(', '));
      }
      prepared = answer;
    }
    // Saved before sending: another attempt sends the same thing.
    await save({ decision, prepared });

    const result = await billing.invoices.submit(prepared);
    switch (result.status) {
      case 'submitted':
        return save({ status: 'done', providerReference: result.providerReference });
      case 'reported':
        return save({ status: 'done' });
      case 'in_progress':
        throw new Error('Another attempt is not settled yet.');
      default:
        return review(`The submission answered ${result.status}.`);
    }
  }

  async function sendOnce(stripeId: string): Promise<void> {
    const known = await sales.find(stripeId);
    if (!known || known.status === 'new') await send(stripeId);
  }

  async function report(sale: Sale, payment: PaymentInput): Promise<void> {
    // Nothing was invoiced.
    if (!sale.prepared) return;
    // Written first, to know later that it may have been reported.
    await sales.addPayment(payment.id, sale.stripeId);
    const { status } = await billing.invoices.reportPayment(
      // Not prepared again: the customer may have joined the directory since.
      sale.prepared,
      payment,
      sale.providerReference ?? undefined,
    );
    if (status === 'in_progress') throw new Error('Another attempt is not settled yet.');
    if (status === 'conflict') {
      await sales.save({ ...sale, status: 'review', note: `Payment ${payment.id} changed.` });
    }
  }

  async function reportPayments(invoiceId: string): Promise<void> {
    const sale = await sales.find(invoiceId);
    // `resume` reports them.
    if (sale?.status === 'review') return;
    if (sale?.status !== 'done') throw new Error('The invoice was not sent yet.');
    for (const payment of await billing.invoices.payments(invoiceId)) await report(sale, payment);
  }

  async function reportRefund(refundId: string): Promise<void> {
    const refund = await stripe.refunds.retrieve(refundId);
    if (refund.status !== 'succeeded' || !refund.payment_intent) return;
    const payments = stripe.invoicePayments.list({
      payment: { type: 'payment_intent', payment_intent: idOf(refund.payment_intent) },
    });
    for await (const { invoice } of payments) await reportPayments(idOf(invoice));
  }

  /** The bank refused a refund that had succeeded: the money came back. */
  async function cancelRefund(refundId: string, date: Date): Promise<void> {
    const invoiceId = await sales.invoiceOf(refundId);
    const sale = invoiceId ? await sales.find(invoiceId) : null;
    // It was never reported.
    if (!sale) return;
    const { amount, created } = await stripe.refunds.retrieve(refundId);
    // Both, in case the first report was interrupted. What was reported is not reported again.
    await report(sale, { id: refundId, date: new Date(created * 1000), amount: -amount });
    await report(sale, { id: `${refundId}_failed`, date, amount });
  }

  /** Stripe leaves about an hour to correct a renewal before it charges it. */
  async function reviewRenewal(invoiceId: string): Promise<void> {
    const invoice = await stripe.invoices.retrieve(invoiceId);
    const { customer, status, billing_reason: reason } = invoice;
    // Other drafts belong to whoever made them, and may sell something else.
    if (!customer || status !== 'draft' || reason !== 'subscription_cycle') return;
    // The rate may change at midnight, before Stripe issues it.
    const issuedAt = invoice.automatically_finalizes_at;
    const decision = await decide(
      idOf(customer),
      issuedAt ? new Date(issuedAt * 1000) : new Date(),
    );
    const plan = await billing.draftInvoices.plan(invoiceId, decision);
    // Not moved yet: see `subscriptions.planAll`.
    if (plan.current.managedBy === 'stripe_tax') return;
    if (plan.status === 'change') await billing.draftInvoices.apply(plan);
    if (plan.status === 'blocked') {
      // Late is better than wrong. Turn it back on once the VAT is right.
      await stripe.invoices.update(invoiceId, { auto_advance: false });
      await onDraftHeld(plan);
    }
  }

  async function reviewSubscriptions(customerId: string): Promise<void> {
    const decision = await decide(customerId, new Date());
    for await (const { id } of stripe.subscriptions.list({ customer: customerId })) {
      const plan = await billing.subscriptions.plan(id, decision);
      if (plan.status !== 'up_to_date') await onTaxChange(plan);
    }
  }

  return {
    async resume(stripeId) {
      const sale = await sales.find(stripeId);
      if (!sale || sale.status === 'done') return;
      await sales.save({ ...sale, status: 'new', prepared: null, note: null });
      await send(stripeId);
      if (!isCreditNote(stripeId)) await reportPayments(stripeId);
    },

    handlers: {
      'invoice.created': async ({ objectId }) => {
        if (objectId) await reviewRenewal(objectId);
      },
      'invoice.finalized': async ({ objectId }) => {
        if (objectId) await sendOnce(objectId);
      },
      'credit_note.created': async ({ objectId }) => {
        if (objectId) await sendOnce(objectId);
      },

      'invoice_payment.paid': async ({ objectId }) => {
        if (!objectId) return;
        const { invoice } = await stripe.invoicePayments.retrieve(objectId);
        await reportPayments(idOf(invoice));
      },
      'refund.created': async ({ objectId }) => {
        if (objectId) await reportRefund(objectId);
      },
      'refund.updated': async ({ objectId }) => {
        if (objectId) await reportRefund(objectId);
      },
      'refund.failed': async ({ objectId, created }) => {
        if (objectId) await cancelRefund(objectId, new Date(created * 1000));
      },

      'customer.updated': async (event) => {
        if (mayAffectTax(event) && event.customerId) await reviewSubscriptions(event.customerId);
      },
      'customer.tax_id.created': async ({ customerId }) => {
        if (customerId) await reviewSubscriptions(customerId);
      },
      'customer.tax_id.updated': async ({ customerId }) => {
        if (customerId) await reviewSubscriptions(customerId);
      },
      'customer.tax_id.deleted': async ({ customerId }) => {
        if (customerId) await reviewSubscriptions(customerId);
      },
    },
  };
}
