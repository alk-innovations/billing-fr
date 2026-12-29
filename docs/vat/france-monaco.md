---
title: France and Monaco
description: The same rate for metropolitan France, Corsica and Monaco, charged by the seller.
---

# France and Monaco

## Metropolitan France and Corsica

20%, for businesses and consumers alike. The postal code is required, because `FR` alone does not tell
Paris from Pointe-à-Pitre. Corsica has a code of its own, and the same rate for services:

```ts run
import { resolveTerritory } from '@alk-innovations/stripe-france/tax';

console.log(resolveTerritory({ country: 'FR' }));
// { status: 'incomplete', missing: 'postalCode' }
console.log(resolveTerritory({ country: 'FR', postalCode: '69001' }));
// { status: 'resolved', territory: { kind: 'french', code: 'FR' } }
console.log(resolveTerritory({ country: 'FR', postalCode: '20000' }));
// { status: 'resolved', territory: { kind: 'french', code: 'FR-20R' } }
```

## Monaco

For VAT, Monaco is treated as metropolitan France. A sale to a business in Monaco is a domestic sale:

- the rate is **20%**;
- **you** charge and declare the VAT. There is no reverse charge, even if the customer gives a VAT
  number that starts with `FR`.

Stripe Tax does not calculate tax for customers in Monaco, so a subscription managed by Stripe Tax
charges them nothing.

An address in Monaco can be written `MC`, or `FR` with the postal code 98000. Both work.

::: tip Electronic invoicing is different
Monaco is not France for the invoicing reform. The library answers `manual_review` for businesses in
Monaco. See [routing](../invoicing/routing.md).
:::
