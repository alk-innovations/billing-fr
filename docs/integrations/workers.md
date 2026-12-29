---
title: Background worker
description: A complete application, from the webhook to the platform.
---

# Background worker

Sending an invoice can take several seconds, and fail. So it does not belong in the webhook request, but
in a worker that reads the inbox.

The inbox works like a queue in your database: the event is safe in your database before Stripe gets its
answer, and it stays there until its handler has succeeded.

## The loop

<<< ../../examples/app/worker.ts

## The handlers

They send invoices and credit notes, report payments and refunds, and show the subscriptions to review
when a customer moves. `resume` sends a sale that someone has settled, with its payments.

<<< ../../examples/app/workflow.ts

## What the application stores

<<< ../../examples/app/sales.ts

## Put together

<<< ../../examples/app/main.ts

The whole application is in
[`examples/`](https://github.com/alk-innovations/stripe-france/tree/main/examples), and tested with a
real database.

## Without a long-running process

On a serverless platform, call `process` from a scheduled function, every minute for example:

```ts
export async function scheduled() {
  const { claimed, abandoned } = await billing.webhooks.process({ handlers, batchSize: 20 });
  if (abandoned > 0) await alertSomeone(abandoned);
  return claimed;
}
```

Keep the batch small enough for the time limit of the function. The lease of an event (5 minutes by
default) must be longer than its handler.

## With a queue

If you already have a queue, use it to wake the worker up, not to replace the inbox: put a message in it
after `receive`, and call `process` when it arrives. A lost message then only means a delay.

## What to watch

| Signal | Meaning |
|---|---|
| `abandoned` above 0 | An event failed 10 times. Someone has to look. |
| The oldest pending event is old | The worker is stopped, or too slow. |
| Sales in `review` | A customer to ask, or a decision to make. Then call `resume`: their payments wait too. |
| Finalized invoices without a sale | Events were lost. [Reconcile](../invoicing/submission.md#reconcile). |
