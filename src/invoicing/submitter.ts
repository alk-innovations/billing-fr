import { createHash } from 'node:crypto';
import { isStripeFranceError, StripeFranceError } from '../core/errors.ts';
import { hasErrors, type InvoiceIssue } from './issues.ts';
import type { ElectronicInvoice, InvoiceSource } from './model.ts';
import type { ElectronicInvoicingProvider } from './provider.ts';
import type { SubmissionStore } from './submission-store.ts';
import { validateInvoice } from './validate.ts';

/** Options of {@link InvoiceSubmitter}. */
export interface InvoiceSubmitterOptions {
  readonly provider: ElectronicInvoicingProvider;
  /** Durable in production, such as `PostgresSubmissionStore`. */
  readonly store: SubmissionStore;
  /**
   * How long an attempt owns an invoice, in seconds. Defaults to 300. After an attempt whose outcome
   * is unknown, it is also the time left to the provider before looking for the invoice.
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

/** Identifier of a Stripe document: unique across accounts and modes, 64 characters at most. */
export function submissionId(source: InvoiceSource): string {
  const id = [
    source.stripeAccount ?? 'own',
    source.livemode ? 'live' : 'test',
    source.stripeId,
  ].join(':');
  return id.length <= 64 ? id : createHash('sha256').update(id).digest('hex');
}

/** JSON with sorted keys, so that equal contents have equal hashes. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

/**
 * Hash of what makes an invoice what it is. How and when it is paid is left out: an invoice sent
 * again after its payment is still the same invoice.
 */
function contentHash(invoice: ElectronicInvoice): string {
  const { framework: _, dueDate: __, paymentMeans: ___, totals, ...content } = invoice;
  const { excludingVat, vat, includingVat } = totals;
  return createHash('sha256')
    .update(canonicalJson({ ...content, totals: { excludingVat, vat, includingVat } }))
    .digest('hex');
}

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

    const key = this.#key(invoice);
    const attempt = { key, contentHash: contentHash(invoice), leaseSeconds: this.#leaseSeconds };
    let start = await this.#store.begin(attempt);
    if (start.status === 'uncertain') {
      const { leaseToken } = start;
      const externalId = submissionId(invoice.source);
      const found = await this.#provider.findInvoice(externalId, { issueDate: invoice.issueDate });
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
        return this.#send(invoice, key, start.leaseToken);
      case 'submitted':
        return { ...start, sentNow: false };
      case 'conflict':
        return { status: 'conflict' };
      default:
        return { status: 'in_progress' };
    }
  }

  /**
   * Allows an invoice to be sent again after the provider found it `invalid`, once it is corrected.
   *
   * Do not use it after `refused` or `rejected`: those are final, and the sale needs a new invoice
   * with a new number. Returns `false` when the invoice was not submitted under this reference.
   */
  async reopen(invoice: ElectronicInvoice, providerReference: string): Promise<boolean> {
    const events = await this.#provider.getInvoiceEvents(providerReference);
    const statuses = new Set(events.map((event) => event.status));
    if (!statuses.has('invalid') || statuses.has('deposited') || statuses.has('issued')) {
      throw new StripeFranceError(
        'INVALID_ARGUMENT',
        'Only an invoice the provider found invalid, and never transmitted, can be sent again.',
        { remediation: 'After a refusal or a rejection, issue a credit note and a new invoice.' },
      );
    }
    return this.#store.reopen({ key: this.#key(invoice), providerReference });
  }

  #key({ source }: ElectronicInvoice): string {
    const { name, environment } = this.#provider;
    return `${name}:${environment}:${submissionId(source)}`;
  }

  #assertCanSend({ scope, source }: ElectronicInvoice): void {
    if (scope !== 'B2B') {
      throw new StripeFranceError(
        'INVALID_ARGUMENT',
        'Only sales between businesses established in France are e-invoiced.',
        { remediation: 'Report the other sales with the reporting module.' },
      );
    }
    if (source.livemode !== (this.#provider.environment === 'production')) {
      throw new StripeFranceError(
        'PROVIDER_ENVIRONMENT_MISMATCH',
        'Live invoices go to the production environment, and test invoices to the sandbox.',
        { details: { livemode: source.livemode, environment: this.#provider.environment } },
      );
    }
  }

  async #send(
    invoice: ElectronicInvoice,
    key: string,
    leaseToken: string,
  ): Promise<SubmissionResult> {
    let sent: { readonly providerReference: string };
    try {
      sent = await this.#provider.submitInvoice(invoice, {
        externalId: submissionId(invoice.source),
      });
    } catch (error) {
      if (isStripeFranceError(error) && error.code !== 'SUBMISSION_OUTCOME_UNKNOWN') {
        await this.#store.finish({ key, leaseToken, outcome: { status: 'not_sent' } });
        throw error;
      }
      // The lease is kept on purpose: when it ends, the store answers `uncertain`.
      if (isStripeFranceError(error)) throw error;
      throw new StripeFranceError(
        'SUBMISSION_OUTCOME_UNKNOWN',
        'The provider failed in an unexpected way: it may have received the invoice.',
        { cause: error, remediation: 'Submit again later: the provider is asked first.' },
      );
    }
    await this.#store.finish({ key, leaseToken, outcome: { status: 'submitted', ...sent } });
    return { status: 'submitted', ...sent, sentNow: true };
  }
}
