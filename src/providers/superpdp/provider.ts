import { BillingFRError, isBillingFRError } from '../../core/errors.ts';
import { formatAmount, type MinorUnits } from '../../core/money.ts';
import { toCii } from '../../invoicing/cii.ts';
import type { ElectronicAddress, ElectronicInvoice, InvoiceScope } from '../../invoicing/model.ts';
import type { ReportedPayment } from '../../invoicing/payments.ts';
import {
  type DirectoryLookup,
  type ElectronicInvoicingProvider,
  type InvoiceEvent,
  type InvoiceEventPage,
  type InvoiceStatus,
  wasDiscarded,
} from '../../invoicing/provider.ts';
import type { ReportingProvider } from '../../reporting/provider.ts';
import type { ReportedTransaction } from '../../reporting/records.ts';
import { toForeignSale } from './foreign-sale.ts';
import { asRecord, invalidResponse, SuperPdpClient, type SuperPdpClientOptions } from './http.ts';

/** Options of {@link SuperPdpProvider}. */
export interface SuperPdpProviderOptions extends SuperPdpClientOptions {
  /**
   * Environment the credentials belong to. SUPER PDP uses the same address for both, so the first
   * request checks it, and nothing is sent when it differs.
   */
  readonly environment: 'sandbox' | 'production';
}

/** What this adapter covers, and how far each part was checked. */
export const SUPER_PDP_CAPABILITIES = {
  /** Version of the API description the adapter was written against. */
  apiVersion: '1.45.0.beta',
  documentFormat: 'CII EN 16931',
  /**
   * `sandbox`: tried with invented invoices in the sandbox of SUPER PDP. `contract`: tested against
   * the published API description only. Nothing was tried in production.
   */
  verification: {
    documentFormat: 'sandbox',
    invoiceSubmission: 'sandbox',
    creditNoteSubmission: 'sandbox',
    foreignSaleReporting: 'sandbox',
    invoiceEvents: 'sandbox',
    /** Refusals, rejections, and what the administration answers. */
    refusals: 'contract',
    directoryLookup: 'sandbox',
    invoicePayments: 'sandbox',
    transactionReporting: 'sandbox',
    paymentReporting: 'sandbox',
  },
} as const;

const STATUSES: Readonly<Record<string, InvoiceStatus>> = {
  // Defined by SUPER PDP. The last four are for invoices that leave the French network.
  'api:uploaded': 'queued',
  'api:validated': 'queued',
  'api:invalid': 'invalid',
  'api:sent': 'issued',
  'api:rejected': 'rejected',
  'api:acknowledged': 'received',
  'api:accepted': 'received',
  // Official.
  'fr:200': 'deposited',
  'fr:201': 'issued',
  'fr:202': 'received',
  'fr:203': 'made_available',
  'fr:204': 'in_process',
  'fr:205': 'approved',
  'fr:206': 'partially_approved',
  'fr:207': 'disputed',
  'fr:208': 'suspended',
  'fr:209': 'completed',
  'fr:210': 'refused',
  'fr:211': 'payment_sent',
  'fr:212': 'payment_received',
  'fr:213': 'rejected',
  'fr:501': 'rejected',
  // Of the report that holds a declaration. The administration may still reject one it received.
  'ppf:ereporting': 'queued',
  'ppf:ereporting-ack': 'queued',
  'ppf:ereporting-response-ok': 'deposited',
  'ppf:ereporting-ack-error': 'invalid',
  'ppf:ereporting-rejected': 'invalid',
};

const PAGE = 1000;
const RECORDS_PER_REQUEST = 500;
const PAYMENT_RECEIVED = 'fr:212';
const DECLARATIONS = '/v1.beta/b2bint_invoices';
/** Declarations have their own numbers, so their references must differ from those of invoices. */
const DECLARATION_PREFIX = 'b2bint:';

