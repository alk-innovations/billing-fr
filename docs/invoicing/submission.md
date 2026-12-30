---
title: Submission and life cycle
description: Send each invoice once, follow what happens to it, and handle refusals.
---

# Submission and life cycle

## Send

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function send(stripeId: string, decision: DeterminedTaxDecision) {
  const prepared = await billing.invoices.prepare(stripeId, { decision });
  if (prepared.status !== 'ready') return prepared;

  const result = await billing.invoices.submit(prepared);
  if (result.status === 'submitted') {
    await invoices.save(stripeId, { prepared, providerReference: result.providerReference });
  } else if (result.status === 'reported') {
    await invoices.save(stripeId, { prepared });
  }
  return result;
}
```

Keep `prepared` with the invoice: its [payments](../reporting/payments.md) need it. It is plain JSON, and holds
the name and the address of the customer.

`submit(prepared, { dryRun: true })` checks everything and sends nothing.

| Result | Meaning | What to do |
|---|---|---|
| `submitted` | The platform has the invoice. | Store `providerReference`, and follow the events. |
| `reported` | The sale is in the daily totals. No invoice was sent, so there is no reference. `prepared.route.channel` is `daily_totals`: you can know it before. | Nothing |
| `in_progress` | Another worker is sending it, or an earlier attempt is not settled. | Call `submit` again later. Once sent, it answers `submitted` with the same reference. |
| `conflict` | The same Stripe document was sent before with other content. | Look at both. Nothing was sent. |
| `invalid` | A local check failed. | Correct `issues`. |
| `ready` | Dry run only. | |

`submitted` does **not** mean accepted. The platform, then the customer, can still say no.

## Once, even after a failure

A platform may not recognize a duplicate, and a duplicate invoice is an accounting problem. So:

- the store remembers what was sent. Use a durable one, such as
  [PostgreSQL](../integrations/postgresql.md);
- when the connection breaks in the middle, nobody knows whether the invoice arrived. `submit` throws
  `SUBMISSION_OUTCOME_UNKNOWN`. Call it again later: it first asks the platform, and only sends if the
  invoice is not there.

Until the attempt is old enough to be checked (5 minutes by default), the answer is `in_progress`.

```ts
import { isBillingFRError } from '@alk-innovations/billing-fr';
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function trySending(stripeId: string, decision: DeterminedTaxDecision) {
  try {
    return await send(stripeId, decision);
  } catch (error) {
    if (!isBillingFRError(error)) throw error;
    const canTryAgain = error.retryable || error.code === 'SUBMISSION_OUTCOME_UNKNOWN';
    return { status: canTryAgain ? 'later' : 'failed', code: error.code } as const;
  }
}
```

In a [webhook handler](../stripe/webhooks.md#process), just let the error go through: the event is tried
again later.

## Follow the life cycle

An invoice has no single status. It has events, which add up. Read the new ones regularly, and store
the cursor.

```ts
export async function readEvents() {
  let hasMore = true;
  while (hasMore) {
    const page = await provider.listInvoiceEvents({ after: await cursors.load() });
    for (const event of page.events) {
      await invoices.addEvent(event.providerReference, event);
    }
    await cursors.save(page.cursor);
    hasMore = page.hasMore;
  }
}
```

| Event | Said by | What to do |
|---|---|---|
| `queued` | Your platform | Wait |
| `invalid` | Your platform. The invoice was not transmitted. | [Correct it and send it again](#correct-an-invalid-invoice) |
| `deposited`, `issued`, `received`, `made_available` | The platforms | Nothing |
| `in_process`, `approved`, `partially_approved` | The customer | Nothing |
| `disputed`, `suspended` | The customer | Answer them |
| `refused` | The customer | [Issue a credit note and a new invoice](#after-a-refusal) |
| `rejected` | A platform | Same |
| `payment_sent` | The customer | Nothing |
| `payment_received` | You | See [payments](../reporting/payments.md) |

`message` may come from the customer: do not trust it as HTML.

A sale to a business abroad is declared, not delivered: with SUPER PDP, its events
[come later, and from elsewhere](./superpdp.md#sales-to-businesses-abroad).

## Correct an invalid invoice

An invoice that the platform found `invalid` was never transmitted, so it does not exist. Correct the
data, then allow it to be sent again with the same number:

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function sendAgain(
  stripeId: string,
  providerReference: string,
  decision: DeterminedTaxDecision,
) {
  const prepared = await billing.invoices.prepare(stripeId, { decision });
  if (prepared.status !== 'ready') return prepared;
  await billing.invoices.reopen(prepared.invoice, providerReference);
  return billing.invoices.submit(prepared);
}
```

Report again the payments you had reported on the invalid invoice: they stayed on it.

## After a refusal

A `refused` or `rejected` invoice is final, and keeps its number. In Stripe, issue a credit note for the
whole invoice, then a new invoice. `reopen` refuses these cases.

## Reconcile

Once a day, compare:

- the invoices finalized in Stripe with those you submitted or reported;
- the invoices you submitted with those that are `deposited`;
- the totals of a period with your accounts, with `totalTransactionsByDay` and `totalPaymentsByDay`.

An invoice that never reached the platform is the error that costs the most, because nobody complains
about it.
