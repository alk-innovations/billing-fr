import type { AddressInfo } from 'node:net';
import type { BillingFR } from '@alk-innovations/billing-fr';
import { postgresSchemaSql } from '@alk-innovations/billing-fr/postgres';
import { Pool } from 'pg';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBilling } from '../../examples/app/billing.ts';
import { PostgresSaleStore, salesTables } from '../../examples/app/sales.ts';
import { runWorker } from '../../examples/app/worker.ts';
import { createWorkflow } from '../../examples/app/workflow.ts';
import { createExpressApp } from '../../examples/webhooks/express.ts';
import type { StripeInvoiceDocument } from '../../src/invoicing/index.ts';
import {
  declaration,
  directoryEntries,
  FakeSuperPdp,
  invoiceEvent,
  page,
  sentInvoice,
} from '../support/fake-superpdp.ts';
import { at, creditNoteDocument, invoiceDocument } from '../support/stripe-documents.ts';
import { stripeEvent } from '../support/stripe-events.ts';

/** The example application from the webhook to the platform, with a real database. */
const connectionString = process.env['DATABASE_URL'];
if (!connectionString) throw new Error('Set DATABASE_URL to a disposable PostgreSQL database.');
const pool = new Pool({ connectionString });
const secret = 'whsec_example';
const network = globalThis.fetch;

let document: StripeInvoiceDocument;
let customer: object;
let platform: FakeSuperPdp;
const onTaxChange = vi.fn(async () => undefined);
const onDraftHeld = vi.fn(async () => undefined);

async function* iterate<Item>(items: readonly Item[]) {
  yield* items;
}

const refund = { id: 're_1', amount: 600, created: at('2027-01-05'), status: 'succeeded' };
let refundStatus: string;
let hasRefund: boolean;
/** Whether the customer is in the French directory. */
let isRegistered: boolean;
/** Answer of VIES. */
let vies: object;
/** Changes made to draft invoices. */
let updates: object[];
const stripe = {
  webhooks: new Stripe('sk_test_example').webhooks,
  customers: { retrieve: async () => customer },
  invoices: {
    retrieve: async () => ({ ...document.invoice, customer: 'cus_1' }),
    listLineItems: () => iterate(document.lines),
    update: async (_id: string, params: object) => updates.push(params),
    updateLines: async () => undefined,
  },
  creditNotes: {
    retrieve: async () => creditNoteDocument().creditNote,
    listLineItems: () => iterate(creditNoteDocument().lines),
  },
  taxRates: {
    retrieve: async (id: string) => document.taxRates.find((rate) => rate.id === id),
    list: () => iterate([]),
    create: async (params: object) => ({ id: 'txr_new', active: true, ...params }),
  },
  invoicePayments: {
    retrieve: async () => ({ id: 'inpay_1', invoice: 'in_1' }),
    list: () =>
      iterate([
        {
          id: 'inpay_1',
          invoice: 'in_1',
          amount_paid: 2400,
          status_transitions: { paid_at: at('2026-12-30') },
          payment: { type: 'payment_intent', payment_intent: 'pi_1' },
        },
      ]),
  },
  refunds: {
    retrieve: async () => ({ ...refund, status: refundStatus, payment_intent: 'pi_1' }),
    list: () => iterate(hasRefund ? [{ ...refund, status: refundStatus }] : []),
  },
  subscriptions: {
    list: () => iterate([{ id: 'sub_1' }]),
    retrieve: async () => ({
      id: 'sub_1',
      status: 'active',
      customer: { id: 'cus_1', tax_exempt: 'none' },
      automatic_tax: { enabled: false },
      default_tax_rates: [],
      schedule: null,
      items: {
        data: [{ id: 'si_1', tax_rates: [], price: { id: 'price_1', tax_behavior: 'exclusive' } }],
        has_more: false,
      },
    }),
  },
} as unknown as Stripe;

const sales = new PostgresSaleStore(pool);
let billing: BillingFR;

beforeAll(async () => {
  await pool.query(postgresSchemaSql());
  await pool.query(salesTables);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.query('DROP TABLE reported_payments, sales');
  await pool.end();
});

