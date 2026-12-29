import type { Stripe } from 'stripe';

let sequence = 0;

/** Builds a synthetic Stripe event. Every identifier is made up. */
export function stripeEvent(
  type: string,
  object: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
): Stripe.Event {
  sequence += 1;
  const { previous_attributes, ...rest } = overrides;
  return {
    id: `evt_test_${sequence}`,
    object: 'event',
    api_version: '2026-12-16.endive',
    created: 1_788_220_800 + sequence,
    livemode: false,
    pending_webhooks: 1,
    request: null,
    type,
    data: { object, ...(previous_attributes !== undefined && { previous_attributes }) },
    ...rest,
  } as unknown as Stripe.Event;
}
