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
- An invoice payment is made with its invoice, long before it is paid. Its date of creation says nothing about the
  payment, and Stripe cannot list payments by the day they were paid.
- An invoice marked as paid outside Stripe has a payment, of the type `payment_record`. That one is made on the day the
  invoice is marked, so an old invoice is found.
- An invoice paid with the balance of the customer has a payment for the rest only. The balance counts when it is used,
  not when it is credited.

## Consequences

- Each call reads the invoices from 400 days before the period until now: the VAT of an unpaid invoice can become due when
  its service ends, and a service can be invoiced after its end. The charges of the period are compared with the invoices
  that were read, so that a payment of an older invoice is an issue and not a silence.
- VAT that was due before the period, on a document made during it, is apart in `dueEarlier`. Counting it would put it in
  two returns, and leaving it out in silence would put it in none.
- A credit note corrects the days on which the VAT of its invoice was due, the latest first. Its lines name the lines of
  the invoice, which give the end of the service. Without them, the note is an issue when that day matters.
- A credit note that is voided later still counts in the periods before, so that a second run gives the same totals.
- A refund follows the lines of its credit note. Where VAT does not depend on money, a refund without a credit note is an
  issue.
- Running a past period again gives the same totals, except for what changed in Stripe without a date.
- A payment of an invoice with several rates is split on everything received so far. Splitting each payment alone could
  give a cent to the wrong rate.