beforeEach(async () => {
  onTaxChange.mockClear();
  onDraftHeld.mockClear();
  await pool.query(
    'TRUNCATE sales, reported_payments, billing_fr_webhook_inbox, billing_fr_submissions',
  );
  document = invoiceDocument();
  refundStatus = 'succeeded';
  hasRefund = true;
  isRegistered = true;
  vies = { valid: true };
  updates = [];
  customer = {
    id: 'cus_1',
    name: 'Cliente Exemple SARL',
    address: { country: 'FR', postal_code: '69001' },
    tax_ids: { data: [], has_more: false },
  };
  platform = new FakeSuperPdp()
    .always('GET /v1.beta/french_directory/entries', () =>
      directoryEntries(['0225:200000008', isRegistered]),
    )
    .always('POST /v1.beta/invoices', () => sentInvoice(7))
    .always('POST /v1.beta/invoice_events', () => invoiceEvent(90, 'fr:212'))
    .always('GET /v1.beta/invoice_events', () => page([]));
  // Only the server of the test is real. Everything else goes to the fake platform, or fails.
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    if (String(input).startsWith('http://127.0.0.1')) return network(input, init);
    if (String(input).startsWith('https://ec.europa.eu/')) return Response.json(vies);
    return platform.fetch(input, init);
  });
  // After that: the provider keeps the `fetch` it finds when it is created.
  billing = createBilling(stripe, pool, {
    mode: 'test',
    stripeWebhookSecret: secret,
    superPdpClientId: 'client',
    superPdpClientSecret: 'secret',
  });
});

/** Delivers events as Stripe would, then lets the worker empty the inbox. */
async function deliver(...events: Stripe.Event[]) {
  const server = createExpressApp(billing).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  for (const event of events) {
    const payload = JSON.stringify(event);
    const response = await fetch(`http://127.0.0.1:${port}/webhooks/stripe`, {
      method: 'POST',
      body: payload,
      headers: {
        'content-type': 'application/json',
        'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }),
      },
    });
    expect(response.status).toBe(200);
  }
  server.close();
  await work();
}

const workflow = () =>
  createWorkflow({
    stripe,
    billing,
    sales,
    customerFacts: async () => ({ type: 'company' }),
    onTaxChange,
    onDraftHeld,
  });

/** Lets the time of the next attempt pass. */
async function retry() {
  await pool.query('UPDATE billing_fr_webhook_inbox SET due_at = now()');
  await work();
}

async function work() {
  const stop = new AbortController();
  const { handlers } = workflow();
  const worker = runWorker({ billing, handlers, signal: stop.signal, idleMs: 60_000 });
  await vi.waitFor(async () => {
    const { rows } = await pool.query(
      `SELECT 1 FROM billing_fr_webhook_inbox
        WHERE status = 'pending' AND due_at <= now() LIMIT 1`,
    );
    expect(rows).toEqual([]);
  });
  stop.abort();
  await worker;
}

const customerRef = { customer: 'cus_1' };
const finalized = stripeEvent('invoice.finalized', {
  id: 'in_1',
  object: 'invoice',
  ...customerRef,
});
const paid = stripeEvent('invoice_payment.paid', { id: 'inpay_1', object: 'invoice_payment' });
const posts = () =>
  platform.calls
    .filter(({ method }) => method === 'POST')
    .map(({ path }) => path.split('/').at(-1));

it('sends an invoice once, even when Stripe delivers the event twice', async () => {
  await deliver(finalized, finalized);
  await deliver(finalized);
  expect(posts()).toEqual(['invoices']);
  expect(await sales.find('in_1')).toMatchObject({
    status: 'done',
    providerReference: '7',
    decision: { status: 'determined', rate: 20, customerType: 'company' },
  });
});

it('reports payments and refunds once, after the invoice', async () => {
  const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  // The payment arrives first: it waits for the invoice.
  await deliver(paid);
  expect(posts()).toEqual([]);
  expect(quiet).toHaveBeenCalledOnce();
  await deliver(finalized);
  await retry();
  expect(posts()).toEqual(['invoices', 'invoice_events', 'invoice_events']);
  await deliver(stripeEvent('refund.created', { id: 're_1', object: 'refund', ...customerRef }));
  expect(posts()).toHaveLength(3);
});

