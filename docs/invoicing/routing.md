---
title: Routing
description: Know whether a sale needs an electronic invoice, a report, or a person.
---

# Routing

`routeSale` says what the reform requires for a sale. It is pure, like `resolveTax`, and starts from
the tax decision.

```ts run
import { routeSale } from '@alk-innovations/stripe-france/reporting';
import { resolveTax } from '@alk-innovations/stripe-france/tax';

const decision = resolveTax({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'FR', postalCode: '69001' } },
  serviceType: 'saas',
  transactionDate: '2027-09-14',
});

if (decision.status === 'determined') {
  const route = routeSale({
    decision,
    seller: { companySize: 'small', vatDueOn: 'receipt' },
    directory: 'reachable',
  });
  if (route.status === 'determined') {
    console.log(route.channel, route.payments, route.mandatory);
    // electronic_invoice invoice_status true
  }
}
```

## Channels

| `channel` | What to send | To whom |
|---|---|---|
| `electronic_invoice` | The invoice | The customer, through the platform. The administration gets the data it needs. |
| `invoice_data` | The invoice | The administration only. The customer gets its PDF as before. |
| `daily_totals` | Amounts, without the customer | The administration |

## By customer

| Customer | Channel |
|---|---|
| Business in France, Guadeloupe, Martinique or Réunion | `electronic_invoice` |
| Same, but missing from the directory | `daily_totals` |
| Consumer, or association without economic activity, in France or Monaco | `daily_totals` |
| Business in French Guiana, Mayotte or an overseas collectivity | `invoice_data` |
| Business in another member state or outside the Union | `invoice_data` |
| Consumer of another member state, taxed in France | `daily_totals` |
| Consumer outside the Union, or in a French territory without French VAT | `daily_totals` |
| Business in Monaco | ✋ Manual review |
| Consumer of another member state, taxed in their country | ✋ Manual review |
| Public body in France, Guadeloupe, Martinique or Réunion | ✋ Manual review: Chorus Pro has its own rules |

An association with an economic activity is a business here, even when it charges no VAT.

The type and the VAT status of the customer come from the tax decision. In France, the type is needed
even when the VAT is the same for everyone, because public bodies have rules of their own.

`basis` is `inferred` when no official text states the case and the rule follows from others.

## The directory

For a business in France, the answer depends on the directory. `lookupCompany` asks your platform:

| Answer | Meaning |
|---|---|
| `reachable` | The customer has a platform. `defaultAddress` is where to send. |
| `no_platform` | It is in the directory, without a platform yet. It still gets an electronic invoice, at the address `{ scheme: '0225', value: siren }`. |
| `absent` | It is not in the directory. Report the sale like a sale to a consumer. |

`billing.invoices.prepare` does the lookup and sets the address for you. To skip the lookup, pass it the answer in
`directory`, and the address in `buyer.electronicAddress`.

## Payments

`payments` says how to report the money received. See [payments](../reporting/payments.md).
