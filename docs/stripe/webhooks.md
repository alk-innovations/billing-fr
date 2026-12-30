---
title: Webhooks and idempotency
description: Receive Stripe events once, in any order, and survive failures.
---

# Webhooks and idempotency

Stripe delivers an event **at least once**, in any order, and expects a quick answer. So the work is
split in two: the endpoint stores the event, and a worker processes it.

## Receive

```ts
import { isBillingFRError } from '@alk-innovations/billing-fr';

/** `payload` is the raw body of the request, before any JSON parsing. */
export async function webhookEndpoint(payload: string | Uint8Array, signature: string | null) {
  try {
    await billing.webhooks.receive({ payload, signature });
    return 200;
  } catch (error) {
    if (isBillingFRError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID') return 400;
    throw error; // The database is down: answer 500, and Stripe tries again.
  }
}
```

::: warning The raw body
The signature covers the exact bytes Stripe sent. A body parsed as JSON and written again has another
signature. See how to get it in [each framework](../integrations/frameworks.md).
:::

`receive` checks the signature, ignores events of the other mode or of an account you do not accept,
and stores the event. Answer 200 only when it returns.

## Process

```ts
export async function work() {
  return billing.webhooks.process({
    batchSize: 20,
    handlers: {
      'invoice.finalized': async (event) => sendInvoice(event.objectId),
      'customer.updated': async (event) => reviewCustomer(event.customerId),
    },
    onFailure: ({ event, errorCode, willRetry }) => {
      console.warn(event.type, errorCode, willRetry ? 'will retry' : 'abandoned');
    },
  });
}
```

One call takes at most `batchSize` events, 10 by default, and returns how many it `claimed`. Call it again
until that is 0.

Run it from a [worker](../integrations/workers.md). Several can run together: each event belongs to one
of them for the length of its lease.

A worker that only processes events needs neither the signing secret nor the rest of the configuration:
`processWebhookInbox({ inbox, handlers })`, in `/webhooks`, does the same. `receiveStripeWebhook` is its
counterpart for the endpoint.

## What is guaranteed

| Situation | What happens |
|---|---|
| The same event twice | Stored once |
| Two workers | An event is claimed by one of them |
| A handler throws | Tried again later, with a growing delay, up to 10 attempts by default |
| A worker dies | Its lease ends, and another worker takes the event |
| A handler succeeded, then the worker died | **The event is processed again** |

The last line means that your handlers must be idempotent. Those of the library are: `apply` does
nothing when the rate is right, and `submit` sends an invoice once.

## Order

Events carry no content, only identifiers. Your handler reads the current state in Stripe, so an old
event that arrives late does no harm.

## Which events

| Workflow | Events |
|---|---|
| Send invoices and credit notes | `invoice.finalized`, `credit_note.created` |
| Report payments | `invoice_payment.paid`, `refund.created`, `refund.updated`, `refund.failed` |
| [Correct a renewal](./renewals.md) before it is issued | `invoice.created` |
| Watch the VAT of customers | `customer.updated`, `customer.tax_id.created`, `customer.tax_id.updated`, `customer.tax_id.deleted` |

`invoice.voided` and `credit_note.voided` need a person: a document already sent cannot be withdrawn.
`invoice.payment_failed` changes nothing for the administration, since no money was received.

## Replay

An abandoned event stays in the inbox with its error code. Once the cause is fixed, `replay` makes it
due again. See [PostgreSQL](../integrations/postgresql.md).
