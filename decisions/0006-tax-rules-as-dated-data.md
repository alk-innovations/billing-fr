# 0006. Tax rules as dated data

Status: accepted, 2026-12-29

## Context

A VAT decision must be the same tomorrow for a sale of last year, and an accountant must be able to
check it. Rates and texts change: on 1 January 2027 the VAT articles of the CGI are replaced by the
CIBS, and the tolerance on the rate of consumers in Guadeloupe, Martinique and Réunion gives way to a
statutory rule.

## Decision

- Rules are a list, `TAX_RULES`. Each has a stable identifier, a period, its conditions, its outcome
  and its sources. The engine selects at most one rule and holds no rate of its own.
- A rule is never edited once released. It is ended with `effectiveTo`, and another one starts the
  next day. The same goes for the rates of member states.
- `resolveTax` is a pure, synchronous function of its input. The caller gives the transaction date.
  VAT numbers are validated before, by `TaxResolver` or by the caller.
- Only a `determined` decision carries a rate. "No VAT" is `rate: null` with a treatment, never `0`,
  so that a missing rule cannot pass for a zero rate.
- When the status of the customer is unknown, the engine decides both ways and answers only if the
  VAT is the same.
- Legal references are dated too: a decision returns the texts in force on its date.
- Every sentence for the invoice says whether a text requires it (`required`), the administration
  publishes it (`recommended`), or it is our wording (`suggested`).

## Consequences

- A test checks that no two rules overlap and that each cites at least one text on every date of its
  life. Another lists the rules, so that a new one cannot arrive without a test.
- A change of rule is visible in a diff and in the `rulesVersion` of each decision.
- Cases without a rule are answered with `unsupported` or `manual_review`. The library covers fewer
  cases than a tax service, and says so.

## Not covered on purpose

- Sellers outside metropolitan France, or under the small business exemption.
- Goods, passenger transport, events, real estate, e-books: they have their own place or rate.
- Professional services to consumers outside metropolitan France and Monaco: their place depends on
  the exact service.
- Regional rates of Portugal, Austria and Greece.
