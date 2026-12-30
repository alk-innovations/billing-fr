/**
 * What a snippet of the documentation may take for granted: names a reader understands without a
 * definition. Everything about the library itself must be imported by the snippet.
 */
import type { BillingFR, PreparedInvoice } from '@alk-innovations/billing-fr';
import type * as Invoicing from '@alk-innovations/billing-fr/invoicing';
import type * as Reporting from '@alk-innovations/billing-fr/reporting';
import type * as StripeAdapters from '@alk-innovations/billing-fr/stripe';
import type * as Tax from '@alk-innovations/billing-fr/tax';
import type * as Webhooks from '@alk-innovations/billing-fr/webhooks';
import type { Pool } from 'pg';
import type { Stripe as StripeSdk } from 'stripe';

declare global {
  /** Clients and configuration created earlier in the page, or in the quickstart. */
  const stripe: StripeSdk;
  const billing: BillingFR<StripeSdk.Subscription>;
  const taxRates: StripeAdapters.StripeTaxRates;
  const subscriptions: StripeAdapters.SubscriptionTax<StripeSdk.Subscription>;
  const draftInvoices: StripeAdapters.DraftInvoiceTax;
  const pool: Pool;
  const provider: Invoicing.ElectronicInvoicingProvider & Reporting.ReportingProvider;
  const handlers: Webhooks.WebhookHandlers;
  const inbox: Webhooks.WebhookInbox;
  const store: Invoicing.SubmissionStore;
  const seller: Invoicing.InvoiceSeller;
  const clientId: string;
  const clientSecret: string;

  /** Values obtained earlier in the page. */
  const customer: StripeAdapters.StripeCustomerLike;
  const decision: Tax.TaxDecision;
  const taxRate: { readonly id: string };
  const electronicAddress: Invoicing.ElectronicAddress;
  const subscriptionId: string;
  const providerReference: string;
  const invoice: Invoicing.ElectronicInvoice;
  const prepared: Extract<PreparedInvoice, { status: 'ready' }>;
  function decide(subscription: StripeSdk.Subscription): Promise<Tax.TaxDecision>;
  function decideFor(customerId: string): Promise<Tax.TaxDecision>;
  function send(stripeId: string, decision: Tax.DeterminedTaxDecision): Promise<unknown>;

  /** The reader's own application. */
  const validations: {
    find(vatNumber: string): Promise<Tax.VatNumberValidation | null>;
    save(validation: Tax.VatNumberValidation): Promise<void>;
  };
  const reviews: { add(plan: StripeAdapters.SubscriptionTaxPlan): Promise<void> };
  const facts: { of(customerId: string): Promise<StripeAdapters.CustomerTaxFacts> };
  const invoices: {
    save(
      stripeId: string,
      values: { prepared: typeof prepared; providerReference?: string },
    ): Promise<void>;
    load(stripeId: string): Promise<{ prepared: typeof prepared; providerReference: string }>;
    addEvent(providerReference: string, event: Invoicing.InvoiceEvent): Promise<void>;
  };
  const cursors: { load(): Promise<string | null>; save(cursor: string | null): Promise<void> };
  const transactions: {
    between(from: string, to: string): Promise<Reporting.ReportedTransaction[]>;
  };
  const myTaxEngine: { decide(input: Tax.TaxResolverInput): Promise<Tax.TaxDecision> };
  function sendInvoice(stripeId: string | null): Promise<void>;
  function reviewCustomer(customerId: string | null): Promise<void>;
  function alertSomeone(count: number): Promise<void>;
}
