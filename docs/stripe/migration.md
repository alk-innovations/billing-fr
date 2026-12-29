---
title: Leaving Stripe Tax
description: Move subscriptions from Stripe Tax to tax rates, one step at a time.
---

# Leaving Stripe Tax

You do not have to. Keep Stripe Tax if you only need electronic invoices, and set
[`managedBy: 'stripe_tax'`](./configuration.md#who-sets-the-vat).

Leave it if you have customers in Monaco, Guadeloupe, Martinique or Réunion: Stripe Tax does not
calculate their tax, and their invoices have no VAT.

## 1. Look, without changing anything

```ts
import { toTaxCustomer } from '@alk-innovations/stripe-france/stripe';

export async function report() {
  const plans = billing.subscriptions.planAll(
    ({ customer }) => {
      if (typeof customer === 'string' || customer.deleted) throw new Error('No customer');
      return billing.tax.resolve({
        customer: toTaxCustomer(customer),
        serviceType: 'saas',
        transactionDate: new Date(),
      });
    },
    { replaceStripeTax: true },
  );
  for await (const plan of plans) {
    console.log(plan.subscriptionId, plan.status, plan.issues.map(({ code }) => code));
  }
}
```

Go through the plans that are `blocked`. Most need a legal form, a VAT status or a postal code.

## 2. Compare a few invoices

For each kind of customer, compare the rate of the decision with the VAT of the last invoice. A
difference is either an error of the past, or a missing fact.

::: tip Past invoices
If past invoices were wrong, for example without VAT for a customer in Guadeloupe, ask your accountant
how to correct them. The library does not touch them.
:::

## 3. Apply to one subscription, then to the others

```ts
export async function migrate(subscriptionId: string) {
  const plan = await billing.subscriptions.plan(subscriptionId, decision, { replaceStripeTax: true });
  if (plan.status === 'change') await billing.subscriptions.apply(plan);
}
```

This turns `automatic_tax` off on the subscription and sets its tax rate, in one request.

## 4. Stop turning Stripe Tax on

Remove `automatic_tax: { enabled: true }` from your code and your payment links, and set the rate on
[new subscriptions](./checkout.md). Then check that the default setting of Stripe Tax is off in the
Stripe dashboard.

## Going back

Set `automatic_tax: { enabled: true }` and `default_tax_rates: ''` on the subscription. The tax rates
stay in Stripe, unused.
