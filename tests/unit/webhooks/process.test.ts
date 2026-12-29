import { afterEach, describe, expect, it, vi } from 'vitest';
import { backoffDelay } from '../../../src/core/backoff.ts';
import { StripeFranceError } from '../../../src/core/errors.ts';
import {
  InMemoryWebhookInbox,
  processWebhookInbox,
  toEventReference,
} from '../../../src/webhooks/index.ts';
import { stripeEvent } from '../../support/stripe-events.ts';

const reference = (type = 'invoice.finalized', id = 'in_1') =>
  toEventReference(stripeEvent(type, { object: 'invoice', id }));

afterEach(() => {
  vi.useRealTimers();
});

describe('processWebhookInbox', () => {
  it('runs handlers, oldest event first, and ignores types without a handler', async () => {
    const inbox = new InMemoryWebhookInbox();
    const [first, second, other] = [reference(), reference(), reference('invoice.updated')];
    for (const event of [second, other, first]) await inbox.store(event);
    const seen: string[] = [];
    const result = await processWebhookInbox({
      inbox,
      handlers: {
        'invoice.finalized': async (event) => {
          seen.push(event.eventId);
        },
      },
    });
    expect(seen).toEqual([first.eventId, second.eventId]);
    expect(result).toEqual({ claimed: 3, processed: 3, retried: 0, abandoned: 0 });
    expect(inbox.inspect(other.key)?.status).toBe('processed');
  });

  it('retries later, then gives up, without blocking the other events', async () => {
    vi.useFakeTimers();
    const inbox = new InMemoryWebhookInbox();
    const [bad, good] = [reference('invoice.finalized', 'in_bad'), reference()];
    await inbox.store(bad);
    await inbox.store(good);
    const onFailure = vi.fn();
    const run = () =>
      processWebhookInbox({
        inbox,
        maxAttempts: 2,
        onFailure,
        handlers: {
          'invoice.finalized': async (event) => {
            if (event.objectId === 'in_bad') {
              throw new StripeFranceError('PROVIDER_UNAVAILABLE', 'down');
            }
          },
        },
      });

    expect(await run()).toEqual({ claimed: 2, processed: 1, retried: 1, abandoned: 0 });
    expect(await run()).toMatchObject({ claimed: 0 });
    vi.advanceTimersByTime(24 * 3_600_000);
    expect(await run()).toEqual({ claimed: 1, processed: 0, retried: 0, abandoned: 1 });
    vi.advanceTimersByTime(24 * 3_600_000);
    expect(await run()).toMatchObject({ claimed: 0 });
    expect(inbox.inspect(bad.key)).toEqual({
      status: 'failed',
      attempts: 2,
      errorCode: 'PROVIDER_UNAVAILABLE',
    });
    expect(onFailure).toHaveBeenLastCalledWith(
      expect.objectContaining({ errorCode: 'PROVIDER_UNAVAILABLE', willRetry: false }),
    );

    expect(await inbox.replay(bad.key)).toBe(true);
    expect(await inbox.replay('unknown')).toBe(false);
    expect(await run()).toMatchObject({ claimed: 1, retried: 1 });
  });

  it('stores a neutral code for errors it does not know', async () => {
    const inbox = new InMemoryWebhookInbox();
    const event = reference();
    await inbox.store(event);
    await processWebhookInbox({
      inbox,
      handlers: {
        'invoice.finalized': async () => {
          throw new Error('customer jane@example.com not found');
        },
      },
    });
    expect(inbox.inspect(event.key)?.errorCode).toBe('HANDLER_FAILED');
  });

  it('gives up on an event that keeps killing its worker', async () => {
    let now = 0;
    const inbox = new InMemoryWebhookInbox({ now: () => now });
    const event = reference();
    await inbox.store(event);
    for (let crash = 0; crash < 3; crash += 1) {
      await inbox.claim({ limit: 1, leaseSeconds: 60 });
      now += 61_000;
    }
    const handler = vi.fn();
    const onFailure = vi.fn();
    const result = await processWebhookInbox({
      inbox,
      maxAttempts: 3,
      handlers: { 'invoice.finalized': handler },
      onFailure,
    });
    expect(handler).not.toHaveBeenCalled();
    expect(result).toMatchObject({ claimed: 1, abandoned: 1 });
    expect(inbox.inspect(event.key)).toMatchObject({
      status: 'failed',
      errorCode: 'ATTEMPTS_EXHAUSTED',
    });
    expect(onFailure).toHaveBeenCalledOnce();
  });

  it('keeps going when the failure callback throws', async () => {
    const inbox = new InMemoryWebhookInbox();
    await inbox.store(reference());
    await inbox.store(reference());
    const result = await processWebhookInbox({
      inbox,
      handlers: {
        'invoice.finalized': async () => {
          throw new Error('handler');
        },
      },
      onFailure: () => {
        throw new Error('logger');
      },
    });
    expect(result).toMatchObject({ claimed: 2, retried: 2 });
  });

  it('hands an event to another worker once its lease has expired, and ignores the first one', async () => {
    let now = 0;
    const inbox = new InMemoryWebhookInbox({ now: () => now });
    const event = reference();
    await inbox.store(event);
    const [stalled] = await inbox.claim({ limit: 1, leaseSeconds: 60 });
    expect(await inbox.claim({ limit: 1, leaseSeconds: 60 })).toEqual([]);
    now += 61_000;
    const [current] = await inbox.claim({ limit: 1, leaseSeconds: 60 });
    expect(current?.attempt).toBe(2);
    if (!stalled || !current) return expect.unreachable();
    await inbox.complete(stalled);
    await inbox.fail(stalled, { errorCode: 'X', retryAt: null });
    expect(inbox.inspect(event.key)?.status).toBe('pending');
    await inbox.complete(current);
    expect(inbox.inspect(event.key)?.status).toBe('processed');
  });
});

describe('backoffDelay', () => {
  it('doubles up to the cap, with half of the delay left to chance', () => {
    const options = { baseMs: 1000, maxMs: 10_000 };
    const low = (attempt: number) => backoffDelay(attempt, { ...options, random: () => 0 });
    const high = (attempt: number) => backoffDelay(attempt, { ...options, random: () => 1 });
    expect([1, 2, 3, 4, 5, 6].map(low)).toEqual([500, 1000, 2000, 4000, 5000, 5000]);
    expect([1, 2, 3, 4, 5, 6].map(high)).toEqual([1000, 2000, 4000, 8000, 10_000, 10_000]);
    const delay = backoffDelay(1, options);
    expect(delay).toBeGreaterThanOrEqual(500);
    expect(delay).toBeLessThanOrEqual(1000);
  });
});
