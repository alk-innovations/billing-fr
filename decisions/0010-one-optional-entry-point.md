# 0010. One optional entry point over independent parts

Date: 2026-12-29. Status: accepted.

## Context

The parts of the library are usable alone: `resolveTax` needs no Stripe client, and an application on
Stripe Tax can send electronic invoices. An application that uses all of them has to repeat the
seller, the account and the store, and to connect the tax decision, the route and the mapping.

## Decision

`StripeFrance`, in the main entry point, holds the configuration and makes these connections. It adds
no rule of its own.

- `tax.managedBy` is mandatory. With `stripe_tax`, access to the classes that write tax rates throws
  `INCOMPATIBLE_TAX_CONFIGURATION`, so that an application cannot tax a subscription twice.
- `invoicing` and `webhooks` are optional. Using one that was not configured throws an error that names
  the missing option.
- Reading and writing are two calls: `invoices.prepare` says what would be sent, `invoices.submit`
  sends it. `subscriptions.plan` and `apply` follow the same pattern.

## Consequences

- The main entry point loads every module except the providers and PostgreSQL. Who needs a single part
  imports it from its own entry point.
- New features go to the independent parts first.
