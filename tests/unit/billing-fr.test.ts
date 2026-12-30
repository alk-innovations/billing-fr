import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingFR, type BillingFROptions, type BillingFRStripeClient } from '../../src/index.ts';
import {
  type ElectronicInvoicingProvider,
  InMemorySubmissionStore,
  type PaymentInput,
  type StripeCreditNoteDocument,
  type StripeInvoiceDocument,
  toReportedPayment,
} from '../../src/invoicing/index.ts';
import type { ReportingProvider } from '../../src/reporting/index.ts';
import { type DeterminedTaxDecision, resolveVat, type TaxCustomer } from '../../src/tax/index.ts';
import { InMemoryWebhookInbox } from '../../src/webhooks/index.ts';
import {
  at,
  creditNoteDocument,
  invoiceDocument,
  options,
  taxRate,
} from '../support/stripe-documents.ts';

async function* iterate<Item>(items: readonly Item[]) {
  yield* items;
}

let documents: { invoice: StripeInvoiceDocument; creditNote: StripeCreditNoteDocument };
const requestOptions: unknown[] = [];
const stripe = {
  invoices: {
    retrieve: async (_id: string, _params: unknown, request: unknown) => {
      requestOptions.push(request);
      return documents.invoice.invoice;
    },
    listLineItems: () => iterate(documents.invoice.lines),
  },
  creditNotes: {
    retrieve: async () => documents.creditNote.creditNote,
    listLineItems: () => iterate(documents.creditNote.lines),
  },
  taxRates: {
    retrieve: async (id: string) =>
      [...documents.invoice.taxRates, ...documents.creditNote.taxRates].find(
        (rate) => rate.id === id,
      ),
    list: () => iterate([]),
    create: async (params: object) => ({ id: 'txr_new', active: true, ...params }),
  },
  invoicePayments: {
    list: () =>
      iterate([
        {
          id: 'inpay_1',
          amount_paid: 2400,
          status_transitions: { paid_at: at('2026-12-30') },
          payment: { payment_intent: 'pi_1' },
        },
      ]),
  },
  refunds: { list: () => iterate([]) },
  webhooks: {
    constructEvent: (payload: string) => JSON.parse(payload),
  },
} as unknown as BillingFRStripeClient;

const provider = {
  name: 'fake',
  environment: 'sandbox',
  submitInvoice: vi.fn<ElectronicInvoicingProvider['submitInvoice']>(),
  findInvoice: vi.fn<ElectronicInvoicingProvider['findInvoice']>(),
  reportInvoicePayment: vi.fn<ElectronicInvoicingProvider['reportInvoicePayment']>(),
  findInvoicePayment: vi.fn<ElectronicInvoicingProvider['findInvoicePayment']>(),
  getInvoiceEvents: vi.fn<ElectronicInvoicingProvider['getInvoiceEvents']>(),
  listInvoiceEvents: vi.fn<ElectronicInvoicingProvider['listInvoiceEvents']>(),
  lookupCompany: vi.fn<ElectronicInvoicingProvider['lookupCompany']>(),
  reportTransactions: vi.fn<ReportingProvider['reportTransactions']>(),
  reportPayments: vi.fn<ReportingProvider['reportPayments']>(),
} satisfies ElectronicInvoicingProvider & ReportingProvider;

const address = { scheme: '0225', value: '200000008' };

beforeEach(() => {
  vi.resetAllMocks();
  requestOptions.length = 0;
  documents = { invoice: invoiceDocument(), creditNote: creditNoteDocument() };
  provider.submitInvoice.mockResolvedValue({ providerReference: '7' });
  provider.reportInvoicePayment.mockResolvedValue({ providerReference: '90' });
  provider.lookupCompany.mockResolvedValue({
    status: 'reachable',
    addresses: [address],
    defaultAddress: address,
  });
});

const seller = { country: 'FR', vatStatus: 'taxable' } as const;