it('sends a credit note with the decision of its invoice', async () => {
  await deliver(finalized);
  customer = { ...customer, address: { country: 'GP', postal_code: '97110' } };
  await deliver(stripeEvent('credit_note.created', { id: 'cn_1', object: 'credit_note' }));
  expect(posts()).toEqual(['invoices', 'invoices']);
  expect(await sales.find('cn_1')).toMatchObject({ status: 'done', decision: { rate: 20 } });
});

it('sends a credit note after its invoice, never before', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const credited = stripeEvent('credit_note.created', { id: 'cn_1', object: 'credit_note' });
  // The platform refuses the invoice for now: the sale is known, and not sent.
  platform.sequence(
    'POST /v1.beta/invoices',
    () => new Response(null, { status: 401 }),
    () => new Response(null, { status: 401 }),
    () => sentInvoice(7),
  );
  await deliver(finalized, credited);
  expect(await sales.find('in_1')).toMatchObject({ status: 'new' });
  expect(await sales.find('cn_1')).toBeNull();
  await retry();
  await retry();
  expect(await sales.find('in_1')).toMatchObject({ status: 'done' });
  expect(await sales.find('cn_1')).toMatchObject({ status: 'done' });
});

it('leaves to someone what it cannot decide, then sends it with its payments', async () => {
  const complete = customer;
  customer = { ...customer, address: null };
  await deliver(finalized, paid);
  await deliver(stripeEvent('credit_note.created', { id: 'cn_1', object: 'credit_note' }));
  expect(posts()).toEqual([]);
  expect(await sales.find('in_1')).toMatchObject({ status: 'review', decision: null });
  expect(await sales.find('cn_1')).toMatchObject({ status: 'review' });

  customer = complete;
  hasRefund = false;
  await workflow().resume('in_1');
  expect(posts()).toEqual(['invoices', 'invoice_events']);
  await workflow().resume('cn_1');
  expect(await sales.find('cn_1')).toMatchObject({ status: 'done', decision: { rate: 20 } });
  // Nothing is left to do.
  await workflow().resume('in_1');
  expect(posts()).toHaveLength(3);
});

it('tries again when VIES does not answer', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  customer = {
    ...customer,
    address: { country: 'BE', postal_code: '1000' },
    tax_ids: { data: [{ type: 'eu_vat', value: 'BE0123456749' }], has_more: false },
  };
  document = invoiceDocument([{ amount: 2000, rate: null }], {
    customer_address: { country: 'BE', postal_code: '1000', city: 'Bruxelles', line1: '1 rue' },
    customer_tax_ids: [{ type: 'eu_vat', value: 'BE0123456749' }],
  });
  platform.always('POST /v1.beta/b2bint_invoices', () => ({
    data: [declaration(9, 'own:test:in_1')],
  }));
  vies = { errorWrappers: [{ error: 'MS_UNAVAILABLE' }] };
  await deliver(finalized);
  expect(await sales.find('in_1')).toBeNull();
  vies = { valid: true };
  await retry();
  expect(await sales.find('in_1')).toMatchObject({
    status: 'done',
    decision: { treatment: 'reverse_charge' },
    providerReference: 'b2bint:9',
  });
  // The sale is declared. Its payment is not, since no French VAT is due on it.
  await deliver(paid);
  expect(posts()).toEqual(['b2bint_invoices']);
});

it('asks for someone when VIES refuses the requests of the seller', async () => {
  customer = {
    ...customer,
    address: { country: 'BE', postal_code: '1000' },
    tax_ids: { data: [{ type: 'eu_vat', value: 'BE0123456749' }], has_more: false },
  };
  vies = { errorWrappers: [{ error: 'IP_BLOCKED' }] };
  await deliver(finalized);
  expect(await sales.find('in_1')).toMatchObject({ status: 'review', decision: null });
  expect(posts()).toEqual([]);
});

it('reports a payment the way its invoice was sent, even if the customer joined the directory', async () => {
  isRegistered = false;
  hasRefund = false;
  platform
    .always('GET /v1.beta/french_directory/companies', () => ({ data: [], has_more: false }))
    .always('POST /v1.beta/b2c_transactions', () => ({ data: [] }))
    .always('POST /v1.beta/b2c_payments', () => ({ data: [], has_more: false }));
  await deliver(finalized);
  expect(await sales.find('in_1')).toMatchObject({ status: 'done', providerReference: null });
  isRegistered = true;
  await deliver(paid);
  expect(posts()).toEqual(['b2c_transactions', 'b2c_payments']);
});

