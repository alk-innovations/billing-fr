# 0005. A webhook inbox that stores no payload

Date: 2026-12-29. Status: accepted.

## Context

Stripe delivers an event at least once and in no particular order. Storing its payload seems handy,
but the payload holds customer data and may already be outdated when it is processed.

## Decision

The inbox keeps a reference: event and object identifiers, type, account, mode, date, and the *names*
of the changed fields. Handlers read the current object from Stripe.

Receiving and processing are separate. The HTTP request verifies the signature and records the event.
A worker processes it later, with a lease, retries, and a final failed state that a human can replay.

The key combines the account, the mode and the event identifier, so one inbox can serve several
Stripe accounts.

## Consequences

- An out-of-order event cannot overwrite a newer state.
- The table holds no personal data, so it needs no erasure process of its own.
- Processing an event costs one extra Stripe request.
- Handlers run at least once, so they must be idempotent. Sending a document has its own guard, the
  submission store.
