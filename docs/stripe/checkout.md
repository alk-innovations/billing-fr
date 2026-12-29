---
title: Checkout and new subscriptions
description: Charge the right VAT from the first payment, with Checkout or the API.
---

# Checkout and new subscriptions

A tax rate must be known when the subscription is created. So the address comes first.

## Checkout, for a customer you already know

Ask for the address in your own form, save it on the Stripe customer, decide, then open Checkout.

```ts
import { assertOneTaxSystem, toTaxCustomer } from '@alk-innovations/stripe-france/stripe';

export async function openCheckout(customerId: string, priceId: string) {
  const customer = await stripe.customers.retrieve(customerId, { expand: ['tax_ids'] });
  if (customer.deleted) throw new Error('This customer was deleted.');
  const decision = await billing.tax.resolve({
    customer: toTaxCustomer(customer, { type: 'company' }),
    serviceType: 'saas',
    transactionDate: new Date(),
  });
  if (decision.status !== 'determined') return { status: 'ask', decision } as const;

  const taxRate = await billing.taxRates.ensure(decision, 'exclusive');
  const session = await stripe.checkout.sessions.create(
    assertOneTaxSystem({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      subscription_data: { default_tax_rates: [taxRate.id], trial_period_days: 14 },
      success_url: 'https://example.com/done',
    }),
  );
  return { status: 'open', url: session.url } as const;
}
```

::: warning Do not let Checkout change the address
The VAT was decided for the address you had. Do not pass `customer_update: { address: 'auto' }`, or
decide again when the session completes.
:::

## Checkout, for an unknown customer

When the address is only known at the end, start the subscription with a trial, or set the VAT before
the first renewal:

1. create the session with `billing_address_collection: 'required'` and `tax_id_collection`;
2. on `checkout.session.completed`, decide the VAT with the address collected;
3. [plan and apply](./subscriptions.md) the change.

Without a trial, the first invoice is paid **before** you know the VAT. Prefer to ask for the address
first. `dynamic_tax_rates` of Checkout chooses a rate by country, but it does not support every territory,
nor can it tell a business from a consumer.

## With the API

Pass the rate in `default_tax_rates`, as in the [quickstart](../guide/quickstart.md). Every invoice of
the subscription uses it: renewals, prorations and one-off lines.

## Trials

A trial creates an invoice of EUR 0. There is nothing to send to a platform: the mapping answers
`NOTHING_INVOICED`. Decide the VAT again when the trial ends, since the first real sale is on that
date.

## Prices with or without VAT

Set `tax_behavior` on your prices, and use the same word for the rate:

| Your price | `tax_behavior` | Rate |
|---|---|---|
| EUR 20 plus VAT | `exclusive` | `ensure(decision, 'exclusive')` |
| EUR 24 with VAT | `inclusive` | `ensure(decision, 'inclusive')` |

With inclusive prices, the customer always pays the same amount, and what you keep depends on the rate.
