---
title: Customers and associations
description: Tell businesses, associations, public bodies and consumers apart, without guessing.
---

# Customers and associations

The place of taxation depends on one question: is the customer a **taxable person**, someone with an
economic activity? The library never guesses the answer from a missing VAT number.

## What to collect

| Field | Values |
|---|---|
| `type` | `company`, `sole_trader`, `association`, `public_body`, `individual` |
| `vatStatus` | `taxable`, `small_business_exemption`, `exempt_activity`, `non_taxable` |

`small_business_exemption` and `exempt_activity` are **taxable persons**: they have an economic
activity, even though they charge no VAT.

## How they are classified

| Customer | Result |
|---|---|
| Any legal person with a valid VAT number | Taxable |
| `company` or `sole_trader` | Taxable, unless it states otherwise |
| `association` or `public_body` without a VAT status | Unknown: ask |
| `individual` | Not taxable |
| `individual` with a VAT number, or with a VAT status of a taxable person | Contradictory: ask |

`unknown` only blocks the decision when the answer changes the VAT. In mainland France and Corsica the rate is
the same for everyone:

```ts run
import { classifyCustomer, resolveVat } from '@alk-innovations/billing-fr/tax';

console.log(classifyCustomer({ type: 'association' }));
// { status: 'unknown' }

const seller = { country: 'FR', vatStatus: 'taxable' } as const;
const sale = { seller, serviceType: 'saas', transactionDate: '2026-12-29' } as const;

const lyon = resolveVat({
  ...sale,
  customer: { type: 'association', address: { country: 'FR', postalCode: '69001' } },
});
console.log(lyon.status);
// determined

const brussels = resolveVat({
  ...sale,
  customer: { type: 'association', address: { country: 'BE' } },
});
console.log(brussels.status === 'missing_information' && brussels.missing);
// [ 'customer.vatStatus', 'customer.vatNumber' ]
```

## Associations

An association can be on either side:

- with an economic activity (paid services, a shop, a fee for a real service), it is a taxable person;
- with only members' dues and donations, it is not.

Ask the question at sign-up, in plain words: *"Does your association have an activity subject to VAT,
even if it charges none?"* Yes is `taxable`, no is `non_taxable`. The status also decides whether the sale needs an
[electronic invoice](../invoicing/routing.md).

```ts
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

export const association = toTaxCustomer(customer, {
  type: 'association',
  vatStatus: 'non_taxable',
});
```

## Where to keep the answers

Stripe has no field for the legal form nor for the VAT status. Keep them in your database, or in the
`metadata` of the Stripe customer, and pass them to `toTaxCustomer`.
