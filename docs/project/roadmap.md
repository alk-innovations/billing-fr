---
title: Roadmap
description: What comes next, and what must be true before version 1.0.
---

# Roadmap

No dates: this is a small project. Tell us what matters to you in the
[discussions](https://github.com/alk-innovations/stripe-france/discussions).

## Before 1.0

- Verify the SUPER PDP adapter in its sandbox, for each operation.
- Run the Stripe adapters against a real Stripe test account, with real invoices: discounts,
  prorations, inclusive prices and credit notes.
- Load the rates and the finance act of 2027 as soon as they are published.
- Have the VAT rules reviewed by a tax professional.
- Two real applications in production for three months, without a breaking change.

## Next

- Sellers under the small business exemption (*franchise en base*).
- Businesses in Monaco, once an official text says how to report them.

## Not planned

- Managing subscriptions, payments or invoices in place of Stripe.
- Connectors to other billing or banking services. The [VAT engine](../vat/engine.md) works without Stripe,
  so you can call it from any of them.
- Another platform than SUPER PDP for now. The [interface](../reference/providers.md) is open: you can
  write yours.
- Calculating foreign taxes outside the European Union.
- Goods, and every service with its own place of supply.
- Becoming an approved platform.
- A hosted service, or telemetry.

## Stability before 1.0

- A minor version (0.**x**) may contain breaking changes. A patch never does.
- A change of tax rule is a visible change. It is released as a minor version, with its source, its
  effective date and what to do.
- Error codes, issue codes and rule identifiers are part of the public API.
