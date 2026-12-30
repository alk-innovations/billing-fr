import {
  documentId,
  type ElectronicInvoice,
  InMemorySubmissionStore,
  type InvoiceMappingOptions,
  type InvoiceParty,
  type InvoiceStatus,
  InvoiceSubmitter,
  mapStripeDocument,
  toReportedPayment,
} from '@alk-innovations/billing-fr/invoicing';
import { toReportedTransaction } from '@alk-innovations/billing-fr/reporting';
import { SuperPdpProvider } from '@alk-innovations/billing-fr/superpdp';
import { describe, expect, it } from 'vitest';
import {
  creditNoteDocument,
  decide,
  invoiceDocument,
  type LineInput,
  options,
  taxRate,
} from '../support/stripe-documents.ts';

/**
 * Runs only by hand, with the credentials of a sandbox company. The provider refuses credentials of
 * production, so these invented invoices can never reach a real customer or the administration.
 *
 * SUPER PDP creates two made-up companies with each account. Use an application of the one numbered
 * 000000002, whose VAT regime must be set, and give the electronic address of the other one.
 */
const clientId = process.env['SUPERPDP_CLIENT_ID'];
const clientSecret = process.env['SUPERPDP_CLIENT_SECRET'];
const buyerAddress = process.env['SUPERPDP_BUYER_ADDRESS'];

const provider = new SuperPdpProvider({
  // Vitest runs this even when the tests are skipped.
  clientId: clientId || 'none',
  clientSecret: clientSecret || 'none',
  environment: 'sandbox',
});

describe.skipIf(!clientId || !clientSecret)('SUPER PDP sandbox', () => {
  it('signs in and reads the directory', async () => {
    const siren = process.env['SUPERPDP_LOOKUP_SIREN'] ?? '000000001';

    expect((await provider.lookupCompany(siren)).status).toMatch(
      /^(reachable|no_platform|absent)$/,
    );
  });

  it('reads the events of the invoices', async () => {
    const page = await provider.listInvoiceEvents({ limit: 10 });

    expect(Array.isArray(page.events)).toBe(true);
  });
});

