# 0002. Build the tax engine and the mapping, reuse the rest

Date: 2026-12-29. Status: accepted.

## Context

We reviewed the source code of the existing open-source libraries on 2026-12-29.

| Library | Finding | Decision |
|---|---|---|
| [stripe](https://github.com/stripe/stripe-node) 23.4.0 | Official, no dependency | Peer dependency |
| [sales-tax](https://github.com/valeriansaliou/node-sales-tax) 2.24.0 | No entry for the French overseas departments: it answers "no tax" without an error. Monaco is treated as outside the EU | Not used |
| [@attestwire/stripe-einvoice](https://github.com/attestwire/stripe-einvoice) 0.2.1 | Reads customer fields that Stripe credit notes do not have, turns prorations into negative unit prices (forbidden by BR-27), dates invoices in UTC | Not used. Useful list of cases to refuse |
| [@attestwire/en16931](https://www.npmjs.com/package/@attestwire/en16931) 1.26.1 | Sound arithmetic, but five months old, one maintainer, and its verdicts change between versions | Not used at runtime |
| [factur-x-kit](https://www.npmjs.com/package/factur-x-kit) 0.3.2, [node-zugferd](https://www.npmjs.com/package/node-zugferd) | Six dependencies, or a beta on an old XML parser with known vulnerabilities | Not used |
| [GOBL](https://github.com/invopop/gobl) and gobl.fr.ctc | The widest French coverage, written in Go, no territoriality | Not usable from Node.js without a service |
| [jsvat](https://github.com/se-panfilov/jsvat), jsvat-next | Archived, dormant | Not used |
| [FNFE-MPE rules](https://github.com/fnfempe/France_RFE) | The reference validation rules of the French reform, Apache-2.0 | Test oracle |

No library decides where a service is taxed for a French seller, and none maps Stripe credit notes
and prorations correctly.

## Decision

Build four things: the VAT engine, the Stripe mapping, the XML writer for the one format we send, and
thin provider clients on top of `fetch`.

Do not build a Schematron engine, a PDF writer, or a general-purpose EN 16931 library. The rules our
own validation covers are the ones a Stripe invoice can break. The approved platform remains the
judge.

## Consequences

- No runtime dependency to audit or update.
- The XML writer covers what Stripe can produce, not all of EN 16931.
- When one of these libraries matures, replacing our writer only touches `src/invoicing`.
