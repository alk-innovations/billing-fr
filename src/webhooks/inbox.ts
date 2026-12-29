import { randomUUID } from 'node:crypto';
import type { StripeEventReference } from './event-reference.ts';

/** An event handed to one worker for the duration of its lease. */
export interface ClaimedEvent {
  readonly event: StripeEventReference;
  /** Number of times the event was claimed, this one included. */
  readonly attempt: number;
  /** Proves that the worker still owns the event. */
  readonly leaseToken: string;
}

/** What to do with an event whose handler failed. */
export interface EventFailure {
  /** Stable error code. Never store an error message: it may contain customer data. */
  readonly errorCode: string;
  /** When to try again, or `null` to give up and leave the event for a human. */
  readonly retryAt: Date | null;
}

/**
 * Durable inbox of Stripe events. In production it must be backed by a database: Stripe delivers
 * the same event more than once, to several processes, and memory survives neither a restart nor a
 * second instance.
 */
export interface WebhookInbox {
  /**
   * Records an event. Must be atomic: of two concurrent calls with the same key, exactly one
   * returns `stored`. Must resolve only once the event is durable, because the HTTP 200 that
   * follows tells Stripe never to send it again.
   */
  store(event: StripeEventReference): Promise<'stored' | 'duplicate'>;
  /** Leases events that are due. An event whose lease has expired is due again. */
  claim(options: {
    readonly limit: number;
    readonly leaseSeconds: number;
  }): Promise<ClaimedEvent[]>;
  /** Marks an event as processed. Must do nothing if the lease was lost. */
  complete(claimed: ClaimedEvent): Promise<void>;
  /** Records a failure. Must do nothing if the lease was lost. */
  fail(claimed: ClaimedEvent, failure: EventFailure): Promise<void>;
  /** Makes an event due again, whatever its state. Returns `false` if it is unknown. */
  replay(key: string): Promise<boolean>;
}

interface Entry {
  readonly event: StripeEventReference;
  status: 'pending' | 'processed' | 'failed';
  attempts: number;
  dueAt: number;
  leaseToken: string | null;
  errorCode: string | null;
}

/**
 * In-memory inbox for tests and local development. It forgets everything on restart and is not
 * shared between processes: never use it in production.
 */
export class InMemoryWebhookInbox implements WebhookInbox {
  readonly #entries = new Map<string, Entry>();
  readonly #now: () => number;

  constructor(options: { readonly now?: () => number } = {}) {
    this.#now = options.now ?? Date.now;
  }

  async store(event: StripeEventReference): Promise<'stored' | 'duplicate'> {
    if (this.#entries.has(event.key)) return 'duplicate';
    this.#entries.set(event.key, {
      event,
      status: 'pending',
      attempts: 0,
      dueAt: this.#now(),
      leaseToken: null,
      errorCode: null,
    });
    return 'stored';
  }

  async claim(options: { limit: number; leaseSeconds: number }): Promise<ClaimedEvent[]> {
    const due = [...this.#entries.values()]
      .filter((entry) => entry.status === 'pending' && entry.dueAt <= this.#now())
      .sort((a, b) => a.event.created - b.event.created)
      .slice(0, options.limit);
    return due.map((entry) => {
      const leaseToken = randomUUID();
      entry.leaseToken = leaseToken;
      entry.attempts += 1;
      entry.dueAt = this.#now() + options.leaseSeconds * 1000;
      return { event: entry.event, attempt: entry.attempts, leaseToken };
    });
  }

  async complete(claimed: ClaimedEvent): Promise<void> {
    const entry = this.#owned(claimed);
    if (!entry) return;
    entry.status = 'processed';
    entry.leaseToken = null;
  }

  async fail(claimed: ClaimedEvent, failure: EventFailure): Promise<void> {
    const entry = this.#owned(claimed);
    if (!entry) return;
    entry.status = failure.retryAt ? 'pending' : 'failed';
    entry.dueAt = failure.retryAt?.getTime() ?? entry.dueAt;
    entry.leaseToken = null;
    entry.errorCode = failure.errorCode;
  }

  async replay(key: string): Promise<boolean> {
    const entry = this.#entries.get(key);
    if (!entry) return false;
    entry.status = 'pending';
    entry.attempts = 0;
    entry.dueAt = this.#now();
    entry.leaseToken = null;
    return true;
  }

  /** State of an event, for assertions in tests. */
  inspect(key: string): { status: string; attempts: number; errorCode: string | null } | undefined {
    const entry = this.#entries.get(key);
    return entry && { status: entry.status, attempts: entry.attempts, errorCode: entry.errorCode };
  }

  #owned(claimed: ClaimedEvent): Entry | undefined {
    const entry = this.#entries.get(claimed.event.key);
    return entry?.leaseToken === claimed.leaseToken ? entry : undefined;
  }
}
