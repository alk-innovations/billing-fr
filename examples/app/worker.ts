import { setTimeout as sleep } from 'node:timers/promises';
import type { StripeFrance } from '@alk-innovations/stripe-france';
import type { WebhookHandlers } from '@alk-innovations/stripe-france/webhooks';

export interface WorkerOptions {
  readonly billing: StripeFrance;
  readonly handlers: WebhookHandlers;
  /** Ends the worker once the current batch is done. */
  readonly signal: AbortSignal;
  /** Wait when there is nothing to do, in milliseconds. */
  readonly idleMs?: number;
}

/**
 * Processes the inbox until it is told to stop. Several can run at the same time. A database that does
 * not answer for a while does not stop it.
 */
export async function runWorker({ billing, handlers, signal, idleMs = 5000 }: WorkerOptions) {
  while (!signal.aborted) {
    let claimed = 0;
    try {
      ({ claimed } = await billing.webhooks.process({
        handlers,
        onFailure: ({ event, errorCode, attempt, willRetry }) => {
          // Never log the error itself: it may hold customer data.
          console.warn({ event: event.key, type: event.type, errorCode, attempt, willRetry });
        },
      }));
    } catch {
      console.error({ worker: 'The inbox cannot be read. Trying again.' });
    }
    if (claimed === 0) await sleep(idleMs, undefined, { signal }).catch(() => undefined);
  }
}
