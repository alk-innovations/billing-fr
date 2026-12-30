---
title: Limitations
description: What the library does not do, and the assumptions you should check.
---

# Limitations

## It does not make you compliant by itself

- The library is **not an approved platform** (*plateforme agréée*). To send electronic invoices, you
  need a contract with one.
- A valid file is not enough. Compliance also depends on your platform, your processes, how long you
  keep documents, and your accountant.
- You must also report the **services you buy** from suppliers established outside France, such as
  hosting or software. The library only covers what you sell.

## Not verified yet

- **SUPER PDP was only tried in its sandbox**, with invented invoices. What a customer answers, rejections and the
  answers of the administration were never seen: the code follows the published API description.
- **Some of Stripe is only tested with a simulation**: the payment itself in Checkout, connected accounts,
  subscription schedules and refunds that fail. Subscriptions, renewals, prorations, discounts, credit notes and
  the switch from Stripe Tax are tested in a real Stripe sandbox, before each version.
- **Rates of 2027.** The rates of other member states come from the European database, read in December
  2026. For Belgium, Cyprus, Czechia, Denmark, Greece, Spain, Italy, Lithuania, Malta, Portugal and
  Romania, it did not list a rate after 31 December 2026 yet. The French finance act for 2027 was not published either.

## Assumptions to confirm with your accountant

| Subject | What the library does |
|---|---|
| Day a payment counts as received | Uses the day Stripe marks it as paid. No official text settles it for cards and direct debits. You can pass another day. |
| Partial payment of an invoice with several rates | Splits it in proportion. The law asks for the split without giving the method. |
| Sentence for sales without French VAT | Some have no official wording. They are marked `suggested`. |
| Sales to French Guiana, Mayotte and overseas collectivities in the French return | Line E2, with the other sales without French VAT. |
| Customer without an address, in VAT returns | Counted in the country whose VAT was charged. |
| Unpaid sales of the One Stop Shop from 2027 | Due at the end of the service, as the directive says. The French text that applies it was not found yet. |
| French Guiana, Mayotte and overseas collectivities in e-reporting | Reported as sales abroad. The rule is marked `inferred`. |

## Not covered

- Goods, and services with their own place of supply or rate.
- Taxes of countries outside the European Union, such as the sales tax of the United States. The library says that
  no French VAT is due, and nothing about what you may owe there.
- The credit of a downgrade, for a sale made with Stripe Tax or without any tax rate: Stripe gives it the new rate.
  See [how to avoid it](../stripe/migration.md).
- Filing your VAT returns, and your purchases. The library [adds up the VAT of your sales](../reporting/vat-returns.md)
  for France and the One Stop Shop. It lists what it could not count, but never sees disputes.
- Sellers outside European France, or that do not charge VAT.
- Payments of sales to businesses abroad. None has to be reported, since you owe no French VAT on them.
- Purchases, self-billing, factoring, invoices issued by a third party.
- Payments that Stripe does not record: bank transfers received elsewhere, customer balance, disputes.
  You can [report them yourself](../reporting/payments.md#money-stripe-does-not-know-about).
