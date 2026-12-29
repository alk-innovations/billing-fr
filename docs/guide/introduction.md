---
title: Introduction
description: What stripe-france does, who it is for, and what stays your responsibility.
---

# Introduction

stripe-france adds to Stripe Billing what a French software company needs and Stripe does not cover:

- **VAT for every French territory.** Stripe Tax does not calculate tax for customers in Monaco or in
  the French overseas territories. This library does, and explains each decision with its official
  source.
- **French electronic invoicing.** It turns finalized Stripe invoices and credit notes into the format
  French platforms expect, checks them, and sends each one once.
- **French e-reporting.** It says which sales and payments must be reported to the tax administration,
  and prepares them.

Stripe stays in charge of subscriptions, payments, invoices and credit notes. There is no server to
run, no account to create with us, and no telemetry.

::: warning Independent project
stripe-france is maintained by the community. It is not affiliated with, endorsed by, or maintained by
Stripe or the French tax administration. It is not an approved invoicing platform, and it does not
give tax advice: have your configuration confirmed by your accountant.
:::

## Who it is for

A business that:

- is established in **metropolitan France** and charges VAT;
- sells **software subscriptions or services**, not goods;
- bills with **Stripe Billing**, in euros for electronic invoices.

Other sellers get an explicit `unsupported` answer, never a guess. See
[supported scenarios](./supported-scenarios.md).

## Use one part, or all of them

| You need | You use |
|---|---|
| The VAT of a sale | [`resolveTax`](../vat/engine.md), a pure function |
| The VAT of Stripe subscriptions | [`SubscriptionTax`](../stripe/subscriptions.md) |
| Electronic invoices, with Stripe Tax for the VAT | [`mapStripeDocument`](../invoicing/invoices.md) and [`InvoiceSubmitter`](../invoicing/submission.md) |
| Everything, configured once | [`StripeFrance`](../stripe/configuration.md) |

## What stays your job

The library never stores anything by itself, never schedules anything, and never changes a
subscription without an explicit call. Your application provides:

- the facts Stripe does not know, such as the VAT status of an association;
- a database, for webhooks and submissions. [PostgreSQL stores](../integrations/postgresql.md) are
  included;
- a [worker](../integrations/workers.md) that runs in the background;
- the decision of a person when the answer is `manual_review`.
