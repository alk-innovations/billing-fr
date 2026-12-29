import type Stripe from 'stripe';

/** Creates the subscription of a new customer. In production since 2024. */
export function subscribe(stripe: Stripe, customerId: string, priceId: string) {
  return stripe.subscriptions.create({
    customer: customerId,
    items: [{ price: priceId }],
    automatic_tax: { enabled: true },
  });
}
