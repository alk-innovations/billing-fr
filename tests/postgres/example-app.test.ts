import type { AddressInfo } from 'node:net';
import type { StripeFrance } from '@alk-innovations/stripe-france';
import { postgresSchemaSql } from '@alk-innovations/stripe-france/postgres';
import { Pool } from 'pg';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createBilling } from '../../examples/app/billing.ts';
import { createHandlers } from '../../examples/app/handlers.ts';
import { PostgresSaleStore, salesTable } from '../../examples/app/sales.ts';
import { runWorker } from '../../examples/app/worker.ts';
import { createExpressApp } from '../../examples/webhooks/express.ts';
import type { StripeInvoiceDocument } from '../../src/invoicing/index.ts';
import {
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

async function* iterate<Item>(items: readonly Item[]) {
  yield* items;
}

const refund = { id: 're_1', amount: 600, created: at('2027-01-05'), status: 'succeeded' };
const stripe = {
  webhooks: new Stripe('sk_test_example').webhooks,
  customers: { retrieve: async () => customer },
  invoices: {
    retrieve: async () => document.invoice,
    listLineItems: () => iterate(document.lines),
  },
  creditNotes: {
    retrieve: async () => creditNoteDocument().creditNote,
    listLineItems: () => iterate(creditNoteDocument().lines),
  },
  taxRates: {
    retrieve: async (id: string) => document.taxRates.find((rate) => rate.id === id),
    list: () => iterate([]),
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
    retrieve: async () => ({ ...refund, payment_intent: 'pi_1' }),
    list: () => iterate([refund]),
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
let billing: StripeFrance;

beforeAll(async () => {
  await pool.query(postgresSchemaSql());
  await pool.query(salesTable);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.query('DROP TABLE sales');
  await pool.end();
});

beforeEach(async () => {
  onTaxChange.mockClear();
  await pool.query('TRUNCATE sales, stripe_france_webhook_inbox, stripe_france_submissions');
  document = invoiceDocument();
  customer = {
    id: 'cus_1',
    name: 'Cliente Exemple SARL',
    address: { country: 'FR', postal_code: '69001' },
    tax_ids: { data: [], has_more: false },
  };
  platform = new FakeSuperPdp()
    .always('GET /v1.beta/french_directory/entries', () =>
      directoryEntries(['0225:200000008', true]),
    )
    .always('POST /v1.beta/invoices', () => sentInvoice(7))
    .always('POST /v1.beta/invoice_events', () => invoiceEvent(90, 'fr:212'))
    .always('GET /v1.beta/invoice_events', () => page([]));
  // Only the server of the test is real. Everything else goes to the fake platform, or fails.
  vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) =>
    String(input).startsWith('http://127.0.0.1')
      ? network(input, init)
      : platform.fetch(input, init),
  );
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

async function work() {
  const stop = new AbortController();
  const handlers = createHandlers({
    stripe,
    billing,
    sales,
    customerFacts: async () => ({ type: 'company' }),
    onTaxChange,
  });
  const worker = runWorker({ billing, handlers, signal: stop.signal, idleMs: 60_000 });
  await vi.waitFor(async () => {
    const { rows } = await pool.query(
      `SELECT 1 FROM stripe_france_webhook_inbox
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
  await pool.query('UPDATE stripe_france_webhook_inbox SET due_at = now()');
  await work();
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

it('leaves to someone what it cannot decide', async () => {
  customer = { ...customer, address: null };
  await deliver(finalized);
  expect(posts()).toEqual([]);
  expect(await sales.find('in_1')).toMatchObject({ status: 'review', decision: null });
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
