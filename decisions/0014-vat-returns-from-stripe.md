# 0014. Add up VAT returns from Stripe, on demand

Date: 2026-12-30. Status: accepted.

## Context

Leaving Stripe Tax also means losing its reports. A seller then needs the amounts of the French return and of the One
Stop Shop. The library stores nothing, and must not guess.

## Decision

- The calculation is pure, in `src/reporting/vat-return.ts`. It takes sales and money, and knows nothing about Stripe.
- `loadStripeVatReturn` reads Stripe each time it is called. No database, no webhook to keep up to date.
- It adds up the VAT that was charged, read from the taxes of each document. It never decides a rate again.
- A document it does not understand is not in the totals. It is an issue with a code, for a person to handle.
- The result follows the lines of form 3310-CA3-SD, since that is what gets filled in. Purchases are not covered, so
  there is no amount to pay.
- From 1 January 2027, One Stop Shop sales are due at the end of the service, or on payment if that comes first
  (directive 2006/112/EC, art. 66, amended by directive (EU) 2025/516). The date is in the code, and earlier sales keep
  their rule.

## What Stripe really returns

Observed in a sandbox, with the API version of the tests:

- The list of invoice payments gives the last item of a page again at the top of the next one. Every list is read by
  identifier, so that no payment counts twice.
- A credit note made for an amount has no line and no tax. Its VAT is unknown.
- An invoice marked as paid outside Stripe has a payment, of the type `payment_record`.
- An invoice paid with the balance of the customer has a payment for the rest only. The balance counts when it is used,
  not when it is credited.

## Consequences

- Each call reads the 400 days before the period, since the VAT of an unpaid invoice can become due when its service
  ends. A large account needs a smaller `lookbackDays`.
- Running a past period again gives the same totals, except for what changed in Stripe without a date.
- A payment of an invoice with several rates is split on everything received so far. Splitting each payment alone could
  give a cent to the wrong rate.
