---
title: Quickstart
description: Decide the VAT of a sale and charge it on a Stripe subscription, in five minutes.
---

# Quickstart

This page decides the VAT of a customer in Guadeloupe, then charges it on a Stripe subscription. Use a
[Stripe test mode](https://docs.stripe.com/test-mode) key.

## 1. Decide the VAT

`resolveTax` is a pure function. It needs no account and makes no request.

```ts run
import { resolveTax } from '@alk-innovations/stripe-france/tax';

const decision = resolveTax({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'FR', postalCode: '97110' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'determined') {
  console.log(decision.treatment, decision.rate, decision.reasonCode);
  // taxable 8.5 OVERSEAS_RATE
}
```

The address says `FR`, and the postal code is in Guadeloupe: the rate is 8.5%, not 20%.

When something is missing, the answer says what. It is never a silent 0%.

```ts run
import { resolveTax } from '@alk-innovations/stripe-france/tax';

const decision = resolveTax({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'BE' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'missing_information') {
  console.log(decision.reasonCode, decision.missing);
  // VAT_NUMBER_REQUIRED [ 'customer.vatNumber' ]
}
```

## 2. Connect Stripe

```ts
import Stripe from 'stripe';
import { StripeFrance } from '@alk-innovations/stripe-france';
import { ViesVatNumberValidator } from '@alk-innovations/stripe-france/tax';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '');

export const billing = new StripeFrance({
  stripe,
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'library', vatNumberValidator: new ViesVatNumberValidator() },
});
```

## 3. Create a subscription with the right VAT

```ts
import { toTaxCustomer } from '@alk-innovations/stripe-france/stripe';

export async function subscribe(customerId: string, priceId: string) {
  const customer = await stripe.customers.retrieve(customerId, { expand: ['tax_ids'] });
  if (customer.deleted) throw new Error('This customer was deleted.');

  const decision = await billing.tax.resolve({
    customer: toTaxCustomer(customer, { type: 'company' }),
    serviceType: 'saas',
    transactionDate: new Date(),
  });
  if (decision.status !== 'determined') {
    // Ask the customer for what is missing, or have someone look at it.
    throw new Error(decision.message);
  }

  const taxRate = await billing.taxRates.ensure(decision, 'exclusive');
  return stripe.subscriptions.create({
    customer: customerId,
    items: [{ price: priceId }],
    default_tax_rates: [taxRate.id],
  });
}
```

`ensure` finds the tax rate in Stripe, or creates it once. `'exclusive'` means that your prices do not
contain the VAT.

## Next steps

- [Fix the VAT of the subscriptions you already have](../stripe/subscriptions.md).
- [Leave Stripe Tax](../stripe/migration.md), or [keep it](../stripe/configuration.md#who-sets-the-vat)
  and only add electronic invoicing.
- [Send electronic invoices](../invoicing/submission.md).
