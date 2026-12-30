---
title: European Union
description: Reverse charge for businesses, and the One Stop Shop for consumers.
---

# European Union

## Businesses: reverse charge

A business in another member state with a **valid VAT number** owes the VAT in its own country. You
charge none, and your invoice must carry *Autoliquidation* and both VAT numbers.

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: {
    type: 'company',
    address: { country: 'BE' },
    vatNumber: 'BE0123456749',
    vatNumberValidation: {
      status: 'valid',
      vatNumber: 'BE0123456749',
      checkedAt: '2026-12-29T09:00:00Z',
      source: 'vies',
    },
  },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'determined') {
  console.log(decision.treatment, decision.rate, decision.liableParty);
  // reverse_charge null customer
  console.log(decision.notices.map(({ code }) => code));
  // [ 'BOTH_VAT_NUMBERS_ON_INVOICE', 'EU_SERVICES_DECLARATION' ]
}
```

`EU_SERVICES_DECLARATION` reminds you of the monthly *déclaration européenne de services*. The library
does not file it.

### Without a valid number

By default the decision asks for it. With `euBusinessWithoutVatNumber: 'charge_vat'`, the customer is
treated as a consumer, which Regulation 282/2011 allows for electronic services. The option has no effect
on `professional_service`.

## Consumers

Where the sale is taxed depends on your situation, so you have to say it:

| Your situation | `euConsumerSales` |
|---|---|
| You never sell to them | Leave it out. The decision asks for it if the case appears. |
| Established in France only, EUR 10,000 or less of such sales, distance sales of goods included, this year and the year before, and no option for taxation at destination | `{ taxedIn: 'france' }` |
| Above the threshold, or you opted for it, and you use the One Stop Shop (OSS) | `{ taxedIn: 'customer_country', collectedThrough: 'union_oss' }` |
| Same, with a VAT number in each country | `{ taxedIn: 'customer_country', collectedThrough: 'local_registration' }` |

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
  seller: {
    country: 'FR',
    vatStatus: 'taxable',
    euConsumerSales: { taxedIn: 'customer_country', collectedThrough: 'union_oss' },
  },
  customer: { type: 'individual', address: { country: 'DE', postalCode: '10115' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

console.log(decision.status === 'determined' && [decision.rate, decision.jurisdiction]);
// [ 19, 'DE' ]
```

### Watch the threshold

`exceedsEuConsumerThreshold` applies the rule to your own totals. The sale that crosses the threshold
is already taxed at destination, and so is every other sale of the same day.

```ts run
import { exceedsEuConsumerThreshold } from '@alk-innovations/billing-fr/tax';

console.log(exceedsEuConsumerThreshold({ previousYear: 420_000, currentYear: 999_000, sale: 1_900 }));
// true
```

Amounts are in cents, without VAT. With Stripe, the library can [add up these
totals](../reporting/vat-returns.md#watch-the-eur-10-000-threshold) from your invoices.

### Evidence of location

Keep what shows where a consumer lives: billing address, bank details, IP address. Pass them in
`locationEvidence`. When one of them contradicts the address and no other confirms it, the decision is
`manual_review`. The billing address alone confirms nothing: it is the address itself.

## Special territories

- Some territories are outside the VAT area of the Union, such as the Canary Islands, Livigno or
  Büsingen. They are treated as outside the European Union.
- A few regions have their own rate, such as Madeira. Their consumers lead to `manual_review` when they
  are taxed at destination.

To find them, the postal code is required in Austria, Finland, Germany, Greece, Italy, Portugal and
Spain.
