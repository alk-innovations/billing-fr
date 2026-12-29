# 0009. Reporting sales one by one, and routing apart from sending

Date: 2026-12-29. Status: accepted.

## Context

The administration expects daily totals for sales that have no electronic invoice, with separate
totals for their payments. A period is declared once, and a correction replaces the whole period.

Two parties can add the sales up: the application, or the platform. SUPER PDP takes single sales,
ignores the ones it already has by `external_id`, adds them up and sends the totals on the schedule of
the VAT regime of the company.

The rules that say *whether* a sale is reported change by law. The way to report it changes with the
platform.

## Decision

- `routeSale` is a pure function on dated rules, like `resolveVat`. It answers `manual_review` when no
  official text settles a case, and marks the rules that rest on a deduction as `inferred`.
- `ReportingProvider` takes single sales and payments, with stable identifiers. A provider must ignore
  the ones it knows, so that a call can be repeated.
- The records hold no data about the customer. An invoice to a consumer is never sent to the platform,
  even though SUPER PDP would accept it and extract the totals itself.
- `totalTransactionsByDay` and `totalPaymentsByDay` make the totals for a platform that wants them,
  and to compare what was declared with the accounts.
- Payments of an invoice sent to a platform use its "payment received" status. They go through the
  same store as the invoices, since SUPER PDP does not detect a status sent twice.

## Consequences

- The application decides when to call, and keeps its own list of sales. The library has no scheduler
  and no memory of what was reported.
- The split of a partial payment over several VAT rates is proportional. The law requires the split
  without giving the method, so this is documented as an assumption.
- The day a card payment or a direct debit counts as received is an input. No official text settles it.