/**
 * SUPER PDP, an accredited French platform. Tried in its sandbox, not in production yet. See
 * {@link SUPER_PDP_CAPABILITIES}.
 *
 * Data goes to `https://api.superpdp.tech`, which only answers from the European Union.
 *
 * @example
 * ```ts
 * const provider = new SuperPdpProvider({ clientId, clientSecret, environment: 'sandbox' });
 * const lookup = await provider.lookupCompany('100000009');
 * ```
 */
export class SuperPdpProvider implements ElectronicInvoicingProvider, ReportingProvider {
  readonly name = 'superpdp';
  readonly environment: 'sandbox' | 'production';
  readonly #client: SuperPdpClient;
  #environmentCheck: Promise<void> | undefined;

  constructor(options: SuperPdpProviderOptions) {
    if (options.environment !== 'sandbox' && options.environment !== 'production') {
      throw new BillingFRError(
        'INVALID_CONFIGURATION',
        "environment must be 'sandbox' or 'production'.",
      );
    }
    this.environment = options.environment;
    this.#client = new SuperPdpClient(options);
  }

  async submitInvoice(
    invoice: ElectronicInvoice,
    options: { readonly externalId: string; readonly beforeSending?: () => Promise<void> },
  ): Promise<{ readonly providerReference: string }> {
    await this.#assertEnvironment();
    if (invoice.scope === 'B2BINT') return this.#declare(invoice, options);
    const body = await this.#client.request({
      method: 'POST',
      path: '/v1.beta/invoices',
      query: { external_id: options.externalId, processing_rule: 'B2B' },
      body: { contentType: 'application/xml', content: toCii(invoice) },
      repeat: 'once',
      beforeSending: options.beforeSending,
    });
    const { id } = asRecord(body);
    if (typeof id !== 'number') throw missingReference();
    return { providerReference: String(id) };
  }

  async findInvoice(
    externalId: string,
    options: { readonly sentAfter: string; readonly scope?: InvoiceScope },
  ): Promise<{ readonly providerReference: string } | null> {
    await this.#assertEnvironment();
    if (options.scope === 'B2BINT') {
      const declaration = await this.#findDeclaration(externalId);
      if (declaration) return declaration.isRejected ? null : declaration.reference;
      // Version 0.1 sent these sales as invoices: one of them may have arrived.
    }
    // There is no search by external_id. Invoices are read from the newest one, until they are too
    // old to be this one. The hour allows for clocks that disagree.
    const oldestUseful = Date.parse(options.sentAfter) - 3_600_000;
    let before: number | null = null;
    for (;;) {
      const page = asRecord(
        await this.#client.request({
          method: 'GET',
          path: '/v1.beta/invoices',
          query: { direction: 'out', order: 'desc', limit: PAGE, ending_before_id: before },
          repeat: 'safe',
        }),
      );
      const invoices = listOf(page['data']);
      for (const invoice of invoices) {
        if (invoice['external_id'] !== externalId) continue;
        const providerReference = String(invoice['id']);
        // A corrected invoice has the same identifier as the invalid one it replaces.
        if (wasDiscarded(await this.getInvoiceEvents(providerReference))) continue;
        return { providerReference };
      }
      const oldest = invoices.at(-1);
      if (!oldest || page['has_before'] !== true) return null;
      if (Date.parse(String(oldest['created_at'])) < oldestUseful) return null;
      if (typeof oldest['id'] !== 'number') throw invalidResponse();
      before = oldest['id'];
    }
  }

  /**
   * Declares a sale to a business abroad. SUPER PDP also takes such invoices, but then delivers them,
   * and refuses those of customers without an electronic address.
   */
  async #declare(
    invoice: ElectronicInvoice,
    options: { readonly externalId: string; readonly beforeSending?: () => Promise<void> },
  ): Promise<{ readonly providerReference: string }> {
    const { externalId, beforeSending } = options;
    const sale = toForeignSale(invoice, externalId);
    const send = async () => {
      const body = await this.#client.request({
        method: 'POST',
        path: DECLARATIONS,
        body: json({ data: [sale] }),
        repeat: 'once',
        beforeSending,
      });
      const { data } = asRecord(body);
      if (!Array.isArray(data)) throw missingReference();
      return data.length > 0 ? referenceOf(asRecord(data[0])) : null;
    };
    const created = await send();
    if (created) return created;
    // One that exists already is ignored, and left out of the answer. SUPER PDP has it: until it is
    // found, no error may say that nothing was sent.
    const existing = await this.#findDeclaration(externalId).catch((cause: unknown) => {
      throw missingReference(cause);
    });
    if (!existing) throw missingReference();
    if (!existing.isRejected) {
      if (isSameSale(existing.declaration, sale)) return existing.reference;
      throw new BillingFRError(
        'PROVIDER_REQUEST_REJECTED',
        'SUPER PDP already has another declaration for this document, and ignored this one.',
        {
          remediation:
            'Compare the two. Once declared, a sale is corrected with a credit note and a new invoice.',
        },
      );
    }
    // The administration rejected it. SUPER PDP asks to delete it, then to create it again.
    let refusal: unknown;
    try {
      await this.#client.request({
        method: 'DELETE',
        path: `${DECLARATIONS}/${String(existing.declaration['id'])}`,
        repeat: 'safe',
        beforeSending,
      });
    } catch (error) {
      if (!isBillingFRError(error) || error.code !== 'PROVIDER_REQUEST_REJECTED') throw error;
      // The same answer for one that is already deleted, and for one that may not be.
      refusal = error;
    }
    const replacement = await send();
    if (!replacement) throw refusal ?? missingReference();
    return replacement;
  }

  /** Reads declarations from the newest one: there is no search, and no creation date to stop at. */
  async #findDeclaration(externalId: string): Promise<{
    readonly declaration: ApiRecord;
    readonly reference: { readonly providerReference: string };
    /** The administration did not take it, so it has to be replaced. */
    readonly isRejected: boolean;
  } | null> {
    let before: number | null = null;
    for (;;) {
      const page = asRecord(
        await this.#client.request({
          method: 'GET',
          path: DECLARATIONS,
          query: { order: 'desc', limit: PAGE, ending_before_id: before },
          repeat: 'safe',
        }),
      );
      const declarations = listOf(page['data']);
      const found = declarations.find((declaration) => declaration['external_id'] === externalId);
      if (found) {
        const reference = referenceOf(found);
        const events = await this.#eventsOf(found, reference.providerReference);
        return { declaration: found, reference, isRejected: wasDiscarded(events) };
      }
      const oldest = declarations.at(-1);
      if (!oldest || page['has_more'] !== true) return null;
      if (typeof oldest['id'] !== 'number') throw invalidResponse();
      before = oldest['id'];
    }
  }

  async #declarationEvents(providerReference: string): Promise<readonly InvoiceEvent[]> {
    await this.#assertEnvironment();
    const id = Number(providerReference.slice(DECLARATION_PREFIX.length));
    const declaration = await this.#readOne(DECLARATIONS, id);
    return declaration ? this.#eventsOf(declaration, providerReference) : [];
  }

  /**
   * Rejections were never seen. Either sign of one counts, the status of the declaration or an event
   * of its report, so that the seller hears of it and can correct the sale.
   */
  async #eventsOf(
    declaration: ApiRecord,
    providerReference: string,
  ): Promise<readonly InvoiceEvent[]> {
    const events = await this.#reportEvents(declaration, providerReference);
    if (declaration['status'] !== 'error' || wasDiscarded(events)) return events;
    return [
      ...events.filter(({ status }) => status !== 'deposited'),
      {
        id: `${providerReference}:error`,
        providerReference,
        status: 'invalid',
        providerCode: 'error',
        // SUPER PDP does not say when: the last thing it said, or the first time this is read.
        occurredAt: events.at(-1)?.occurredAt ?? new Date().toISOString(),
        reasonCodes: [],
        message: null,
      },
    ];
  }

  /** The first record after the previous number is this one, unless it was deleted. */
  async #readOne(path: string, id: number): Promise<ApiRecord | undefined> {
    const body = await this.#client.request({
      method: 'GET',
      path,
      query: { order: 'asc', limit: 1, starting_after_id: id - 1 },
      repeat: 'safe',
    });
    return listOf(asRecord(body)['data']).find((record) => record['id'] === id);
  }

  /** A declaration has no event of its own: those of the report that holds it stand for them. */
  async #reportEvents(
    declaration: ApiRecord,
    providerReference: string,
  ): Promise<readonly InvoiceEvent[]> {
    const reportId = declaration['ppf_ereporting_id'];
    if (typeof reportId !== 'number') return [];
    const report = await this.#readOne('/v1.beta/ereportings', reportId);
    return recordsOf(report?.['events']).map((event) => {
      const code = String(event['status_code']);
      return {
        // One report holds many declarations, and each of them needs events of its own.
        id: `${providerReference}:${String(event['id'])}`,
        providerReference,
        status: STATUSES[code] ?? 'other',
        providerCode: code,
        occurredAt: String(event['created_at']),
        reasonCodes: [],
        message: null,
      };
    });
  }

  async reportInvoicePayment(
    providerReference: string,
    payment: ReportedPayment,
    options: { readonly beforeSending?: () => Promise<void> } = {},
  ): Promise<{ readonly providerReference: string }> {
    this.#assertMode([payment]);
    await this.#assertEnvironment();
    const { reason } = payment;
    const body = asRecord(
      await this.#client.request({
        method: 'POST',
        path: '/v1.beta/invoice_events',
        body: json({
          invoice_id: Number(providerReference),
          status_code: PAYMENT_RECEIVED,
          details: [
            {
              reported_data: payment.breakdown.map(({ rate, amount }) => ({
                // Amount received, VAT included.
                type_code: 'MEN',
                amount: formatAmount(amount, payment.currency),
                currency_code: payment.currency,
                value_percent: rate,
                date: payment.date,
              })),
              ...(reason && { notes: [{ contents: [{ content: reason }] }] }),
            },
          ],
        }),
        repeat: 'once',
        beforeSending: options.beforeSending,
      }),
    );
    if (typeof body['id'] !== 'number') throw missingReference();
    return { providerReference: String(body['id']) };
  }

  async findInvoicePayment(
    providerReference: string,
    payment: ReportedPayment,
  ): Promise<{ readonly providerReference: string } | null> {
    const expected = payment.breakdown
      .map(({ rate, amount }) => `${payment.date} ${Number(rate)} ${amount}`)
      .sort();
    for await (const event of this.#rawEvents(providerReference)) {
      if (event['status_code'] !== PAYMENT_RECEIVED) continue;
      const found = recordsOf(event['details'])
        .flatMap((detail) => recordsOf(detail['reported_data']))
        .filter((data) => data['type_code'] === 'MEN')
        .map((data) => {
          const amount = Math.round(Number(data['amount']) * 100);
          return `${String(data['date'])} ${Number(data['value_percent'])} ${amount}`;
        })
        .sort();
      if (found.join() === expected.join()) return { providerReference: String(event['id']) };
    }
    return null;
  }

  async reportTransactions(transactions: readonly ReportedTransaction[]): Promise<void> {
    await this.#report('/v1.beta/b2c_transactions', transactions, (transaction) => {
      const amount = (value: MinorUnits) => formatAmount(value, transaction.currency);
      return {
        external_id: transaction.id,
        role_code: 'SE',
        category_code: transaction.category,
        date: transaction.date,
        currency: transaction.currency,
        tax_exclusive_amount: amount(transaction.excludingVat),
        tax_total: amount(transaction.vat),
        tax_subtotals: transaction.breakdown.map(({ rate, taxableAmount, taxAmount }) => ({
          tax_percent: rate,
          taxable_amount: amount(taxableAmount),
          tax_total: amount(taxAmount),
        })),
        // UNTDID 2475: VAT due on the date of the invoice. Only stated by sellers who opted for it.
        ...(transaction.vatDueOn === 'debit' && { tax_due_date_type_code: '5' }),
      };
    });
  }

  async reportPayments(payments: readonly ReportedPayment[]): Promise<void> {
    await this.#report('/v1.beta/b2c_payments', payments, ({ id, date, currency, breakdown }) => ({
      external_id: id,
      date,
      subtotals: breakdown.map(({ rate, amount }) => ({
        tax_percent: rate,
        amount: formatAmount(amount, currency),
        currency_code: currency,
      })),
    }));
  }

  /** Records are stored by `external_id`: one that is sent twice is ignored. */
  async #report<Item extends { readonly livemode: boolean }>(
    path: string,
    items: readonly Item[],
    write: (item: Item) => object,
  ): Promise<void> {
    this.#assertMode(items);
    if (items.length === 0) return;
    await this.#assertEnvironment();
    for (let start = 0; start < items.length; start += RECORDS_PER_REQUEST) {
      const data = items.slice(start, start + RECORDS_PER_REQUEST).map(write);
      await this.#client.request({ method: 'POST', path, body: json({ data }), repeat: 'safe' });
    }
  }

  /** Refuses test data in production, and real sales in the sandbox. */
  #assertMode(items: readonly { readonly livemode: boolean }[]): void {
    if (items.every(({ livemode }) => livemode === (this.environment === 'production'))) return;
    throw new BillingFRError(
      'PROVIDER_ENVIRONMENT_MISMATCH',
      'Live sales go to the production environment, and test sales to the sandbox.',
      { details: { environment: this.environment } },
    );
  }

  /**
   * Events of one invoice, oldest first. A sale declared to the administration has none until SUPER
   * PDP sends the report of the period, and `listInvoiceEvents` never returns them.
   */
  async getInvoiceEvents(providerReference: string): Promise<readonly InvoiceEvent[]> {
    if (providerReference.startsWith(DECLARATION_PREFIX)) {
      return this.#declarationEvents(providerReference);
    }
    const events: InvoiceEvent[] = [];
    for await (const event of this.#rawEvents(providerReference)) events.push(toEvent(event));
    return events;
  }

  async listInvoiceEvents(
    options: { readonly after?: string | null; readonly limit?: number } = {},
  ): Promise<InvoiceEventPage> {
    const { data, hasMore } = await this.#eventPage(options);
    const events = data.map(toEvent);
    return { events, cursor: events.at(-1)?.id ?? options.after ?? null, hasMore };
  }

  async lookupCompany(siren: string): Promise<DirectoryLookup> {
    await this.#assertEnvironment();
    const entries = asRecord(
      await this.#client.request({
        method: 'GET',
        path: '/v1.beta/french_directory/entries',
        query: { number: siren },
        repeat: 'safe',
      }),
    );
    const addresses = listOf(entries['data'])
      .filter((entry) => entry['is_active'] === true)
      .flatMap((entry) => addressOf(entry['identifier']));
    if (addresses.length > 0) {
      const general = addresses.find((address) => address.value === siren);
      const only = addresses.length === 1 ? addresses[0] : undefined;
      return { status: 'reachable', addresses, defaultAddress: general ?? only ?? null };
    }
    const companies = asRecord(
      await this.#client.request({
        method: 'GET',
        path: '/v1.beta/french_directory/companies',
        query: { number: siren },
        repeat: 'safe',
      }),
    );
    const isListed = listOf(companies['data']).some((company) => company['number'] === siren);
    return { status: isListed ? 'no_platform' : 'absent' };
  }

  /** Every event of an invoice, oldest first. */
  async *#rawEvents(invoiceId: string): AsyncGenerator<ApiRecord> {
    let after: string | null = null;
    for (;;) {
      const page: { data: ApiRecord[]; hasMore: boolean } = await this.#eventPage({
        after,
        invoiceId,
      });
      yield* page.data;
      const last = page.data.at(-1);
      if (!page.hasMore || !last) return;
      after = String(last['id']);
    }
  }

  async #eventPage(options: {
    readonly after?: string | null;
    readonly limit?: number;
    readonly invoiceId?: string;
  }): Promise<{ data: ApiRecord[]; hasMore: boolean }> {
    await this.#assertEnvironment();
    const page = asRecord(
      await this.#client.request({
        method: 'GET',
        path: '/v1.beta/invoice_events',
        query: {
          invoice_id: options.invoiceId,
          starting_after_id: options.after,
          limit: options.limit ?? PAGE,
        },
        repeat: 'safe',
      }),
    );
    const data = listOf(page['data']);
    return { data, hasMore: page['has_after'] === true && data.length > 0 };
  }

  /** Refuses to work with credentials of the other environment. Checked once. */
  #assertEnvironment(): Promise<void> {
    this.#environmentCheck ??= this.#checkEnvironment().catch((error: unknown) => {
      this.#environmentCheck = undefined;
      throw error;
    });
    return this.#environmentCheck;
  }

  async #checkEnvironment(): Promise<void> {
    const company = asRecord(
      await this.#client.request({
        method: 'GET',
        path: '/v1.beta/companies/me',
        repeat: 'safe',
      }),
    );
    if (company['env'] !== this.environment) {
      throw new BillingFRError(
        'PROVIDER_ENVIRONMENT_MISMATCH',
        `These credentials are not for the ${this.environment} environment of SUPER PDP.`,
        { remediation: 'Use the application that belongs to the right company.' },
      );
    }
  }
}

