---
title: Installation
description: Install the package, and choose the entry points you need.
---

# Installation

::: code-group

```sh [npm]
npm install @alk-innovations/stripe-france stripe
```

```sh [pnpm]
pnpm add @alk-innovations/stripe-france stripe
```

:::

## Requirements

| | Supported |
|---|---|
| Node.js | 22 and later |
| Stripe SDK (`stripe`) | 18 to 23 |
| Modules | ESM and CommonJS |
| TypeScript | 5.9 and later, or none |

The package has no runtime dependency. `stripe` is a peer dependency: the library uses the client you
create, with your API version.

The code runs on a server. Do not import it in a browser: it needs your Stripe secret key.

## Entry points

Each part has its own entry point, so you only load what you use.

| Import | Content |
|---|---|
| `@alk-innovations/stripe-france` | `StripeFrance`, and the error class |
| `@alk-innovations/stripe-france/tax` | VAT decisions, VAT numbers, territories |
| `@alk-innovations/stripe-france/stripe` | Tax rates, customers and subscriptions |
| `@alk-innovations/stripe-france/invoicing` | Electronic invoices |
| `@alk-innovations/stripe-france/reporting` | E-reporting |
| `@alk-innovations/stripe-france/superpdp` | SUPER PDP platform |
| `@alk-innovations/stripe-france/webhooks` | Stripe webhooks |
| `@alk-innovations/stripe-france/postgres` | PostgreSQL stores |

## Versions

The package is in version 0.x. Until 1.0, a minor version may contain breaking changes, and the
[changelog](https://github.com/alk-innovations/stripe-france/blob/main/CHANGELOG.md) says so. A change
of tax rule is always listed, with its source and its effective date.
