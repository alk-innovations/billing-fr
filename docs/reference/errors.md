---
title: Errors and issues
description: Every decision code, error code and invoice issue, and what to do about it.
---

# Errors and issues

The library tells three things apart:

- a **decision, a route or a plan** that is not possible is a value, with a `status`. It is not an error;
- an **issue** describes a problem in an invoice or a subscription. Issues come in lists;
- an **error** is thrown when a call cannot be done.

## Errors

The library throws only one class, `StripeFranceError`.

| Property | Meaning |
|---|---|
| `code` | Stable. Test this, never the message. |
| `message`, `remediation` | What happened and what to do, in English |
| `retryable` | `true` when repeating the same call is safe. `SUBMISSION_OUTCOME_UNKNOWN` is an exception: see its description |
| `details` | Context without any customer data |
| `cause` | The original error, when there is one. It may hold customer data: do not log it. |

```ts
import { isStripeFranceError } from '@alk-innovations/stripe-france';

export function describe(error: unknown) {
  if (!isStripeFranceError(error)) throw error;
  return { code: error.code, retry: error.retryable, details: error.details };
}
```

Errors of the Stripe SDK are not wrapped: they reach you as they are.

The webhook inbox stores `HANDLER_FAILED` when your handler threw an error that is not one of these.

<!--@include: ../.generated/en/error-codes.md-->

## Invoice issues

`severity` is `error` when the invoice cannot be sent, and `warning` otherwise. `path` is the field of
the electronic invoice.

<!--@include: ../.generated/en/invoice-issues.md-->

## Decisions

`reasonCode` of a [decision](../vat/engine.md). `missing` lists the fields to complete.

<!--@include: ../.generated/en/decision-codes.md-->

## Routes

`reasonCode` of a [route](../invoicing/routing.md) with the status `manual_review`. A `determined` route has a
`ruleId` instead: see the [rules](./regulatory-sources.md).

<!--@include: ../.generated/en/route-codes.md-->
