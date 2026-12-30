---
title: Renewals and one-off invoices
description: Decide the VAT again before Stripe issues an invoice, and give a rate to an invoice without a subscription.
---

# Renewals and one-off invoices

A subscription keeps its tax rate until someone changes it. But a customer may move, get a VAT number, or a
rate may change. Stripe Tax calculates again for each invoice. To do the same, look at the renewal **before**
it is issued.

## Before each renewal

Stripe creates the invoice of a renewal as a **draft**, sends `invoice.created`, and issues it about an hour
later. During that hour, its VAT can still change. Decide with the customer as they are now, for
the day in `automatically_finalizes_at` since a rate may change at midnight, then:

```ts
import type { TaxDecision } from '@alk-innovations/billing-fr/tax';

export async function reviewRenewal(invoiceId: string, decision: TaxDecision) {
  const { status, billing_reason: reason } = await stripe.invoices.retrieve(invoiceId);
  // Other drafts belong to whoever made them.
  if (status !== 'draft' || reason !== 'subscription_cycle') return;
  const plan = await billing.draftInvoices.plan(invoiceId, decision);
  // Not moved to Billing FR yet.
  if (plan.current.managedBy === 'stripe_tax') return;
  if (plan.status === 'change') await billing.draftInvoices.apply(plan);
  if (plan.status === 'blocked') {
    // Stripe does not issue it anymore. Turn auto_advance back on once the VAT is right.
    await stripe.invoices.update(invoiceId, { auto_advance: false });
    console.warn(invoiceId, plan.issues.map(({ code }) => code));
  }
}
```

`plan` only reads. `apply` sets the rate of the invoice, and checks first that it is still the same draft. The
subscription keeps its own rate: [change it too](./subscriptions.md), or the next renewal starts from the old one.

The credit of a downgrade is left alone. Stripe keeps the VAT of the sale it gives back: a customer billed at 20%
in Paris gets 20% back, even after moving to Guadeloupe. Everything else on the invoice uses the new rate, and
`billing.invoices.prepare` accepts both on one electronic invoice.

The [complete application](../integrations/workers.md) does this, and ignores subscriptions still managed by
Stripe Tax. If the VAT cannot be decided within the hour, for example because VIES is down, the invoice goes
out with the rate of the subscription. Stripe lets you make this delay longer, up to 72 hours, in the settings
of invoices.

::: warning No draft for these invoices
The first invoice of a subscription, the one of an upgrade billed at once, and the one of a paused
subscription that resumes are issued immediately. The rate must be right on the subscription before.
:::

## An invoice without a subscription

It starts without any tax rate, even when the customer has a subscription. Give it one when you create it:

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function invoiceOnce(customer: string, amount: number, today: DeterminedTaxDecision) {
  const taxRate = await billing.taxRates.ensure(today, 'exclusive');
  const invoice = await stripe.invoices.create({ customer, default_tax_rates: [taxRate.id] });
  const line = { customer, amount, currency: 'eur', description: 'Formation' };
  await stripe.invoiceItems.create({ ...line, invoice: invoice.id ?? '' });
  return invoice.id;
}
```

For a draft made elsewhere, such as in the Stripe dashboard, use `billing.draftInvoices.plan` as above. When
Stripe has not calculated any tax yet, pass `taxBehavior`: nothing on the invoice says whether the prices
contain the VAT.

## What blocks a plan

| Issue | Why | What to do |
|---|---|---|
| `TAX_NOT_DETERMINED` | The decision needs more facts | Hold the invoice, and complete them |
| `INVOICE_NOT_DRAFT` | It was issued with another VAT | Issue a credit note and a new invoice |
| `STRIPE_TAX_ENABLED` | Stripe Tax is on | [Replace it](./migration.md), or pass `replaceStripeTax: true` |
| `CUSTOMER_TAX_EXEMPT` | `tax_exempt` prevents any VAT | Set it to `none` |
| `LINE_TAX_RATES_WOULD_BE_REPLACED` | A line has its own rate | Check why, then pass `replaceLineTaxRates: true` |
| `CREDIT_AT_ANOTHER_RATE` | A credit would take the new rate, because Stripe Tax calculated its sale, or no VAT was charged | Set the rate of each line yourself |
| `PRICE_TAX_BEHAVIOR_UNKNOWN` | Nothing says whether some prices contain the VAT | Pass `taxBehavior` |
| `PRICE_TAX_BEHAVIOR_CONFLICT` | `taxBehavior` says the opposite of the lines | Leave it out |
| `PRICE_TAX_BEHAVIOR_MIXED` | Some prices contain the VAT, others do not | Set the rate of each line yourself |