type ApiRecord = Readonly<Record<string, unknown>>;

const json = (value: unknown) => ({
  contentType: 'application/json',
  content: JSON.stringify(value),
});

const recordsOf = (value: unknown): ApiRecord[] =>
  Array.isArray(value) ? value.map(asRecord) : [];

function listOf(value: unknown): ApiRecord[] {
  if (!Array.isArray(value)) throw invalidResponse();
  return recordsOf(value);
}

const missingReference = (cause?: unknown) =>
  new BillingFRError(
    'SUBMISSION_OUTCOME_UNKNOWN',
    'SUPER PDP accepted the document without giving its identifier.',
    { cause, remediation: 'Look for the document before sending it again.' },
  );

/** Whether a declaration says the same as the one that was ignored in its favor. */
function isSameSale(declaration: ApiRecord, sale: ReturnType<typeof toForeignSale>): boolean {
  const buyer = asRecord(declaration['buyer']);
  const total = asRecord(declaration['total']);
  return (
    declaration['number'] === sale.number &&
    declaration['issue_date'] === sale.issue_date &&
    declaration['type_code'] === sale.type_code &&
    buyer['country'] === sale.buyer.country &&
    buyer['company_id'] === sale.buyer.company_id &&
    Number(total['tax_exclusive_amount']) === Number(sale.total.tax_exclusive_amount) &&
    Number(total['tax_amount']) === Number(sale.total.tax_amount)
  );
}

function referenceOf(declaration: ApiRecord): { readonly providerReference: string } {
  if (typeof declaration['id'] !== 'number') throw missingReference();
  return { providerReference: `${DECLARATION_PREFIX}${declaration['id']}` };
}

/** `0225:100000009` */
function addressOf(identifier: unknown): ElectronicAddress[] {
  const [, scheme, value] = /^(\w+):(.+)$/.exec(String(identifier)) ?? [];
  return scheme && value ? [{ scheme, value }] : [];
}

function toEvent(event: ApiRecord): InvoiceEvent {
  const code = event['status_code'];
  if (typeof event['id'] !== 'number' || typeof code !== 'string') throw invalidResponse();
  const { reason } = asRecord(event['data']);
  return {
    id: String(event['id']),
    providerReference: String(event['invoice_id']),
    status: STATUSES[code] ?? 'other',
    providerCode: code,
    occurredAt: String(event['created_at']),
    reasonCodes: recordsOf(event['details']).flatMap((detail) =>
      typeof detail['reason'] === 'string' ? detail['reason'] : [],
    ),
    message: typeof reason === 'string' && reason !== '' ? reason : null,
  };
}
