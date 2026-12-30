import { type BackoffOptions, backoffDelay } from '../core/backoff.ts';
import { isBillingFRError } from '../core/errors.ts';
import { type StripeEventReference, toEventReference } from './event-reference.ts';
import type { ClaimedEvent, WebhookInbox } from './inbox.ts';
import { type VerifyStripeWebhookOptions, verifyStripeWebhook } from './verify.ts';

/** Result of {@link receiveStripeWebhook}. Answer HTTP 200 in every case. */
export type ReceivedWebhook =
  /** `duplicate` means the event was already recorded. */
  | { readonly status: 'stored' | 'duplicate'; readonly event: StripeEventReference }
  /** The event is genuine, but comes from the other mode or from an account you do not accept. */
  | { readonly status: 'ignored'; readonly reason: 'mode' | 'account' };

/**
 * Verifies a webhook and records it in the inbox, without processing it.
 *
 * Answer HTTP 200 only after it resolves. If it rejects with `WEBHOOK_SIGNATURE_INVALID`, answer
 * HTTP 400. If it rejects because the database is down, answer HTTP 500: Stripe will deliver the
 * event again.
 */
export async function receiveStripeWebhook(
  options: VerifyStripeWebhookOptions & { readonly inbox: WebhookInbox },
): Promise<ReceivedWebhook> {
  let event: StripeEventReference;
  try {
    event = toEventReference(verifyStripeWebhook(options));
  } catch (error) {
    const code = isBillingFRError(error) ? error.code : undefined;
    if (code === 'WEBHOOK_MODE_MISMATCH') return { status: 'ignored', reason: 'mode' };
    if (code === 'WEBHOOK_ACCOUNT_MISMATCH') return { status: 'ignored', reason: 'account' };
    throw error;
  }
  return { status: await options.inbox.store(event), event };
}

/** Processes one event. Throw to have it tried again later. */
export type WebhookHandler = (event: StripeEventReference) => Promise<void>;

/** Event types the workflows of this library rely on. Any other Stripe event type is accepted. */
export type StripeEventType =
  | 'invoice.created'
  | 'invoice.finalized'
  | 'invoice.paid'
  | 'invoice.payment_failed'
  | 'invoice.voided'
  | 'invoice.marked_uncollectible'
  | 'invoice_payment.paid'
  | 'credit_note.created'
  | 'credit_note.updated'
  | 'credit_note.voided'
  | 'charge.refunded'
  | 'refund.created'
  | 'refund.updated'
  | 'refund.failed'
  | 'customer.updated'
  | 'customer.tax_id.created'
  | 'customer.tax_id.updated'
  | 'customer.tax_id.deleted'
  | 'customer.subscription.created'
  | 'customer.subscription.updated'
  | 'customer.subscription.deleted'
  | (string & {});

/** Handlers by event type. Events without a handler are marked as processed. */
export type WebhookHandlers = { readonly [Type in StripeEventType]?: WebhookHandler };

/** Options of {@link processWebhookInbox}. */
export interface ProcessWebhookInboxOptions {
  readonly inbox: WebhookInbox;
  readonly handlers: WebhookHandlers;
  /** Maximum number of events processed by this call. Defaults to 10. */
  readonly batchSize?: number;
  /**
   * How long a worker owns an event. It must exceed the longest handler, otherwise another worker
   * takes the event over while it is still being processed. Defaults to 300 seconds.
   */
  readonly leaseSeconds?: number;
  /** Attempts before the event is left for a human. Defaults to 10. */
  readonly maxAttempts?: number;
  /** Delay between attempts. Defaults to 30 seconds, doubling up to 6 hours. */
  readonly backoff?: BackoffOptions;
  /**
   * Called for each failure. Log the code and the event key, not the error itself. What it throws
   * is ignored.
   */
  readonly onFailure?: (failure: {
    readonly event: StripeEventReference;
    readonly attempt: number;
    readonly errorCode: string;
    readonly willRetry: boolean;
    readonly error: unknown;
  }) => void;
}

/** Counts returned by {@link processWebhookInbox}. */
export interface ProcessWebhookInboxResult {
  readonly claimed: number;
  readonly processed: number;
  readonly retried: number;
  /** Events that will not be tried again without {@link WebhookInbox.replay}. */
  readonly abandoned: number;
}

/**
 * Processes the events that are due, up to `batchSize`. Call it from a background worker or a scheduled job, never
 * from the webhook request itself.
 *
 * Delivery is at least once: a worker can crash after its handler succeeded and before the event
 * is marked as processed. Handlers must therefore be idempotent.
 */
export async function processWebhookInbox(
  options: ProcessWebhookInboxOptions,
): Promise<ProcessWebhookInboxResult> {
  const { inbox, handlers, maxAttempts = 10 } = options;
  const backoff = options.backoff ?? { baseMs: 30_000, maxMs: 6 * 3_600_000 };
  const result = { claimed: 0, processed: 0, retried: 0, abandoned: 0 };

  const fail = async (item: ClaimedEvent, errorCode: string, error: unknown): Promise<void> => {
    const willRetry = item.attempt < maxAttempts;
    await inbox.fail(item, {
      errorCode,
      retryAt: willRetry ? new Date(Date.now() + backoffDelay(item.attempt, backoff)) : null,
    });
    result[willRetry ? 'retried' : 'abandoned'] += 1;
    try {
      options.onFailure?.({
        event: item.event,
        attempt: item.attempt,
        errorCode,
        willRetry,
        error,
      });
    } catch {
      // A logging problem must not stop the other events.
    }
  };

  // One at a time, so that a lease only covers the event being processed, and a crash only costs
  // an attempt to the event that caused it. Parallelism comes from running several workers.
  for (let count = 0; count < (options.batchSize ?? 10); count += 1) {
    const [item] = await inbox.claim({ limit: 1, leaseSeconds: options.leaseSeconds ?? 300 });
    if (!item) break;
    result.claimed += 1;
    // Earlier attempts ended without an outcome: the event probably kills its worker.
    if (item.attempt > maxAttempts) {
      await fail(item, 'ATTEMPTS_EXHAUSTED', undefined);
      continue;
    }
    try {
      await handlers[item.event.type]?.(item.event);
    } catch (error) {
      await fail(item, isBillingFRError(error) ? error.code : 'HANDLER_FAILED', error);
      continue;
    }
    await inbox.complete(item);
    result.processed += 1;
  }
  return result;
}
