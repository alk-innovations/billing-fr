---
title: Introduction
description: What Billing FR does, who it is for, and what stays your responsibility.
---

# Introduction

Billing FR helps developers add French VAT rules, electronic invoicing and e-reporting to the billing they
already have. It covers what a French software company needs and Stripe does not:

- **VAT for every French territory, and for Europe.** The library [replaces Stripe Tax](../stripe/migration.md),
  which charges no VAT to customers in Monaco or in the French overseas territories. It explains each decision
  with its official source.
- **French electronic invoicing.** It turns finalized Stripe invoices and credit notes into the format
  French platforms expect, checks them, and sends each one once.
- **French e-reporting.** It says which sales and payments must be reported to the tax administration,
  and prepares them.

It connects to Stripe Billing, which stays in charge of subscriptions, payments, invoices and credit notes.
The VAT engine depends on no framework and no billing provider. There is no server to run, no account to create with us, and no telemetry.

::: warning Independent project
Billing FR is maintained by the community. It is not affiliated with, endorsed by, or maintained by
Stripe or the French tax administration. It is not an approved invoicing platform, and it does not
give tax advice: have your configuration confirmed by your accountant.
:::

## Who it is for

A business that:

- is established in **European France**, meaning the Hexagon or Corsica, and charges VAT;
- sells **software subscriptions or services**, not goods;
- bills with **Stripe Billing**, in euros, for everything beyond the VAT decision.

Other sellers get an explicit `unsupported` answer, never a guess. See
[supported scenarios](./supported-scenarios.md).

## Use one part, or all of them

| You need | You use |
|---|---|
| The VAT of a sale | [`resolveVat`](../vat/engine.md), a pure function |
| The VAT of Stripe subscriptions | [`StripeAdapter`](../stripe/configuration.md#one-part-only) |
| Electronic invoices, with Stripe Tax for the VAT | [`mapStripeDocument`](../invoicing/invoices.md) and [`InvoiceSubmitter`](../invoicing/submission.md) |
| Everything, configured once | [`BillingFR`](../stripe/configuration.md) |

## What stays your job

The library never stores anything by itself, never schedules anything, and never changes a
subscription without an explicit call. Your application provides:

- the facts Stripe does not know, such as the VAT status of an association;
- a database, for webhooks and submissions. [PostgreSQL stores](../integrations/postgresql.md) are
  included;
- a [worker](../integrations/workers.md) that runs in the background;
- the decision of a person when the answer is `manual_review`.
