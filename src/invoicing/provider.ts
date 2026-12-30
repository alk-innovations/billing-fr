import type { ElectronicAddress, ElectronicInvoice, InvoiceScope } from './model.ts';
import type { ReportedPayment } from './payments.ts';

/**
 * What happened to an invoice, in terms every platform shares. The names follow the French life
 * cycle; the code of each official status is in brackets.
 *
 * - `queued`: received by the provider, not checked yet.
 * - `invalid`: the provider found errors and did not transmit the invoice. Correct it, then send it
 *   again.
 * - `deposited` (200), `issued` (201), `received` (202), `made_available` (203).
 * - `in_process` (204), `approved` (205), `partially_approved` (206), `disputed` (207),
 *   `suspended` (208), `completed` (209): said by the buyer, or by you for `completed`.
 * - `refused` (210): by the buyer. Final: a new invoice needs a new number.
 * - `payment_sent` (211): by the buyer.
 * - `payment_received` (212): by you.
 * - `rejected` (213): by a platform. Final: a new invoice needs a new number.
 * - `other`: see the provider's own code.
 */
export type InvoiceStatus =
  | 'queued'
  | 'invalid'
  | 'deposited'
  | 'issued'
  | 'received'
  | 'made_available'
  | 'in_process'
  | 'approved'
  | 'partially_approved'
  | 'disputed'
  | 'suspended'
  | 'completed'
  | 'refused'
  | 'payment_sent'
  | 'payment_received'
  | 'rejected'
  | 'other';

/** Something that happened to an invoice. Events add up: an invoice has no single current state. */
export interface InvoiceEvent {
  /** Identifier at the provider. Use it to ignore events you already have. */
  readonly id: string;
  readonly providerReference: string;
  readonly status: InvoiceStatus;
  /** Code used by the provider, such as `fr:210`. */
  readonly providerCode: string;
  /** ISO 8601. */
  readonly occurredAt: string;
  /** Codes that explain a refusal, a rejection or a dispute. */
  readonly reasonCodes: readonly string[];
  /** Explanation in words. It may come from the buyer: treat it as untrusted text. */
  readonly message: string | null;
}

/** A page of events. */
export interface InvoiceEventPage {
  readonly events: readonly InvoiceEvent[];
  /** Pass it as `after` in the next call. Store it. `null` when there has never been an event. */
  readonly cursor: string | null;
  readonly hasMore: boolean;
}

/**
 * What the French directory says about a company.
 *
 * - `reachable`: it has an address, so it can receive electronic invoices.
 * - `no_platform`: it is subject to the reform, but has not chosen a platform yet.
 * - `absent`: it is not subject to the reform, or it is missing by mistake.
 */
export type DirectoryLookup =
  | {
      readonly status: 'reachable';
      readonly addresses: readonly ElectronicAddress[];
      /**
       * Address to use when nothing else is known: the plain SIREN, or the only address there is.
       * `null` when the company has several and none is general: ask it which one to use.
       */
      readonly defaultAddress: ElectronicAddress | null;
    }
  | { readonly status: 'no_platform' | 'absent' };

/** An accredited platform, or a service in front of one. */
export interface ElectronicInvoicingProvider {
  /** Short stable name, part of the keys of the submission store. */
  readonly name: string;
  readonly environment: 'sandbox' | 'production';
  /**
   * Sends an invoice once. With the scope `B2BINT`, it is declared to the administration instead: the
   * customer, established abroad, receives nothing from the platform.
   *
   * Must throw `SUBMISSION_OUTCOME_UNKNOWN` when the provider may have received it without
   * confirming, and any other error only when it certainly did not take it.
   */
  submitInvoice(
    invoice: ElectronicInvoice,
    options: {
      readonly externalId: string;
      /**
       * Must be awaited right before each request that can deliver the invoice, repeated ones
       * included. When it throws, nothing may be sent any more, and the error must be passed on.
       */
      readonly beforeSending?: () => Promise<void>;
    },
  ): Promise<{ readonly providerReference: string }>;
  /**
   * Looks for an invoice sent earlier with an external identifier.
   *
   * Must skip the ones the provider found invalid and never transmitted: a corrected invoice has the
   * same identifier.
   */
  findInvoice(
    externalId: string,
    options: {
      /** Instant before which it cannot have been sent, in ISO 8601. */
      readonly sentAfter: string;
      /** Scope of the invoice, for platforms that keep declarations apart. */
      readonly scope: InvoiceScope;
    },
  ): Promise<{ readonly providerReference: string } | null>;
  /**
   * Adds the "payment received" status to an invoice. Same contract as `submitInvoice`. Returns the
   * reference of the event.
   */
  reportInvoicePayment(
    providerReference: string,
    payment: ReportedPayment,
    options?: { readonly beforeSending?: () => Promise<void> },
  ): Promise<{ readonly providerReference: string }>;
  /** Looks for a payment reported earlier on an invoice. */
  findInvoicePayment(
    providerReference: string,
    payment: ReportedPayment,
  ): Promise<{ readonly providerReference: string } | null>;
  /** Events of one invoice, oldest first. */
  getInvoiceEvents(providerReference: string): Promise<readonly InvoiceEvent[]>;
  /** Events of every invoice, oldest first. Call it regularly with the last cursor. */
  listInvoiceEvents(options?: {
    readonly after?: string | null;
    readonly limit?: number;
  }): Promise<InvoiceEventPage>;
  /** Looks a company up in the French directory. */
  lookupCompany(siren: string): Promise<DirectoryLookup>;
}

/**
 * Whether the provider found an invoice invalid before it transmitted it. Such an invoice does not
 * exist for anyone else: once corrected, it can be sent again with the same number.
 */
export function wasDiscarded(events: readonly InvoiceEvent[]): boolean {
  const statuses = new Set(events.map(({ status }) => status));
  return statuses.has('invalid') && !statuses.has('deposited') && !statuses.has('issued');
}