function connect(extra: Partial<BillingFROptions> = {}): BillingFR {
  return new BillingFR({
    stripe,
    seller,
    tax: { managedBy: 'library' },
    invoicing: {
      seller: options.seller,
      companySize: 'small',
      provider,
      store: new InMemorySubmissionStore(),
    },
    ...extra,
  });
}

function decide(customer: TaxCustomer): DeterminedTaxDecision {
  const decision = resolveVat({
    seller,
    customer,
    serviceType: 'saas',
    transactionDate: '2026-12-29',
  });
  if (decision.status !== 'determined') throw new Error(decision.message);
  return decision;
}

const business = decide({ type: 'company', address: { country: 'FR', postalCode: '69001' } });
const consumer = decide({ type: 'individual', address: { country: 'FR', postalCode: '69001' } });
const belgian = decide({
  type: 'company',
  address: { country: 'BE' },
  vatNumber: 'BE0123456749',
  vatNumberValidation: {
    status: 'valid',
    vatNumber: 'BE0123456749',
    checkedAt: '2026-12-29T09:00:00Z',
    source: 'vies',
  },
});

async function ready(
  billing: BillingFR,
  id: string,
  decision: DeterminedTaxDecision,
  extra: object = {},
) {
  const prepared = await billing.invoices.prepare(id, { ...extra, decision });
  if (prepared.status !== 'ready') throw new Error(JSON.stringify(prepared, null, 2));
  return prepared;
}

