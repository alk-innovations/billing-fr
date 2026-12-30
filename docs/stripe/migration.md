---
title: Replacing Stripe Tax
description: What replaces each part of Stripe Tax, and how to move your subscriptions one step at a time.
---

# Replacing Stripe Tax

To sell in France and in the European Union, you do not need Stripe Tax. The library decides the VAT for customers in France, in every
French territory, in Monaco and in the European Union, and says when a sale abroad has no French VAT. Stripe
Tax charges **no VAT** to customers in Monaco, Guadeloupe, Martinique and Réunion, where it is due.

| Stripe Tax | With the library |
|---|---|
| Finds the rate from the address | [`billing.tax.resolve`](../vat/engine.md), with the reason and the legal source |
| Shows the VAT before the payment | [`priceAmounts`](../vat/engine.md#show-a-price), or a preview of Stripe |
| Calculates in Checkout | [Your form, or an update of the session](./checkout.md) |
| Calculates again for each invoice | [`billing.draftInvoices`](./renewals.md), when Stripe creates the draft |
| Applies the reverse charge | Same, and only with a [verified VAT number](../vat/vat-numbers.md) |
| Taxes invoices without a subscription | [`billing.taxRates.ensure`](./renewals.md#an-invoice-without-a-subscription) |
| Payment Links | Not possible: Stripe accepts no tax rate there. Use [a page of yours](./checkout.md) that opens Checkout |
| Watches the EUR 10,000 threshold | [`euConsumerTurnover`](../reporting/vat-returns.md#watch-the-eur-10-000-threshold), from your invoices. You run the check |
| Reports for your VAT returns | [`billing.vatReturn`](../reporting/vat-returns.md), by line of the French return and by country of the One Stop Shop |

You can also keep Stripe Tax and only add electronic invoices, with
[`managedBy: 'stripe_tax'`](./configuration.md#who-sets-the-vat). Sales tax outside the European Union is
[not covered](../guide/limitations.md).

## 1. Look, without changing anything

```ts
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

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

::: warning Downgrades until the next renewal
Stripe forgets the rate that Stripe Tax used. If the customer takes a cheaper plan before the next renewal, the
credit for unused time gets the **new** rate. A customer in Guadeloupe billed without VAT would be credited 8.5%.
Move these customers right after a renewal, or check that credit yourself.
:::

## 4. Stop turning Stripe Tax on

Remove `automatic_tax: { enabled: true }` from your code, set the rate on
[new subscriptions](./checkout.md), and replace your Payment Links. Then check that the default setting of
Stripe Tax is off in the Stripe dashboard.

Stripe bills Stripe Tax for each transaction in a country where you are registered, even when the tax is
zero. Once no subscription uses it, you can remove your registrations in the dashboard.

## 5. Keep the VAT right

Handle `invoice.created` to [decide again before each renewal](./renewals.md), and `customer.updated` to
[review the subscriptions](./subscriptions.md) of a customer who moved.

## Going back

Set `automatic_tax: { enabled: true }` and `default_tax_rates: ''` on the subscription. The tax rates
stay in Stripe, unused.
