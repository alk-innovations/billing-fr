# 0008. Submissions with an uncertain state

Date: 2026-12-29. Status: accepted.

## Context

An invoice sent twice is two accounting documents. SUPER PDP accepts an `external_id`, but does not
refuse a second invoice with the same one. When a connection drops after the request left, nobody
knows whether the platform has the invoice.

Retrying may create a duplicate. Not retrying may leave an invoice untransmitted.

## Decision

A submission goes through a store that allows one attempt at a time per Stripe document.

- An error that proves nothing was taken (a 4xx, a refused connection to the token endpoint) ends the
  attempt. A new one can start at once.
- Anything else throws `SUBMISSION_OUTCOME_UNKNOWN` and leaves the attempt open. When its lease ends,
  the next caller has to ask the provider for the invoice, and only sends it if it is not there. The
  same path covers a worker that died.
- The lease is five minutes by default. It is renewed right before each request that can deliver the
  invoice, because a provider may first wait for a token or a rate limit. A worker that lost its lease
  sends nothing. After an unknown outcome it starts again, so the provider has the whole delay to show
  an invoice it received.

The store keeps a hash of the content, without what depends on the payment: the same invoice looks
different before and after it is paid. Another content under the same document is a conflict that a
person must look at.

## Consequences

- Submissions need durable storage. `PostgresSubmissionStore` is provided. The in-memory one is for
  tests.
- `findInvoice` is a required method of a provider. One that cannot search cannot be used safely.
- The guarantee depends on the provider showing within five minutes what it received. This is
  documented as an assumption, since it could not be tested without a sandbox account.
- An invoice the provider found invalid was never transmitted, so `reopen` allows it to be sent again
  under the same number. `findInvoice` ignores it, since the corrected invoice has the same
  identifier. A refused or rejected one is final.