describe('invoices', () => {
  it('sends an invoice to a French business, and reports its payment', async () => {
    const billing = connect();
    const prepared = await ready(billing, 'in_1', business);
    expect(prepared.route).toMatchObject({ channel: 'electronic_invoice', scope: 'B2B' });
    expect(provider.lookupCompany).toHaveBeenCalledExactlyOnceWith('200000008');

    expect(await billing.invoices.submit(prepared, { dryRun: true })).toEqual({ status: 'ready' });
    expect(provider.submitInvoice).not.toHaveBeenCalled();
    const sent = await billing.invoices.submit(prepared);
    expect(sent).toEqual({ status: 'submitted', providerReference: '7', sentNow: true });

    const [payment] = await billing.invoices.payments('in_1');
    if (!payment) return expect.unreachable();
    await expect(billing.invoices.reportPayment(prepared, payment)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(await billing.invoices.reportPayment(prepared, payment, '7')).toEqual({
      status: 'submitted',
      providerReference: '90',
      sentNow: true,
    });
    expect(provider.reportInvoicePayment.mock.lastCall?.[1]).toMatchObject({
      date: '2026-12-30',
      breakdown: [{ rate: '20', amount: 2400 }],
    });
  });

  it('finds the electronic address of the customer in the directory', async () => {
    const { invoices } = connect();
    const prepare = (extra: object = {}) =>
      invoices.prepare('in_1', { ...extra, decision: business });
    const special = { scheme: '0225', value: '200000008_COMPTA' };
    expect(await prepare({ buyer: { electronicAddress: special } })).toMatchObject({
      invoice: { buyer: { electronicAddress: special } },
    });
    provider.lookupCompany.mockResolvedValue({ status: 'no_platform' });
    expect(await prepare()).toMatchObject({
      status: 'ready',
      invoice: { buyer: { electronicAddress: address } },
    });
    // Several addresses, and none is general: the customer has to say which one.
    provider.lookupCompany.mockResolvedValue({
      status: 'reachable',
      addresses: [special, { scheme: '0225', value: '200000008_ACHATS' }],
      defaultAddress: null,
    });
    expect(await prepare()).toMatchObject({
      status: 'invalid',
      issues: [{ code: 'ELECTRONIC_ADDRESS_REQUIRED', path: 'buyer.electronicAddress' }],
    });
    provider.lookupCompany.mockResolvedValue({ status: 'absent' });
    expect(await prepare()).toMatchObject({ status: 'ready', route: { channel: 'daily_totals' } });
  });

  it('knows a payment that was reported before with its cents rounded alone', async () => {
    const billing = connect();
    const single = await ready(billing, 'in_1', business);
    const [line] = single.invoice.vatBreakdown;
    if (!line) throw new Error('No VAT.');
    const vatBreakdown = [
      { ...line, taxableAmount: 10_000, taxAmount: 2_000 },
      { ...line, rate: '5.5', taxableAmount: 1_000, taxAmount: 55 },
    ];
    const prepared = { ...single, invoice: { ...single.invoice, vatBreakdown } };
    const alone = { id: 'inpay_2', date: '2026-12-30', amount: 4351 };
    const report = (payment: PaymentInput) =>
      billing.invoices.reportPayment(prepared, payment, '7');
    expect(await report(alone)).toMatchObject({ status: 'submitted', sentNow: true });
    const again = { ...alone, previousAmount: 4351 };
    expect(toReportedPayment(prepared.invoice, again).breakdown).not.toEqual(
      toReportedPayment(prepared.invoice, alone).breakdown,
    );
    expect(await report(again)).toMatchObject({ status: 'submitted', sentNow: false });
    expect(await report({ ...again, date: '2026-12-31' })).toEqual({ status: 'conflict' });
    expect(provider.reportInvoicePayment).toHaveBeenCalledOnce();
  });

  it('only reports the amounts of a sale to a consumer', async () => {
    const billing = connect();
    const prepared = await ready(billing, 'in_1', consumer);
    expect(provider.lookupCompany).not.toHaveBeenCalled();
    expect(await billing.invoices.submit(prepared, { dryRun: true })).toEqual({ status: 'ready' });
    expect(provider.reportTransactions).not.toHaveBeenCalled();
    expect(await billing.invoices.submit(prepared)).toEqual({ status: 'reported' });
    const payment = { id: 'inpay_1', date: '2026-12-30', amount: 2400 };
    expect(await billing.invoices.reportPayment(prepared, payment)).toEqual({ status: 'reported' });
    expect(provider.submitInvoice).not.toHaveBeenCalled();
    const reported = JSON.stringify([
      provider.reportTransactions.mock.calls,
      provider.reportPayments.mock.calls,
    ]);
    expect(reported).toContain('own:test:inpay_1');
    expect(reported).not.toMatch(/Cliente|Lyon|69001|200000008/);
  });

  it('reports a sale to a consumer Stripe knows nothing about', async () => {
    // Checkout only asked for an email address.
    documents.invoice = invoiceDocument(undefined, {
      customer_name: null,
      customer_address: null,
      customer_tax_ids: [{ type: 'eu_vat', value: 'unknown' }],
    });
    const billing = connect();
    const prepared = await ready(billing, 'in_1', consumer);
    expect(await billing.invoices.submit(prepared)).toEqual({ status: 'reported' });
  });

  it('sends the invoice of a business abroad to the platform, without its payments', async () => {
    documents.invoice = invoiceDocument([{ amount: 2000, rate: taxRate(0) }], {
      customer_address: {
        line1: '1 rue du Modèle',
        line2: null,
        postal_code: '1000',
        city: 'Bruxelles',
        country: 'BE',
      },
      customer_tax_ids: [{ type: 'eu_vat', value: 'BE0123456749' }],
    });
    const billing = connect();
    const prepared = await ready(billing, 'in_1', belgian);
    expect(prepared.route).toMatchObject({ channel: 'invoice_data', scope: 'B2BINT' });
    expect(await billing.invoices.submit(prepared)).toMatchObject({ status: 'submitted' });
    const payment = { id: 'inpay_1', date: '2026-12-30', amount: 2000 };
    expect(await billing.invoices.reportPayment(prepared, payment, '7')).toEqual({
      status: 'not_required',
    });
  });

  it('reads credit notes too', async () => {
    const prepared = await ready(connect(), 'cn_1', consumer);
    expect(prepared.invoice).toMatchObject({ kind: 'credit_note', number: 'EXEMPLE-0042-CN-01' });
  });

  it('works on a connected account', async () => {
    await ready(connect({ stripeAccount: 'acct_1' }), 'in_1', consumer);
    expect(requestOptions).toEqual([{ stripeAccount: 'acct_1' }]);
  });

  it('says what is missing', async () => {
    documents.invoice = invoiceDocument(undefined, { customer_tax_ids: [] });
    const billing = connect();
    const noSiren = await billing.invoices.prepare('in_1', { decision: business });
    expect(noSiren).toMatchObject({ status: 'invalid', route: { status: 'missing_information' } });
    if (noSiren.status !== 'invalid') return expect.unreachable();
    expect(noSiren.issues.map(({ path }) => path)).toContain('buyer.siren');
    expect(provider.lookupCompany).not.toHaveBeenCalled();

    for (const vatStatus of ['taxable', 'non_taxable'] as const) {
      const lyon = { country: 'FR', postalCode: '69001' };
      const townHall = decide({ type: 'public_body', vatStatus, address: lyon });
      expect(await billing.invoices.prepare('in_1', { decision: townHall })).toMatchObject({
        status: 'undetermined',
        route: { status: 'manual_review', reasonCode: 'PUBLIC_BODY' },
      });
    }

    // Stripe charged 20%, and the decision says that no VAT is due.
    expect(await billing.invoices.prepare('in_1', { decision: belgian })).toMatchObject({
      status: 'invalid',
      route: { status: 'determined' },
    });
  });

  it('passes corrections to the submitter', async () => {
    const billing = connect();
    const prepared = await ready(billing, 'in_1', business);
    await billing.invoices.submit(prepared);
    provider.getInvoiceEvents.mockResolvedValue([]);
    await expect(billing.invoices.reopen(prepared.invoice, '7')).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('says when the platform cannot report amounts', async () => {
    const { reportTransactions: _, reportPayments: __, ...limited } = provider;
    const billing = connect({
      invoicing: {
        seller: options.seller,
        companySize: 'small',
        provider: limited,
        store: new InMemorySubmissionStore(),
      },
    });
    const prepared = await ready(billing, 'in_1', consumer);
    await expect(billing.invoices.submit(prepared, { dryRun: true })).rejects.toMatchObject({
      code: 'PROVIDER_CAPABILITY_UNSUPPORTED',
    });
  });
});

describe('tax', () => {
  const input = {
    customer: { type: 'company', address: { country: 'GP' } },
    serviceType: 'saas',
    transactionDate: '2026-12-29',
  } as const;

  it('decides, and writes tax rates', async () => {
    const taxRateName = vi.fn(() => 'TVA');
    const billing = connect({ taxRateName });
    const decision = await billing.tax.resolve(input);
    if (decision.status !== 'determined') return expect.unreachable();
    expect(await billing.taxRates.ensure(decision, 'exclusive')).toMatchObject({ percentage: 8.5 });
    expect(taxRateName).toHaveBeenCalledOnce();
    expect(billing.subscriptions).toBeDefined();
    expect(billing.draftInvoices).toBeDefined();
  });

  it('reads the customer from Stripe', async () => {
    const retrieve = vi.fn(async () => ({
      id: 'cus_1',
      address: { country: 'MC' },
      tax_ids: { data: [] },
    }));
    const billing = new BillingFR({
      stripe: { ...stripe, customers: { retrieve } } as unknown as BillingFRStripeClient,
      seller: { country: 'FR', vatStatus: 'taxable' },
      tax: { managedBy: 'stripe_tax' },
    });

    expect(await billing.customer('cus_1', { type: 'company' })).toMatchObject({
      type: 'company',
      address: { country: 'MC' },
    });
  });

  it('validates VAT numbers when asked to', async () => {
    const validate = vi.fn(async (vatNumber: string) => ({
      status: 'valid' as const,
      vatNumber,
      checkedAt: '2026-12-29T09:00:00Z',
      source: 'fake',
    }));
    const billing = connect({ tax: { managedBy: 'library', vatNumberValidator: { validate } } });
    const customer = {
      type: 'company',
      address: { country: 'BE' },
      vatNumber: 'BE0123456749',
    } as const;
    expect(await billing.tax.resolve({ ...input, customer })).toMatchObject({
      treatment: 'reverse_charge',
    });
    expect(validate).toHaveBeenCalledOnce();
  });

  it('writes no tax rate when Stripe Tax is in charge', async () => {
    const billing = connect({ tax: { managedBy: 'stripe_tax' } });
    const refused = expect.objectContaining({ code: 'INCOMPATIBLE_TAX_CONFIGURATION' });
    expect(() => billing.taxRates).toThrow(refused);
    expect(() => billing.subscriptions).toThrow(refused);
    expect(() => billing.draftInvoices).toThrow(refused);
    expect(await billing.tax.resolve(input)).toMatchObject({ rate: 8.5 });
  });

  it('uses another tax engine', async () => {
    const resolve = vi.fn(async () => business);
    const billing = connect({ tax: { managedBy: 'external', decider: { resolve } } });
    expect(await billing.tax.resolve(input)).toBe(business);
    expect(billing.taxRates).toBeDefined();
  });
});

describe('vatReturn', () => {
  const asked: unknown[] = [];
  const list = (_: object, request: object) => {
    asked.push(request);
    return (async function* () {})();
  };
  const empty = {
    invoices: { list },
    creditNotes: { list },
    invoicePayments: { list },
    refunds: { list },
    charges: { list },
  } as unknown as BillingFRStripeClient;
  const month = { start: '2027-01-01', end: '2027-01-31' } as const;

  it('reads the connected account, with the settings already given', async () => {
    const billing = connect({ stripe: empty, stripeAccount: 'acct_1' });
    expect(await billing.vatReturn(month)).toEqual({
      totals: [],
      frenchReturn: [],
      withoutLine: [],
      oneStopShop: { sales: [], corrections: [] },
      entries: [],
      issues: [],
      dueEarlier: [],
    });
    expect(asked).toEqual(Array(5).fill({ stripeAccount: 'acct_1' }));
  });

  it('asks when VAT is due, instead of choosing', async () => {
    const billing = new BillingFR({
      stripe: empty,
      seller: { ...seller, euConsumerSales: { taxedIn: 'france' } },
      tax: { managedBy: 'library' },
    });
    await expect(billing.vatReturn(month)).rejects.toMatchObject({ code: 'INVALID_CONFIGURATION' });
    expect((await billing.vatReturn({ ...month, vatDueOn: 'debit' })).issues).toEqual([]);
  });
});

describe('configuration', () => {
  it('only needs what is used', () => {
    const billing = new BillingFR({ stripe, seller, tax: { managedBy: 'library' } });
    const missing = (option: string) =>
      expect.objectContaining({ code: 'INVALID_CONFIGURATION', details: { option } });
    expect(() => billing.invoices).toThrow(missing('invoicing'));
    expect(() => billing.webhooks).toThrow(missing('webhooks'));
  });

  it('receives and processes webhooks', async () => {
    const inbox = new InMemoryWebhookInbox();
    const billing = connect({ webhooks: { secret: 'whsec_test', inbox, expectedMode: 'test' } });
    const event = {
      id: 'evt_1',
      type: 'invoice.finalized',
      created: at('2026-12-29'),
      livemode: false,
      data: { object: { id: 'in_1', object: 'invoice' } },
    };
    const request = { payload: JSON.stringify(event), signature: 't=1,v1=x' };
    expect(await billing.webhooks.receive(request)).toMatchObject({ status: 'stored' });
    expect(await billing.webhooks.receive(request)).toMatchObject({ status: 'duplicate' });
    const handler = vi.fn(async () => undefined);
    expect(
      await billing.webhooks.process({ handlers: { 'invoice.finalized': handler } }),
    ).toMatchObject({ processed: 1 });
    expect(handler).toHaveBeenCalledOnce();
  });
});
