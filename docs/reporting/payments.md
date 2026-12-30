---
title: Reporting payments
description: Say when money was received, when the VAT depends on it.
---

# Reporting payments

In France, the VAT on services is due when the money is **received**, unless you opted to pay it on
invoicing (*option pour les débits*). So the administration needs to know when you are paid.

The [route](../invoicing/routing.md) says how, in `payments`:

| Value | When | How |
|---|---|---|
| `invoice_status` | The sale has an electronic invoice | "Payment received" status of that invoice |
| `daily_totals` | The sale is in daily totals | Totals by day and VAT rate |
| `none` | No French VAT, or VAT due on invoicing | Nothing to report |

Set `vatDueOn: 'debit'` in the seller if you took that option. Ask your accountant about prepayments:
some must still be reported.

## Report the payments of an invoice

`payments` reads the payments and refunds in Stripe. `reportPayment` reports one, once.

```ts
export async function reportPayments(stripeId: string) {
  const { prepared, providerReference } = await invoices.load(stripeId);

  for (const payment of await billing.invoices.payments(stripeId)) {
    await billing.invoices.reportPayment(prepared, payment, providerReference);
  }
}
```

Call it on `invoice_payment.paid`, `refund.created` and `refund.updated`. Calling it twice does no harm.

Use the `prepared` you [stored when you sent the invoice](../invoicing/submission.md#send). If you prepare it
again, the customer may have joined the directory since, and the payment would go another way than its
invoice.

When one payment intent pays several invoices, Stripe does not say which one a refund is for. `payments` lists
it for the invoice paid first, and for no other.

## Which day

The library uses the day Stripe marks the payment as paid. No official text says which day counts for a
card or a direct debit: it could also be the day of the payout. Choose with your accountant, then keep to
it:

```ts
import type { StripePayment } from '@alk-innovations/billing-fr/invoicing';

export async function withPayoutDate(payment: StripePayment, payoutDate: string) {
  await billing.invoices.reportPayment(prepared, { ...payment, date: payoutDate }, providerReference);
}
```

Decide before the first report. A payment reported with one date, then with another, gives a `conflict`.

## Partial payments

A payment is split over the VAT rates of the invoice, in proportion to their amounts. The law asks
for the split without giving the method: this one is an assumption.

The cents always add up: for each payment, and at each rate for all the payments of an invoice. `previousAmount` does
this, and `payments` fills it.

The refund of a whole payment gives back the same cents at each rate. If you report it yourself, for example after a lost
dispute, pass `previousAmount: payment.previousAmount + payment.amount`. Partial refunds are rounded one by one, since an
earlier one can still fail: they can differ from the payment by a cent at some rates.

An invoice may hold a credit at another rate, for example after a customer moved. Its share is negative.

## Refunds and failed payments

- A refund is a negative payment, with the reason "Remboursement".
- A payment that fails before any money is received is not reported.
- A refund can succeed, then fail days later: Stripe sends `refund.failed`. If you reported it, report the
  opposite amount with an identifier of its own, such as `re_123_failed`.
- A direct debit that the bank takes back later, or a lost dispute, is money given back: report it
  yourself, as below.

## Money Stripe does not know about

A bank transfer received elsewhere and never recorded in Stripe, the customer balance, a dispute: Stripe does not
list them as payments of the invoice. An invoice you marked as paid outside Stripe is listed, on the day you marked it. Report them with an identifier and a date that never change: another call with the
same identifier and another date answers `conflict`, and reports nothing. Test the `status` of the answer.

```ts
import type { Stripe } from 'stripe';

export async function lostDispute(stripeId: string, dispute: Stripe.Dispute, lostOn: Date) {
  const { prepared, providerReference } = await invoices.load(stripeId);
  return billing.invoices.reportPayment(
    prepared,
    { id: dispute.id, date: lostOn, amount: -dispute.amount, reason: 'Impayé' },
    providerReference,
  );
}
```

## Correct a payment

Report the opposite amount, then the right payment. Each one needs an identifier of its own: a payment
that was reported is never replaced.

```ts
import type { StripePayment } from '@alk-innovations/billing-fr/invoicing';

export async function replacePayment(reported: StripePayment, right: StripePayment) {
  const cancellation = {
    id: `${reported.id}_cancelled`,
    date: reported.date,
    amount: -reported.amount,
    // Takes back the same cents at each rate.
    previousAmount: reported.previousAmount + reported.amount,
    reason: 'Annulation',
  };
  await billing.invoices.reportPayment(prepared, cancellation, providerReference);
  await billing.invoices.reportPayment(
    prepared,
    { ...right, id: `${right.id}_corrected` },
    providerReference,
  );
}
```

If you send daily records yourself, `reverseRecord` does the first step.