describe.skipIf(!clientId || !clientSecret || !buyerAddress)('SUPER PDP sandbox, sending', () => {
  const run = Date.now().toString(36).toUpperCase();
  const now = Math.floor(Date.now() / 1000);
  const today = new Date().toISOString().slice(0, 10);
  const sentAfter = new Date(Date.now() - 600_000).toISOString();
  const submitter = new InvoiceSubmitter({ provider, store: new InMemorySubmissionStore() });

  const { siret: _, ...company } = options.seller;
  const seller: InvoiceMappingOptions['seller'] = {
    ...company,
    name: 'Burger Queen',
    siren: '000000002',
    vatNumber: 'FR18000000002',
    electronicAddress: { scheme: '0225', value: '000000002' },
  };
  const [siren = ''] = (buyerAddress ?? '').split('_');
  const buyer: Partial<InvoiceParty> = {
    siren,
    vatNumber: 'FR15000000001',
    electronicAddress: { scheme: '0225', value: buyerAddress ?? '' },
  };

  function map(
    document: Parameters<typeof mapStripeDocument>[0],
    changes: Omit<Partial<InvoiceMappingOptions>, 'seller'> = {},
  ): ElectronicInvoice {
    const result = mapStripeDocument(document, { ...options, seller, buyer, ...changes });
    if (result.status !== 'valid') throw new Error(JSON.stringify(result.issues));
    return result.invoice;
  }

  const invoice = (
    name: string,
    lines: readonly LineInput[] = [{ amount: 2000 }],
    overrides: Parameters<typeof invoiceDocument>[1] = {},
  ) =>
    invoiceDocument(lines, {
      id: `in_${run}_${name}`,
      number: `T-${run}-${name}`,
      effective_at: now,
      status_transitions: { finalized_at: now, paid_at: null },
      ...overrides,
    });

  async function submit(document: ElectronicInvoice): Promise<string> {
    const result = await submitter.submit(document);
    if (result.status !== 'submitted') throw new Error(result.status);
    return result.providerReference;
  }

  /** Waits for the platform to have checked an invoice. */
  async function statusesOf(reference: string): Promise<InvoiceStatus[]> {
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const statuses = (await provider.getInvoiceEvents(reference)).map(({ status }) => status);
      if (statuses.some((status) => status === 'issued' || status === 'invalid')) return statuses;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    throw new Error('The platform has not checked the invoice in time.');
  }

  const foreignSale = (name: string) => {
    const vatNumber = 'BE0123456749';
    const taxDecision = decide('BE', vatNumber);
    const rate = taxRate(0, { metadata: { billing_fr_treatment: taxDecision.treatment } });
    const document = invoice(name, [{ amount: 2000, rate }], {
      customer_address: {
        line1: 'Rue Exemple 1',
        line2: null,
        postal_code: '1000',
        city: 'Bruxelles',
        country: 'BE',
      },
      customer_tax_ids: [{ type: 'eu_vat', value: vatNumber }],
    });
    return map(document, { scope: 'B2BINT', buyer: {}, taxDecision });
  };

  it('issues an invoice, then takes its payment', async () => {
    const document = map(
      invoice('A', [
        { amount: 4000, rate: taxRate(8.5) },
        { amount: -1000, proration: true },
      ]),
      { taxDecision: decide('GP') },
    );
    const reference = await submit(document);
    expect(await statusesOf(reference)).toEqual(expect.arrayContaining(['deposited', 'issued']));
    expect(await provider.findInvoice(documentId(document.source), { sentAfter })).toEqual({
      providerReference: reference,
    });

    const payment = toReportedPayment(document, {
      id: `inpay_${run}`,
      date: today,
      amount: document.totals.includingVat,
    });
    const reported = await submitter.reportPayment(document, reference, payment);
    expect(reported).toMatchObject({ status: 'submitted', sentNow: true });
    expect(await provider.findInvoicePayment(reference, payment)).not.toBeNull();
  });

  it('issues a credit note', async () => {
    const document = creditNoteDocument([{ amount: 500, description: 'Geste commercial' }], {
      id: `cn_${run}`,
      number: `T-${run}-CN`,
      created: now,
    });
    const original = invoice('B').invoice;
    const reference = await submit(map({ ...document, invoice: original }));
    expect(await statusesOf(reference)).toContain('issued');
  });

  it('refuses the same number twice', async () => {
    const document = map(invoice('C'));
    const externalId = documentId(document.source);
    await provider.submitInvoice(document, { externalId });
    await expect(provider.submitInvoice(document, { externalId })).rejects.toMatchObject({
      code: 'PROVIDER_REQUEST_REJECTED',
    });
  });

  it('declares a sale to a business abroad once', async () => {
    const document = foreignSale('D');
    const externalId = documentId(document.source);
    const reference = await submit(document);
    expect(reference).toMatch(/^b2bint:\d+$/);
    // Without the store, the platform itself recognizes it.
    const again = await provider.submitInvoice(document, { externalId });
    expect(again).toEqual({ providerReference: reference });
    expect(await provider.findInvoice(externalId, { sentAfter, scope: 'B2BINT' })).toEqual(again);
    expect(await provider.getInvoiceEvents(reference)).toEqual([]);
    const changed = { ...document, issueDate: '2026-09-01' };
    await expect(provider.submitInvoice(changed, { externalId })).rejects.toMatchObject({
      code: 'PROVIDER_REQUEST_REJECTED',
    });
  });

  it('takes daily totals and payments of consumers, twice without harm', async () => {
    const document = map(invoice('E'));
    const sale = toReportedTransaction(document, 'TPS1');
    const payment = toReportedPayment(document, { id: `re_${run}`, date: today, amount: 2400 });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await provider.reportTransactions([sale]);
      await provider.reportPayments([payment]);
    }
  });
});
