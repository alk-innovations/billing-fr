import { createHash } from 'node:crypto';
import { BillingFRError, isBillingFRError } from '../core/errors.ts';
import { documentId } from './document-id.ts';
import { hasErrors, type InvoiceIssue } from './issues.ts';
import type { ElectronicInvoice } from './model.ts';
import type { ReportedPayment } from './payments.ts';
import { type ElectronicInvoicingProvider, wasDiscarded } from './provider.ts';
import type { SubmissionStore } from './submission-store.ts';
import { validateInvoice } from './validate.ts';

/** Options of {@link InvoiceSubmitter}. */
export interface InvoiceSubmitterOptions {
  readonly provider: ElectronicInvoicingProvider;
  /** Durable in production, such as `PostgresSubmissionStore`. */
  readonly store: SubmissionStore;
  /**
   * How long an attempt owns an invoice, in seconds, from the last request that may have delivered
   * it. Defaults to 300. It must be longer than a request can last. After an attempt whose outcome is
   * unknown, it is also the time left to the provider before looking for the invoice.
   */
  readonly leaseSeconds?: number;
}

/**
 * Result of a submission.
 *
 * - `submitted`: the provider has the invoice. It has not accepted it yet: follow its events.
 * - `ready`: dry run. The invoice passed every local check.
 * - `invalid`: nothing was sent, see `issues`.
 * - `in_progress`: another worker is sending it, or an earlier attempt is not settled. Try later.
 * - `conflict`: the same Stripe document was sent before with other content.
 */
export type SubmissionResult =
  | {
      readonly status: 'submitted';
      readonly providerReference: string;
      /** `false` when it was already there. */
      readonly sentNow: boolean;
    }
  | { readonly status: 'ready' }
  | { readonly status: 'invalid'; readonly issues: readonly InvoiceIssue[] }
  | { readonly status: 'in_progress' | 'conflict' };

/** Result of a payment report. Each status means the same as in {@link SubmissionResult}. */
export type PaymentReportResult = Extract<
  SubmissionResult,
  { readonly status: 'submitted' | 'in_progress' | 'conflict' }
>;

/** Something to send once. */
interface Work {
  readonly key: string;
  readonly contentHash: string;
  /** Whether `find` recognizes it by its identifier, or only by its content. */
  readonly foundBy: 'identifier' | 'content';
  readonly find: () => Promise<{ readonly providerReference: string } | null>;
  readonly send: (
    beforeSending: () => Promise<void>,
  ) => Promise<{ readonly providerReference: string }>;
}

/** JSON with sorted keys, so that equal contents have equal hashes. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

const hash = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');

/**
 * Hash of what makes an invoice what it is. How and when it is paid is left out: an invoice sent
 * again after its payment is still the same invoice.
 */
function contentHash(invoice: ElectronicInvoice): string {
  const { framework: _, dueDate: __, paymentMeans: ___, totals, ...content } = invoice;
  const { excludingVat, vat, includingVat } = totals;
  return hash({ ...content, totals: { excludingVat, vat, includingVat } });
}

const outcomeUnknown = (cause?: unknown) =>
  new BillingFRError(
    'SUBMISSION_OUTCOME_UNKNOWN',
    'The provider failed in an unexpected way: it may have received the invoice.',
    { cause, remediation: 'Submit again later: the provider is asked first.' },
  );

/**
 * Sends invoices to a provider, once each.
 *
 * The provider may not recognize a duplicate, and a duplicate is an accounting document of its own.
 * So an attempt whose outcome is unknown is never repeated blindly: the next call first asks the
 * provider whether it has the invoice.
 *
 * @example
 * ```ts
 * const submitter = new InvoiceSubmitter({ provider, store });
 * const result = await submitter.submit(invoice);
 * if (result.status === 'invalid') console.error(result.issues);
 * ```
 */
export class InvoiceSubmitter {
  readonly #provider: ElectronicInvoicingProvider;
  readonly #store: SubmissionStore;
  readonly #leaseSeconds: number;

  constructor(options: InvoiceSubmitterOptions) {
    this.#provider = options.provider;
    this.#store = options.store;
    this.#leaseSeconds = options.leaseSeconds ?? 300;
  }

