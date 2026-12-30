---
title: VAT numbers
description: Check VAT numbers with VIES, and handle a service that does not answer.
---

# VAT numbers

A VAT number only matters for the VAT of businesses in **other member states**. A missing number never
turns a customer into a consumer, unless you choose so with
[`euBusinessWithoutVatNumber`](./european-union.md).

## Check with VIES

```ts
import { ViesVatNumberValidator } from '@alk-innovations/billing-fr/tax';

const vies = new ViesVatNumberValidator({ requesterVatNumber: 'FR88100000009' });

export async function check(vatNumber: string) {
  const validation = await vies.validate(vatNumber);
  if (validation.status === 'unavailable') {
    // Neither valid nor invalid: try again later.
    return validation.reason;
  }
  return validation.status;
}
```

With `requesterVatNumber`, VIES returns a **consultation number**: the proof that you checked on that
day. It is copied to the `evidence` of the decision.

## When VIES does not answer

VIES depends on the service of each member state, and is often unavailable. The library never takes
silence for an answer:

| Validation | Decision |
|---|---|
| `valid` | Reverse charge |
| `invalid` | `missing_information`, with `VAT_NUMBER_INVALID` |
| `unavailable` | `missing_information`, with `VAT_NUMBER_VALIDATION_UNAVAILABLE` |

What to do is your choice: ask the customer to wait, use a recent validation you stored, charge the
VAT and correct it later with a credit note, or accept the number.

### Accept a number that could not be checked {#accept-unchecked}

With `euVatNumberCheckUnavailable: 'reverse_charge'`, an outage no longer stops the sale: a well-formed
number of the country of the customer is accepted as if it were confirmed. A number that VIES refuses, or
whose format is wrong, is still refused.

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable', euVatNumberCheckUnavailable: 'reverse_charge' },
  customer: {
    type: 'company',
    address: { country: 'BE' },
    vatNumber: 'BE0123456789',
    vatNumberValidation: {
      status: 'unavailable',
      vatNumber: 'BE0123456789',
      checkedAt: '2026-12-29T10:00:00.000Z',
      source: 'vies',
      reason: 'timeout',
    },
  },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'determined') {
  console.log(decision.treatment, decision.notices.map(({ code }) => code).at(-1));
  // reverse_charge VAT_NUMBER_NOT_CONFIRMED
}
```

::: warning The risk is yours
[Regulation 282/2011](https://eur-lex.europa.eu/eli/reg_impl/2011/282/oj), art. 18(1), lets you treat the customer
as a business when you *obtain confirmation* of its number. Without it, you may owe the VAT if the number turns
out to be wrong. Check the number again when the decision has the notice `VAT_NUMBER_NOT_CONFIRMED`, at the
latest [before the next renewal](../stripe/renewals.md).
:::

## Use your own service

Any object with a `validate` method works:

```ts
import type { VatNumberValidator } from '@alk-innovations/billing-fr/tax';

export const cached: VatNumberValidator = {
  async validate(vatNumber) {
    const known = await validations.find(vatNumber);
    return known ?? { status: 'unavailable', vatNumber, checkedAt: new Date().toISOString(), source: 'cache', reason: 'service_unavailable' };
  },
};
```

## Let Stripe check

Stripe also asks VIES when a VAT number is added to a customer. It does not repeat the check, and gives
no date nor consultation number. To accept its answer, say so:

```ts
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

export const taxCustomer = toTaxCustomer(customer, { useStripeVerification: true });
```

| Status in Stripe | Validation |
|---|---|
| `verified` | `valid` |
| `unverified` | `invalid` |
| `pending`, `unavailable` or none | `unavailable` |

Without a validator and without this option, a business of another member state stays at
`VAT_NUMBER_NOT_VALIDATED`. The library never assumes that a number is valid, unless you
[accept those that could not be checked](#accept-unchecked).

## French numbers

`frenchVatNumberFromSiren`, `isValidSiren` and `isValidSiret` check the format and the key. They do not
say whether the company exists.

```ts run
import { frenchVatNumberFromSiren, isValidSiren } from '@alk-innovations/billing-fr/tax';

console.log(isValidSiren('100000009'), frenchVatNumberFromSiren('100000009'));
// true FR88100000009
```
