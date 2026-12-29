---
title: Architecture
description: How the parts fit together, what they store, and which services they call.
---

# Architecture

<ArchitectureDiagram />

1. Stripe tells your application what happened, with webhooks. The library checks them and stores them.
2. Your worker takes each event. The library reads the current state in Stripe.
3. It decides the VAT, and prepares the electronic invoice or the data to report.
4. The platform receives each document once. It informs the customer and the tax administration.

- **Rules are pure functions.** `resolveTax` and `routeSale` take facts and return a decision. They
  make no request and read no clock: the date is an input. The same input always gives the same
  answer.
- **Adapters are thin.** They read and write Stripe objects with the client you pass.
- **Writing is explicit.** `plan` then `apply` for subscriptions, `prepare` then `submit` for
  invoices. The first call shows what the second one would do.
- **Providers are replaceable.** A platform implements a small
  [interface](../reference/providers.md). SUPER PDP is the first one.

## What is stored

Nothing, unless you give a store. There are two, each in memory for tests and in PostgreSQL for
production:

| Store | Holds | Does not hold |
|---|---|---|
| Webhook inbox | Event identifier, type, account, mode, date, object and customer identifiers, names of the fields that changed | The content of the event |
| Submissions | Stripe document identifier, a hash of the invoice, the reference given by the platform | The invoice |

Keep the tax decisions yourself, next to the invoice they explain. A decision is a plain object that
can be stored as JSON.

## Which services are called

| Service | When | What is sent |
|---|---|---|
| Stripe | When you call an adapter | What the request needs, with your key |
| [VIES](https://ec.europa.eu/taxation_customs/vies/) | When you pass `ViesVatNumberValidator` and the decision depends on a VAT number | That VAT number, and yours if you ask for a consultation number |
| [SUPER PDP](https://www.superpdp.tech/) | When you pass `SuperPdpProvider` | See [data sent to SUPER PDP](../invoicing/superpdp.md#data-sent) |

There is no other request, and none when a module is imported or a class created.

## Decisions behind the design

They are recorded in the
[architecture decision records](https://github.com/alk-innovations/stripe-france/tree/main/decisions).
