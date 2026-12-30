---
title: Existing subscriptions
description: Review the VAT of running subscriptions, and change it without touching anything else.
---

# Existing subscriptions

Subscriptions stay where they are. The library compares each one with a tax decision, shows what would
change, and only writes when you say so.

## Plan, then apply

```ts
export async function correct(subscriptionId: string) {
  const plan = await billing.subscriptions.plan(subscriptionId, decision);

  switch (plan.status) {
    case 'up_to_date':
      return;
    case 'blocked':
      for (const { code, message, remediation } of plan.issues) {
        console.warn(code, message, remediation);
      }
      return;
    case 'change':
      console.log(plan.current.percentages, '->', plan.decision.status);
      await billing.subscriptions.apply(plan);
  }
}
```

`plan` only reads. `apply` checks that the subscription did not change in the meantime, and throws
`TAX_PLAN_STALE` if it did.

## What apply changes

- The next invoices use the new rate.
- **Invoices that exist keep theirs**, drafts included. A draft [can still change](./renewals.md). To correct a
  past invoice, issue a credit note and a new invoice.
- No proration is created. Price, quantity, discounts, trial and billing date stay the same.

## What blocks a plan

| Issue | Why | What to do |
|---|---|---|
| `TAX_NOT_DETERMINED` | The decision needs more facts | Complete them |
| `STRIPE_TAX_ENABLED` | Stripe Tax is on | [Migrate](./migration.md) with `replaceStripeTax: true` |
| `CUSTOMER_TAX_EXEMPT` | `tax_exempt` prevents any VAT | Set it to `none` |
| `ITEM_TAX_RATES_WOULD_BE_REPLACED` | An item has its own rate | Check why, then pass `replaceItemTaxRates: true` |
| `PRICE_TAX_BEHAVIOR_UNKNOWN` | Nothing says whether the prices contain the VAT | Pass `taxBehavior` |
| `PRICE_TAX_BEHAVIOR_CONFLICT` | The price, the rate in use and `taxBehavior` disagree | Look at a past invoice, then choose between the price and the rate with `taxBehavior` |
| `PRICE_TAX_BEHAVIOR_MIXED` | Some prices contain the VAT, others do not | Move to prices of the same kind |
| `SUBSCRIPTION_HAS_SCHEDULE` | A schedule would overwrite the change | Change the phases of the schedule |
| `SUBSCRIPTION_INCOMPLETE`, `SUBSCRIPTION_ENDED` | Stripe refuses changes, or there is nothing to do | Wait, or ignore |

Leave `taxBehavior` out as long as nothing asks for it. It answers an open question, and never overrides a
price: a rate added on top of a price that contains the VAT would charge it twice.

## Review every subscription

`planAll` reads them all, one after the other, and writes nothing. Use it before a migration, or after
a change of rules.

```ts
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

export async function review() {
  const plans = billing.subscriptions.planAll(async ({ customer }) => {
    if (typeof customer === 'string' || customer.deleted) throw new Error('No customer');
    return billing.tax.resolve({
      // Legal form and VAT status, from your own database.
      customer: toTaxCustomer(customer, await facts.of(customer.id)),
      serviceType: 'saas',
      transactionDate: new Date(),
    });
  });
  for await (const plan of plans) {
    if (plan.status !== 'up_to_date') console.log(plan.subscriptionId, plan.status, plan.issues);
  }
}
```

## Discounts, prorations and upgrades

Stripe calculates them, and applies the rate of the subscription after the discount. The library reads
the result on the invoice, line by line. When a subscription changes, decide again only if the customer
or the service changed.
