import type { Stripe } from 'stripe';
import { expectTypeOf, test } from 'vitest';
import {
  toEventReference,
  verifyStripeWebhook,
  type WebhookHandlers,
} from '../../src/webhooks/index.ts';

declare const stripe: Stripe;

test('verifyStripeWebhook returns the event type of the installed Stripe SDK', () => {
  const event = verifyStripeWebhook({ stripe, payload: '', signature: '', secret: '' });
  expectTypeOf(event).toEqualTypeOf<Stripe.Event>();
  if (event.type === 'invoice.finalized') {
    expectTypeOf(event.data.object).toEqualTypeOf<Stripe.Invoice>();
  }
  expectTypeOf(toEventReference).toBeCallableWith(event);
});

test('handlers receive a reference, never the payload', () => {
  const handlers: WebhookHandlers = {
    'invoice.finalized': async (event) => {
      expectTypeOf(event.objectId).toEqualTypeOf<string | null>();
      expectTypeOf(event).not.toHaveProperty('data');
    },
  };
  expectTypeOf(handlers).not.toBeAny();
});
