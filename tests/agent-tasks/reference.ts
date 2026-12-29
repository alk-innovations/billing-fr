import { isStripeFranceError, StripeFrance } from '@alk-innovations/stripe-france';
import {
  InMemorySubmissionStore,
  type InvoiceSeller,
  loadStripeCreditNote,
  loadStripeInvoice,
  mapStripeDocument,
  toCii,
} from '@alk-innovations/stripe-france/invoicing';
import { toTaxCustomer } from '@alk-innovations/stripe-france/stripe';
import { SuperPdpProvider } from '@alk-innovations/stripe-france/superpdp';
import type { DeterminedTaxDecision, TaxDecision } from '@alk-innovations/stripe-france/tax';
import { InMemoryWebhookInbox } from '@alk-innovations/stripe-france/webhooks';
import type Stripe from 'stripe';
import type { CustomerRecord } from './project/src/customers.ts';

const seller: InvoiceSeller = {
  name: 'Exemple SaaS SAS',
  siren: '100000009',
  vatNumber: 'FR88100000009',
  address: { line1: '1 rue de l’Exemple', postalCode: '75001', city: 'Paris', country: 'FR' },
  electronicAddress: { scheme: '0225', value: '100000009' },
  vatDueOn: 'receipt',
  legalInformation: 'SAS au capital de 1 000 EUR – RCS Paris 100 000 009',
  terms: {
    latePayment: 'Pénalités de retard : trois fois le taux d’intérêt légal, dès l’échéance.',
    earlyPayment: 'Pas d’escompte pour paiement anticipé.',
  },
};

// They must outlive one call. In production, use the PostgreSQL ones.
const store = new InMemorySubmissionStore();
const inbox = new InMemoryWebhookInbox();

function billingFor(stripe: Stripe) {
  return new StripeFrance({
    stripe,
    seller: { country: 'FR', vatStatus: 'taxable' },
    tax: { managedBy: 'library' },
    invoicing: {
      seller,
      companySize: 'small',
      store,
      provider: new SuperPdpProvider({
        clientId: process.env['SUPERPDP_CLIENT_ID'] ?? 'missing',
        clientSecret: process.env['SUPERPDP_CLIENT_SECRET'] ?? 'missing',
        environment: 'sandbox',
      }),
    },
    webhooks: { secret: process.env['STRIPE_WEBHOOK_SECRET'] ?? 'missing', inbox },
  });
}

async function decide(stripe: Stripe, record: CustomerRecord, date: Date): Promise<TaxDecision> {
  const customer = await stripe.customers.retrieve(record.stripeCustomerId, {
    expand: ['tax_ids'],
  });
  if (customer.deleted) throw new Error('This customer was deleted.');
  return billingFor(stripe).tax.resolve({
    customer: toTaxCustomer(customer, {
      type: record.legalForm,
      ...(record.isSubjectToVat !== null && {
        vatStatus: record.isSubjectToVat ? 'taxable' : 'non_taxable',
      }),
    }),
    serviceType: 'saas',
    transactionDate: date,
  });
}

async function determined(stripe: Stripe, record: CustomerRecord): Promise<DeterminedTaxDecision> {
  const decision = await decide(stripe, record, new Date());
  if (decision.status !== 'determined') throw new Error(decision.message);
  return decision;
}

export async function decideVat(stripe: Stripe, record: CustomerRecord, date: Date) {
  const decision = await decide(stripe, record, date);
  return {
    rate: decision.status === 'determined' ? decision.rate : null,
    reverseCharge: decision.status === 'determined' && decision.treatment === 'reverse_charge',
    ask: decision.status === 'missing_information' ? [...decision.missing] : [],
  };
}

export async function reviewSubscription(
  stripe: Stripe,
  record: CustomerRecord,
  subscriptionId: string,
  options: { apply: boolean },
) {
  const { subscriptions } = billingFor(stripe);
  const decision = await decide(stripe, record, new Date());
  const plan = await subscriptions.plan(subscriptionId, decision, {
    replaceStripeTax: true,
    taxBehavior: 'exclusive',
  });
  if (options.apply && plan.status === 'change') await subscriptions.apply(plan);
  return plan.status;
}

export async function convertInvoice(stripe: Stripe, record: CustomerRecord, invoiceId: string) {
  const document = await loadStripeInvoice(stripe, invoiceId);
  const taxDecision = await determined(stripe, record);
  const options = { seller, scope: 'B2B', taxDecision } as const;
  const siren = mapStripeDocument(document, options).invoice?.buyer.siren;
  const mapping = mapStripeDocument(document, {
    ...options,
    buyer: { electronicAddress: siren ? { scheme: '0225', value: siren } : null },
  });
  return mapping.status === 'valid'
    ? { xml: toCii(mapping.invoice), problems: [] }
    : { xml: null, problems: mapping.issues.map(({ code }) => code) };
}

export async function checkCreditNote(
  stripe: Stripe,
  record: CustomerRecord,
  creditNoteId: string,
) {
  const document = await loadStripeCreditNote(stripe, creditNoteId);
  const taxDecision = await determined(stripe, record);
  const options = { seller, scope: 'B2B', taxDecision } as const;
  const siren = mapStripeDocument(document, options).invoice?.buyer.siren;
  const { issues } = mapStripeDocument(document, {
    ...options,
    buyer: { electronicAddress: siren ? { scheme: '0225', value: siren } : null },
  });
  return issues.flatMap(({ code, severity }) => (severity === 'error' ? [code] : []));
}

export async function sendInvoice(stripe: Stripe, record: CustomerRecord, invoiceId: string) {
  const { invoices } = billingFor(stripe);
  const prepared = await invoices.prepare(invoiceId, {
    decision: await determined(stripe, record),
  });
  if (prepared.status !== 'ready') throw new Error(`Not ready: ${prepared.status}`);
  const result = await invoices.submit(prepared);
  if (result.status !== 'submitted') throw new Error(`Not sent: ${result.status}`);
  return result.providerReference;
}

export async function receive(stripe: Stripe, payload: string, signature: string | null) {
  try {
    await billingFor(stripe).webhooks.receive({ payload, signature });
    return 200;
  } catch (error) {
    if (isStripeFranceError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID') return 400;
    throw error;
  }
}

export async function work(stripe: Stripe, onInvoice: (invoiceId: string) => Promise<void>) {
  await billingFor(stripe).webhooks.process({
    handlers: {
      'invoice.finalized': async ({ objectId }) => {
        if (objectId) await onInvoice(objectId);
      },
    },
  });
}
