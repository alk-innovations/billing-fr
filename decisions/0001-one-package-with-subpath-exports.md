# 0001. One package with subpath exports

Date: 2026-12-29. Status: accepted.

## Context

Someone who only needs a VAT decision must not configure an e-invoicing platform, and someone who
keeps Stripe Tax must be able to use the invoicing part alone. Separate packages would allow that, at
the cost of a monorepo, several versions to align and several releases.

## Decision

Publish one package, `@alk-innovations/stripe-france`, with one entry point per capability: `/tax`,
`/stripe`, `/invoicing`, `/reporting`, `/webhooks`, `/postgres` and `/superpdp`. The main entry point
adds a facade that wires them together.

The package has no runtime dependency, and importing it does nothing by itself. Bundlers drop what an
application does not import.

Both ESM and CommonJS builds are published, because many NestJS applications still compile to
CommonJS.

## Consequences

- One version, one changelog and one release for everything.
- A second provider adds an entry point. A provider that needs a runtime dependency would justify a
  package of its own.
- An application that loads both builds gets two copies of `StripeFranceError`. `isStripeFranceError`
  works across them, `instanceof` does not.