it('cancels a refund that fails after it was reported', async () => {
  const about = { id: 're_1', object: 'refund', ...customerRef };
  await deliver(finalized);
  await deliver(stripeEvent('refund.created', about));
  expect(posts()).toEqual(['invoices', 'invoice_events', 'invoice_events']);
  refundStatus = 'failed';
  const failed = stripeEvent('refund.failed', about);
  await deliver(failed);
  await deliver(failed);
  expect(posts()).toHaveLength(4);
  expect(JSON.stringify(platform.calls.at(-1)?.body)).toContain('6.00');
});

it('ignores a refund that failed before it was reported', async () => {
  await deliver(finalized);
  await deliver(stripeEvent('refund.failed', { id: 're_1', object: 'refund', ...customerRef }));
  expect(posts()).toEqual(['invoices']);
});

it('keeps working when the database does not answer for a while', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const stop = new AbortController();
  const process = vi
    .fn()
    .mockRejectedValueOnce(new Error('ECONNREFUSED'))
    .mockImplementationOnce(async () => {
      stop.abort();
      return { claimed: 0 };
    });
  const down = { webhooks: { process } } as unknown as BillingFR;
  await runWorker({ billing: down, handlers: {}, signal: stop.signal, idleMs: 1 });
  expect(process).toHaveBeenCalledTimes(2);
  expect(quiet).toHaveBeenCalledOnce();
});

it('has nothing to send for the invoice of a trial', async () => {
  document = invoiceDocument([{ amount: 0 }]);
  await deliver(finalized);
  expect(posts()).toEqual([]);
  expect(await sales.find('in_1')).toMatchObject({ status: 'done', providerReference: null });
});

it('shows the subscriptions of a customer who moved, and changes nothing', async () => {
  customer = { ...customer, address: { country: 'GP', postal_code: '97110' } };
  const moved = { previous_attributes: { address: { country: 'FR' } } };
  await deliver(stripeEvent('customer.updated', { id: 'cus_1', object: 'customer' }, moved));
  expect(onTaxChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ subscriptionId: 'sub_1', status: 'change' }),
  );
});

describe('a renewal that is not issued yet', () => {
  const created = stripeEvent('invoice.created', {
    id: 'in_1',
    object: 'invoice',
    customer: 'cus_1',
  });
  const draft = (changes: object = {}) => {
    const { invoice, ...rest } = invoiceDocument();
    const settings = {
      billing_reason: 'subscription_cycle',
      automatic_tax: { enabled: false },
      default_tax_rates: rest.taxRates,
    };
    document = { ...rest, invoice: { ...invoice, status: 'draft', ...settings, ...changes } };
  };

  it('takes the VAT of the day', async () => {
    draft();
    customer = { ...customer, address: { country: 'GP', postal_code: '97110' } };
    await deliver(created);
    expect(updates).toEqual([{ default_tax_rates: ['txr_new'] }]);
    expect(onDraftHeld).not.toHaveBeenCalled();
  });

  it('is left alone when its VAT is right, when it was issued, or with Stripe Tax', async () => {
    draft();
    await deliver(created);
    customer = { ...customer, address: { country: 'GP', postal_code: '97110' } };
    draft({ status: 'open' });
    await deliver({ ...created, id: 'evt_issued' });
    draft({ automatic_tax: { enabled: true } });
    await deliver({ ...created, id: 'evt_stripe_tax' });
    draft({ billing_reason: 'manual' });
    await deliver({ ...created, id: 'evt_manual' });
    expect(updates).toEqual([]);
    expect(onDraftHeld).not.toHaveBeenCalled();
  });

  it('waits for someone when its VAT is unknown', async () => {
    draft();
    customer = { ...customer, address: { country: 'BE' } };
    await deliver(created);
    expect(updates).toEqual([{ auto_advance: false }]);
    expect(onDraftHeld).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ invoiceId: 'in_1', status: 'blocked' }),
    );
  });
});
