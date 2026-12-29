import { StripeFranceError } from '../../core/errors.ts';
import { formatAmount, type MinorUnits } from '../../core/money.ts';
import { toCii } from '../../invoicing/cii.ts';
import type { ElectronicAddress, ElectronicInvoice } from '../../invoicing/model.ts';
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
   * `validator`: the generated files pass the public validator of SUPER PDP. `contract`: tested
   * against the published API description only, never against the sandbox.
   */
  verification: {
    documentFormat: 'validator',
    invoiceSubmission: 'contract',
    creditNoteSubmission: 'contract',
    invoiceEvents: 'contract',
    directoryLookup: 'contract',
    invoicePayments: 'contract',
    transactionReporting: 'contract',
    paymentReporting: 'contract',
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
};

const PAGE = 1000;
const RECORDS_PER_REQUEST = 500;
const PAYMENT_RECEIVED = 'fr:212';

/**
 * SUPER PDP, an accredited French platform. **Experimental**: written from its public API
 * description, and not tested against its sandbox yet. See {@link SUPER_PDP_CAPABILITIES}.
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
      throw new StripeFranceError(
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
    const body = await this.#client.request({
      method: 'POST',
      path: '/v1.beta/invoices',
      query: {
        external_id: options.externalId,
        processing_rule: invoice.scope === 'B2BINT' ? 'B2BInt' : 'B2B',
      },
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
    options: { readonly sentAfter: string },
  ): Promise<{ readonly providerReference: string } | null> {
    await this.#assertEnvironment();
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
    throw new StripeFranceError(
      'PROVIDER_ENVIRONMENT_MISMATCH',
      'Live sales go to the production environment, and test sales to the sandbox.',
      { details: { environment: this.environment } },
    );
  }

  async getInvoiceEvents(providerReference: string): Promise<readonly InvoiceEvent[]> {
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
      throw new StripeFranceError(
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

const missingReference = () =>
  new StripeFranceError(
    'SUBMISSION_OUTCOME_UNKNOWN',
    'SUPER PDP accepted the document without giving its identifier.',
    { remediation: 'Look for the document before sending it again.' },
  );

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
