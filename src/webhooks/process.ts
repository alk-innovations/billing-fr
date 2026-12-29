import { type BackoffOptions, backoffDelay } from '../core/backoff.ts';
import { isStripeFranceError } from '../core/errors.ts';
import { type StripeEventReference, toEventReference } from './event-reference.ts';
import type { ClaimedEvent, WebhookInbox } from './inbox.ts';
import { type VerifyStripeWebhookOptions, verifyStripeWebhook } from './verify.ts';

/** Result of {@link receiveStripeWebhook}. */
export interface ReceivedWebhook {
  /** `duplicate` means the event was already recorded. Answer HTTP 200 in both cases. */
  readonly status: 'stored' | 'duplicate';
  readonly event: StripeEventReference;
}

/**
 * Verifies a webhook and records it in the inbox, without processing it.
 *
 * Answer HTTP 200 only after it resolves. If it rejects because the database is down, answer
 * HTTP 500: Stripe will deliver the event again.
 */
export async function receiveStripeWebhook(
  options: VerifyStripeWebhookOptions & { readonly inbox: WebhookInbox },
): Promise<ReceivedWebhook> {
  const event = toEventReference(verifyStripeWebhook(options));
  return { status: await options.inbox.store(event), event };
}

/** Processes one event. Throw to have it tried again later. */
export type WebhookHandler = (event: StripeEventReference) => Promise<void>;

/** Event types the workflows of this library rely on. Any other Stripe event type is accepted. */
export type StripeEventType =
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
  /** Events claimed at once. Defaults to 10. */
  readonly batchSize?: number;
  /**
   * How long a worker owns an event. It must exceed the longest batch, otherwise another worker
   * takes the event over while it is still being processed. Defaults to 300 seconds.
   */
  readonly leaseSeconds?: number;
  /** Attempts before the event is left for a human. Defaults to 10. */
  readonly maxAttempts?: number;
  /** Delay between attempts. Defaults to 30 seconds, doubling up to 6 hours. */
  readonly backoff?: BackoffOptions;
  /** Called for each failure. Log the code and the event key, not the error itself. */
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
 * Processes one batch of the inbox. Call it from a background worker or a scheduled job, never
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
  const claimed = await inbox.claim({
    limit: options.batchSize ?? 10,
    leaseSeconds: options.leaseSeconds ?? 300,
  });
  const result = { claimed: claimed.length, processed: 0, retried: 0, abandoned: 0 };

  const handle = async (item: ClaimedEvent): Promise<void> => {
    const handler = handlers[item.event.type];
    try {
      await handler?.(item.event);
    } catch (error) {
      const willRetry = item.attempt < maxAttempts;
      const errorCode = isStripeFranceError(error) ? error.code : 'HANDLER_FAILED';
      await inbox.fail(item, {
        errorCode,
        retryAt: willRetry ? new Date(Date.now() + backoffDelay(item.attempt, backoff)) : null,
      });
      result[willRetry ? 'retried' : 'abandoned'] += 1;
      options.onFailure?.({
        event: item.event,
        attempt: item.attempt,
        errorCode,
        willRetry,
        error,
      });
      return;
    }
    await inbox.complete(item);
    result.processed += 1;
  };

  // One at a time: parallelism comes from running several workers.
  for (const item of claimed) await handle(item);
  return result;
}
