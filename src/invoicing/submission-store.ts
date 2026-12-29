import { randomUUID } from 'node:crypto';

/**
 * State of a submission before a new attempt.
 *
 * - `started`: this caller owns the attempt and may send the document.
 * - `in_progress`: another worker is sending it right now.
 * - `submitted`: the provider already has it.
 * - `uncertain`: an earlier attempt may or may not have reached the provider. This caller owns the
 *   reconciliation, and must ask the provider before sending anything.
 *   `contentChanged` tells that the content differs from the one that may have been sent. If the
 *   provider has nothing, finish with `not_sent` and begin again.
 * - `conflict`: another content was already submitted, or is being sent, under the same key.
 */
export type SubmissionStart =
  | { readonly status: 'started'; readonly leaseToken: string }
  | {
      readonly status: 'uncertain';
      readonly leaseToken: string;
      readonly contentChanged: boolean;
    }
  | { readonly status: 'in_progress' | 'conflict' }
  | { readonly status: 'submitted'; readonly providerReference: string };

/**
 * How an attempt ended. When nobody knows, do not finish it: the store answers `uncertain` once the
 * lease ends.
 */
export type SubmissionOutcome =
  | { readonly status: 'submitted'; readonly providerReference: string }
  /** The provider refused the document, or never received it: sending it again is safe. */
  | { readonly status: 'not_sent' };

/**
 * Durable record of submissions. It is what prevents the same accounting document from being sent
 * twice, so in production it must be backed by a database.
 */
export interface SubmissionStore {
  /**
   * Starts an attempt. Must be atomic: of several concurrent calls with the same key, only one
   * may get `started` or `uncertain`. An attempt whose lease expired without an outcome must come
   * back as `uncertain`, because its worker may have died after sending.
   */
  begin(options: {
    /** Unique key of the document, for example `own:live:in_123`. */
    readonly key: string;
    /** Hash of the document, used to detect a key reused with another content. */
    readonly contentHash: string;
    readonly leaseSeconds: number;
  }): Promise<SubmissionStart>;
  /**
   * Makes the lease of an attempt last `leaseSeconds` from now. Must return `false`, and change
   * nothing, when the attempt does not own the document any more, even if nobody took it over yet.
   */
  renew(options: {
    readonly key: string;
    readonly leaseToken: string;
    readonly leaseSeconds: number;
  }): Promise<boolean>;
  /** Records the outcome of an attempt. Must do nothing if the lease was lost. */
  finish(options: {
    readonly key: string;
    readonly leaseToken: string;
    readonly outcome: SubmissionOutcome;
  }): Promise<void>;
  /**
   * Turns a `submitted` document back into one that was not sent, because the provider discarded it.
   * Must return `false`, and change nothing, unless it was submitted under this reference.
   */
  reopen(options: { readonly key: string; readonly providerReference: string }): Promise<boolean>;
}

interface Entry {
  status: 'sending' | 'submitted' | 'not_sent';
  contentHash: string;
  leaseToken: string;
  leaseExpiresAt: number;
  providerReference: string | null;
}

/**
 * In-memory submission store for tests and local development. Never use it in production: a restart
 * would forget what was sent, and invoices would be sent twice.
 */
export class InMemorySubmissionStore implements SubmissionStore {
  readonly #entries = new Map<string, Entry>();
  readonly #now: () => number;

  constructor(options: { readonly now?: () => number } = {}) {
    this.#now = options.now ?? Date.now;
  }

  async begin(options: {
    key: string;
    contentHash: string;
    leaseSeconds: number;
  }): Promise<SubmissionStart> {
    const entry = this.#entries.get(options.key);
    const leaseToken = randomUUID();
    const leaseExpiresAt = this.#now() + options.leaseSeconds * 1000;
    if (!entry || entry.status === 'not_sent') {
      this.#entries.set(options.key, {
        status: 'sending',
        contentHash: options.contentHash,
        leaseToken,
        leaseExpiresAt,
        providerReference: null,
      });
      return { status: 'started', leaseToken };
    }
    const contentChanged = entry.contentHash !== options.contentHash;
    if (entry.status === 'submitted' || entry.leaseExpiresAt > this.#now()) {
      if (contentChanged) return { status: 'conflict' };
      return entry.status === 'submitted'
        ? { status: 'submitted', providerReference: String(entry.providerReference) }
        : { status: 'in_progress' };
    }
    // The hash stays the one of the content that may have been sent.
    Object.assign(entry, { status: 'sending', leaseToken, leaseExpiresAt });
    return { status: 'uncertain', leaseToken, contentChanged };
  }

  async renew(options: {
    key: string;
    leaseToken: string;
    leaseSeconds: number;
  }): Promise<boolean> {
    const entry = this.#entries.get(options.key);
    if (
      entry?.status !== 'sending' ||
      entry.leaseToken !== options.leaseToken ||
      entry.leaseExpiresAt <= this.#now()
    ) {
      return false;
    }
    entry.leaseExpiresAt = this.#now() + options.leaseSeconds * 1000;
    return true;
  }

  async finish(options: {
    key: string;
    leaseToken: string;
    outcome: SubmissionOutcome;
  }): Promise<void> {
    const entry = this.#entries.get(options.key);
    if (entry?.status !== 'sending' || entry.leaseToken !== options.leaseToken) return;
    entry.status = options.outcome.status;
    entry.leaseExpiresAt = this.#now();
    entry.providerReference =
      options.outcome.status === 'submitted' ? options.outcome.providerReference : null;
  }

  async reopen(options: { key: string; providerReference: string }): Promise<boolean> {
    const entry = this.#entries.get(options.key);
    if (entry?.status !== 'submitted' || entry.providerReference !== options.providerReference) {
      return false;
    }
    entry.status = 'not_sent';
    entry.providerReference = null;
    return true;
  }
}
