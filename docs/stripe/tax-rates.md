---
title: Tax rates
description: Find or create the Stripe tax rate of a decision, without duplicates.
---

# Tax rates

The percentage of a Stripe tax rate cannot be changed, and a rate cannot be deleted, so duplicates stay forever. `ensure` looks for the rate
first, and creates it only once.

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function rateOf(decision: DeterminedTaxDecision) {
  const lookup = await billing.taxRates.find(decision, 'exclusive');
  if (lookup.status === 'to_create') console.log('Would create', lookup.params);

  const taxRate = await billing.taxRates.ensure(decision, 'exclusive');
  return taxRate.id;
}
```

`find` is the dry run. Two processes that call `ensure` together get the same rate, thanks to a Stripe
idempotency key.

## What identifies a rate

The library marks its rates with the metadata `billing_fr_rate`. It covers the treatment, the
percentage, the country of the VAT and whether prices contain it. `ensure` never returns a rate you
created yourself.

A subscription that already uses your own French rate of the right percentage is left as it is: it
charges the right VAT.

An archived rate is not used again: a new one is created.

## Sales without VAT

A reverse charge and a sale outside the scope of VAT also get a rate, of 0%, with their own label. This
way the invoice says why there is no VAT, and the electronic invoice can be made from it later.

| Treatment | Label on the invoice |
|---|---|
| Taxable | TVA |
| Reverse charge | Autoliquidation |
| Outside the scope | TVA non applicable |

*Autoliquidation* is required by law. To change the others, pass `taxRateName`:

```ts
import { BillingFR } from '@alk-innovations/billing-fr';

export const english = new BillingFR({
  stripe,
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'library' },
  taxRateName: ({ treatment }) => {
    if (treatment === 'taxable') return 'VAT';
    return treatment === 'reverse_charge' ? 'Autoliquidation' : 'No French VAT';
  },
});
```

The label is set when a rate is created. Later, edit it in Stripe.
