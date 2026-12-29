import { StripeFranceError } from '../../core/errors.ts';
import { toCii } from '../../invoicing/cii.ts';
import type { ElectronicAddress, ElectronicInvoice } from '../../invoicing/model.ts';
import {
  type DirectoryLookup,
  type ElectronicInvoicingProvider,
  type InvoiceEvent,
  type InvoiceEventPage,
  type InvoiceStatus,
  wasDiscarded,
} from '../../invoicing/provider.ts';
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
export class SuperPdpProvider implements ElectronicInvoicingProvider {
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
      query: { external_id: options.externalId, processing_rule: 'B2B' },
      body: { contentType: 'application/xml', content: toCii(invoice) },
      repeat: 'once',
      beforeSending: options.beforeSending,
    });
    const { id } = asRecord(body);
    if (typeof id !== 'number') {
      throw new StripeFranceError(
        'SUBMISSION_OUTCOME_UNKNOWN',
        'SUPER PDP accepted the invoice without giving its identifier.',
        { remediation: 'Look for the document before sending it again.' },
      );
    }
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

  async getInvoiceEvents(providerReference: string): Promise<readonly InvoiceEvent[]> {
    const events: InvoiceEvent[] = [];
    let after: string | null = null;
    for (;;) {
      const page: InvoiceEventPage = await this.#events({ after, invoiceId: providerReference });
      events.push(...page.events);
      if (!page.hasMore) return events;
      after = page.cursor;
    }
  }

  listInvoiceEvents(
    options: { readonly after?: string | null; readonly limit?: number } = {},
  ): Promise<InvoiceEventPage> {
    return this.#events(options);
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

  async #events(options: {
    readonly after?: string | null;
    readonly limit?: number;
    readonly invoiceId?: string;
  }): Promise<InvoiceEventPage> {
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
    const events = listOf(page['data']).map(toEvent);
    return {
      events,
      cursor: events.at(-1)?.id ?? options.after ?? null,
      hasMore: page['has_after'] === true && events.length > 0,
    };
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

function listOf(value: unknown): Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value)) throw invalidResponse();
  return value.map(asRecord);
}

/** `0225:100000009` */
function addressOf(identifier: unknown): ElectronicAddress[] {
  const [, scheme, value] = /^(\w+):(.+)$/.exec(String(identifier)) ?? [];
  return scheme && value ? [{ scheme, value }] : [];
}

function toEvent(event: Readonly<Record<string, unknown>>): InvoiceEvent {
  const code = event['status_code'];
  if (typeof event['id'] !== 'number' || typeof code !== 'string') throw invalidResponse();
  const details = Array.isArray(event['details']) ? event['details'].map(asRecord) : [];
  const { reason } = asRecord(event['data']);
  return {
    id: String(event['id']),
    providerReference: String(event['invoice_id']),
    status: STATUSES[code] ?? 'other',
    providerCode: code,
    occurredAt: String(event['created_at']),
    reasonCodes: details.flatMap((detail) =>
      typeof detail['reason'] === 'string' ? detail['reason'] : [],
    ),
    message: typeof reason === 'string' && reason !== '' ? reason : null,
  };
}
