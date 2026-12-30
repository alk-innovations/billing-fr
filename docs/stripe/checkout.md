---
title: Checkout and new subscriptions
description: Charge the right VAT from the first payment, with Checkout or the API.
---

# Checkout and new subscriptions

A tax rate must be known when the subscription is created. So the address comes first.

## Checkout, for a customer you already know

Ask for the address in your own form, save it on the Stripe customer, decide, then open Checkout.

```ts
import { assertOneTaxSystem, toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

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

## Checkout inside your page

With Elements, Stripe lets your server change the rate while the customer types an address. Create the session
with `ui_mode: 'elements'`, send the address and the VAT number to your server when they change, decide, then:

```ts
import type { TaxDecision } from '@alk-innovations/billing-fr/tax';

export async function updateSessionVat(sessionId: string, forThisAddress: TaxDecision) {
  if (forThisAddress.status !== 'determined') return { status: 'ask', forThisAddress } as const;
  const { id: taxRate } = await billing.taxRates.ensure(forThisAddress, 'exclusive');
  // Every line, not only the first page: Stripe removes the ones that are left out.
  const items = [];
  for await (const { id, quantity } of stripe.checkout.sessions.listLineItems(sessionId)) {
    items.push({ id, quantity: quantity ?? 1, tax_rates: [taxRate] });
  }
  const session = await stripe.checkout.sessions.update(sessionId, { line_items: items });
  return { status: 'updated', total: session.amount_total } as const;
}
```

The rate is then on the items. When `checkout.session.completed` arrives, decide with the address that was
really given, and [plan the subscription](./subscriptions.md).

The full page of Checkout, hosted by Stripe or embedded, does not allow this. Payment Links accept no tax rate
at all. For both, ask for the country, the postal code and the VAT number on a page of yours first.

## When the address comes last

Start the subscription with a trial. Create the session with `billing_address_collection: 'required'` and
`tax_id_collection`, then decide on `checkout.session.completed`, and [plan and apply](./subscriptions.md) the
change before the first charge. Without a trial, the first invoice is paid **before** you know the VAT.

Do not use `dynamic_tax_rates`: Stripe is retiring it, and it cannot tell a business from a consumer.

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
