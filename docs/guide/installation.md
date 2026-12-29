---
title: Installation
description: Install the package, and choose the entry points you need.
---

# Installation

::: code-group

```sh [npm]
npm install @alk-innovations/billing-fr
```

```sh [pnpm]
pnpm add @alk-innovations/billing-fr
```

:::

That is all the VAT engine needs. To connect it to Stripe, also install the Stripe SDK: `npm install stripe`.

## Requirements

| | Supported |
|---|---|
| Node.js | 22 and later |
| Stripe SDK (`stripe`) | 18 to 23, only for the Stripe part |
| Modules | ESM and CommonJS |
| TypeScript | 5.9 and later, or none |

The package has no runtime dependency. `stripe` is an optional peer dependency: the library uses the client
you create, with your API version.

The code runs on a server. Do not import it in a browser: it needs your Stripe secret key.

## Entry points

Each part has its own entry point, so you only load what you use.

| Import | Content |
|---|---|
| `@alk-innovations/billing-fr` | `BillingFR`, and the error class |
| `@alk-innovations/billing-fr/tax` | VAT decisions, VAT numbers, territories |
| `@alk-innovations/billing-fr/stripe` | Tax rates, customers and subscriptions |
| `@alk-innovations/billing-fr/invoicing` | Electronic invoices |
| `@alk-innovations/billing-fr/reporting` | E-reporting |
| `@alk-innovations/billing-fr/superpdp` | SUPER PDP platform |
| `@alk-innovations/billing-fr/webhooks` | Stripe webhooks |
| `@alk-innovations/billing-fr/postgres` | PostgreSQL stores |

## Versions

The package is in version 0.x. Until 1.0, a minor version may contain breaking changes, and the
[changelog](https://github.com/alk-innovations/billing-fr/blob/main/CHANGELOG.md) says so. A change
of tax rule is always listed, with its source and its effective date.
