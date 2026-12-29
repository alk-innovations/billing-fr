---
title: Customers
description: Turn a Stripe customer into the customer of a tax decision.
---

# Customers

Stripe knows the billing address and the tax numbers of a customer. It knows neither its legal form nor
its VAT status. `billing.customer` puts both together.

```ts
export async function decideFor(customerId: string) {
  return billing.tax.resolve({
    customer: await billing.customer(customerId, {
      type: 'association',
      vatStatus: 'non_taxable',
    }),
    serviceType: 'saas',
    transactionDate: new Date(),
  });
}
```

A deleted customer throws `STRIPE_OBJECT_UNSUPPORTED`.

When you already have the Stripe customer, pass it to `toTaxCustomer`, which makes no request. Retrieve it with
`expand: ['tax_ids']`. Without them the function throws `STRIPE_OBJECT_NOT_EXPANDED`, because it could not tell
a customer without a VAT number from a customer whose numbers were not loaded.

When a customer has several VAT numbers, the one you checked comes first, then the one of its country.

To accept the check Stripe made of a European VAT number, add `useStripeVerification: true`. See
[VAT numbers](../vat/vat-numbers.md#let-stripe-check).

## The address

Collect the country and the postal code before the first payment. In Checkout, set
`billing_address_collection: 'required'`.

The address of the Stripe customer must be the place where the business is established, or where the consumer lives. The address of the card
can differ: use it as [evidence](../vat/european-union.md#evidence-of-location), not as the address.

## When a customer changes

An address or a VAT number that changes may change the VAT. Nothing happens by itself: listen to the
events, decide again, and choose.

```ts
import { mayAffectTax, type StripeEventReference } from '@alk-innovations/billing-fr/webhooks';

/** Handler of `customer.updated` and `customer.tax_id.*`. */
export async function onCustomerChanged(event: StripeEventReference) {
  if (!mayAffectTax(event) || !event.customerId) return;
  const decision = await decideFor(event.customerId);
  for await (const { id } of stripe.subscriptions.list({ customer: event.customerId })) {
    const plan = await billing.subscriptions.plan(id, decision);
    // Show it to someone, or apply it if that is your rule.
    if (plan.status !== 'up_to_date') await reviews.add(plan);
  }
}
```

A tax decision describes the date you give. Invoices already sent keep their VAT.

## `tax_exempt`

Leave `tax_exempt` to `none`. With `exempt` or `reverse`, Stripe charges no tax, whatever the tax rate
says. A plan is blocked with `CUSTOMER_TAX_EXEMPT` when VAT is due and this field prevents it.