  /**
   * Checks an invoice, then sends it unless the provider already has it.
   *
   * Errors of the provider are thrown. When `retryable` is `true`, nothing was sent: call again
   * later. After `SUBMISSION_OUTCOME_UNKNOWN`, call again later too: the result is `in_progress`
   * until the lease ends, then the provider is asked.
   */
  async submit(
    invoice: ElectronicInvoice,
    options: { readonly dryRun?: boolean } = {},
  ): Promise<SubmissionResult> {
    this.#assertCanSend(invoice);
    const issues = validateInvoice(invoice);
    if (hasErrors(issues)) return { status: 'invalid', issues };
    if (options.dryRun) return { status: 'ready' };

    const externalId = documentId(invoice.source);
    return this.#once({
      key: this.#key(invoice),
      contentHash: contentHash(invoice),
      foundBy: 'identifier',
      find: () =>
        this.#provider.findInvoice(externalId, {
          sentAfter: invoice.source.finalizedAt,
          scope: invoice.scope,
        }),
      send: (beforeSending) => this.#provider.submitInvoice(invoice, { externalId, beforeSending }),
    });
  }

  /**
   * Says that an invoice was paid, or refunded, with the "payment received" status. Each
   * payment is reported once, by its identifier.
   *
   * Only needed when `routeSale` answers `invoice_status`. Call it for each partial payment. Two
   * payments of the same invoice, day and amounts cannot be told apart if the outcome of the second
   * one is unknown: it is then taken for the first.
   *
   * After `SUBMISSION_OUTCOME_UNKNOWN`, call it again with the same payment. Another date or amount
   * gives a `conflict`: settle the first report, then cancel it with `reverseRecord`.
   *
   * @param providerReference - Reference of the invoice, returned by `submit`.
   */
  async reportPayment(
    invoice: ElectronicInvoice,
    providerReference: string,
    payment: ReportedPayment,
  ): Promise<PaymentReportResult> {
    this.#assertCanSend(invoice);
    if (invoice.scope === 'B2BINT') {
      throw new BillingFRError(
        'INVALID_ARGUMENT',
        'Payments of sales to businesses abroad are not reported: you owe no French VAT on them.',
        { remediation: 'Call reportPayment only when routeSale answers `invoice_status`.' },
      );
    }
    return this.#once({
      // An invoice that was reopened has another reference, and none of its payments yet.
      key: `${this.#key(invoice)}:${providerReference}:${payment.id}`,
      contentHash: hash(payment),
      foundBy: 'content',
      find: () => this.#provider.findInvoicePayment(providerReference, payment),
      send: (beforeSending) =>
        this.#provider.reportInvoicePayment(providerReference, payment, { beforeSending }),
    });
  }

  /**
   * Allows an invoice to be sent again after the provider found it `invalid`, once it is corrected.
   *
   * Do not use it after `refused` or `rejected`: those are final, and the sale needs a new invoice
   * with a new number. Returns `false` when the invoice was not submitted under this reference.
   */
  async reopen(invoice: ElectronicInvoice, providerReference: string): Promise<boolean> {
    if (!wasDiscarded(await this.#provider.getInvoiceEvents(providerReference))) {
      throw new BillingFRError(
        'INVALID_ARGUMENT',
        'Only an invoice the provider found invalid, and never transmitted, can be sent again.',
        { remediation: 'After a refusal or a rejection, issue a credit note and a new invoice.' },
      );
    }
    return this.#store.reopen({ key: this.#key(invoice), providerReference });
  }

  #key({ source }: ElectronicInvoice): string {
    const { name, environment } = this.#provider;
    return `${name}:${environment}:${documentId(source)}`;
  }

  #assertCanSend({ scope, source }: ElectronicInvoice): void {
    if (scope !== 'B2B' && scope !== 'B2BINT') {
      throw new BillingFRError(
        'INVALID_ARGUMENT',
        'Invoices to consumers are not sent to a platform: it does not need their identity.',
        { remediation: 'Report these sales in daily totals, with toReportedTransaction.' },
      );
    }
    if (source.livemode !== (this.#provider.environment === 'production')) {
      throw new BillingFRError(
        'PROVIDER_ENVIRONMENT_MISMATCH',
        'Live invoices go to the production environment, and test invoices to the sandbox.',
        { details: { livemode: source.livemode, environment: this.#provider.environment } },
      );
    }
  }

  /** Sends something once, or finds out whether an earlier attempt did. */
  async #once(work: Work): Promise<PaymentReportResult> {
    const { key } = work;
    const attempt = { key, contentHash: work.contentHash, leaseSeconds: this.#leaseSeconds };
    let start = await this.#store.begin(attempt);
    if (start.status === 'uncertain') {
      const { leaseToken } = start;
      // The provider cannot be asked for a content that is no longer known. The attempt stays open:
      // the first content, sent again, settles it.
      if (start.contentChanged && work.foundBy === 'content') return { status: 'conflict' };
      const found = await work.find();
      if (found) {
        await this.#store.finish({ key, leaseToken, outcome: { status: 'submitted', ...found } });
        return start.contentChanged
          ? { status: 'conflict' }
          : { status: 'submitted', ...found, sentNow: false };
      }
      await this.#store.finish({ key, leaseToken, outcome: { status: 'not_sent' } });
      start = await this.#store.begin(attempt);
    }
    switch (start.status) {
      case 'started':
        return this.#send(work, start.leaseToken);
      case 'submitted':
        return { ...start, sentNow: false };
      case 'conflict':
        return { status: 'conflict' };
      default:
        return { status: 'in_progress' };
    }
  }

  async #send({ key, send }: Work, leaseToken: string): Promise<PaymentReportResult> {
    const lease = { key, leaseToken, leaseSeconds: this.#leaseSeconds };
    let isLeaseLost = false;
    // A provider may wait a long time before it sends, for example when it is rate limited. Another
    // worker may have taken over in the meantime.
    const beforeSending = async () => {
      isLeaseLost = !(await this.#store.renew(lease));
      if (isLeaseLost) throw outcomeUnknown();
    };
    let sent: { readonly providerReference: string };
    try {
      sent = await send(beforeSending);
    } catch (error) {
      if (isLeaseLost) return { status: 'in_progress' };
      if (isBillingFRError(error) && error.code !== 'SUBMISSION_OUTCOME_UNKNOWN') {
        await this.#store.finish({ key, leaseToken, outcome: { status: 'not_sent' } });
        throw error;
      }
      // The attempt stays open on purpose: when its lease ends, the store answers `uncertain`. The
      // lease starts again now, to leave the provider the time to show what it received. If that
      // fails, it still runs since the last request.
      await this.#store.renew(lease).catch(() => false);
      throw isBillingFRError(error) ? error : outcomeUnknown(error);
    }
    await this.#store.finish({ key, leaseToken, outcome: { status: 'submitted', ...sent } });
    return { status: 'submitted', ...sent, sentNow: true };
  }
}
