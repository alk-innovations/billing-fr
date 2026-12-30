---
title: Supported scenarios
description: What is covered, how far it was verified, and what is refused.
---

# Supported scenarios

| Status | Meaning |
|---|---|
| ✅ Implemented and tested | Covered by automated tests, written from official sources |
| 🔬 Sandbox verified | Same, and tried in the test environment of the service itself |
| 🧪 Experimental | Tested against the published description of a service, never against the service itself |
| ✋ Manual review | The library says so, and leaves the decision to a person |
| ⛔ Unsupported | The library refuses, with a reason |

## Seller

| Seller | Status |
|---|---|
| Established in European France, charging VAT | ✅ |
| Under the small business exemption (*franchise en base*) | ⛔ |
| Established in an overseas territory, in Monaco or abroad | ⛔ |

## VAT, by customer

| Customer | Business | Consumer or non-taxable body |
|---|---|---|
| European France | ✅ 20% | ✅ 20% |
| Monaco | ✅ 20%, no reverse charge | ✅ 20% |
| Guadeloupe, Martinique, Réunion | ✅ 8.5% | ✅ 8.5%, or 20% if you choose so until the end of 2026 |
| French Guiana, Mayotte | ✅ No VAT | ✅ No VAT |
| Saint-Barthélemy, Saint-Martin, Saint-Pierre-et-Miquelon, French Polynesia, Wallis and Futuna, New Caledonia, Southern Lands | ✅ No French VAT | ✅ No French VAT |
| Another member state | ✅ Reverse charge, with a valid VAT number | ✅ VAT of France or of the customer's country, depending on your sales |
| Outside the European Union | ✅ No French VAT | ✅ No French VAT |

A local tax may apply outside the European Union and in some overseas territories. The library warns
about it, and does not calculate it.

Also covered: sole traders, associations, public bodies, businesses that do not charge VAT. See
[customers](../vat/customers.md).

✋ Manual review: a VAT number from another country than the address, evidence of location that
disagrees, territories of the Union with a regional rate.

⛔ Unsupported: goods, training events, e-books, sales with a reduced rate, and work done by people for
consumers outside European France and Monaco.

## Stripe

| Feature | Status |
|---|---|
| Tax rates, found or created once | 🔬 |
| New and existing subscriptions, with a dry run | 🔬 |
| Renewals and one-off invoices, corrected before they are issued | 🔬 |
| Migration from Stripe Tax | 🔬 |
| Prices with or without VAT, discounts, prorations, credit notes | 🔬 |
| Checkout: rate of a session, before the payment | 🔬 |
| Several rates on an invoice | ✅ |
| Connected accounts | ✅ |
| Subscriptions with a schedule | ⛔ The plan is blocked |
| Shipping costs, billing credits | ⛔ On electronic invoices |

Requests are also checked against the specification Stripe publishes, with
[stripe-mock](https://github.com/stripe/stripe-mock).

## Electronic invoicing and e-reporting

| Feature | Status |
|---|---|
| Mapping and checks of invoices and credit notes | ✅ |
| CII format, checked against the schema, EN 16931 and the French rules | ✅ |
| Routing of sales and payments, periods and deadlines | ✅ |
| SUPER PDP: invoices, credit notes, payments, sales to consumers and to businesses abroad | 🔬 |
| SUPER PDP: refusals, rejections, answers of the administration | 🧪 |
| Businesses in Monaco | ✋ No official text says how to report them |
| Consumers of another member state, taxed in their country | ✋ No official text settles it |
| Public bodies (Chorus Pro) | ✋ |
| Invoices in another currency than the euro | ⛔ |
| Services you buy abroad, which you must report too | ⛔ |
