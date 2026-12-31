---
title: VAT decisions
description: What resolveVat needs, what it returns, and what to do with each answer.
---

# VAT decisions

`resolveVat` decides how a sale is taxed. It is pure: no request, no clock, no hidden default.

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'MC' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'determined') {
  console.log(decision.rate, decision.jurisdiction, decision.liableParty);
  // 20 FR seller
  console.log(decision.ruleId, decision.legalReferences.length > 0);
  // monaco true
}
```

## Input

| Field | Meaning |
|---|---|
| `seller` | Your own situation. See [seller options](#seller-options). |
| `customer.address` | Country and postal code. For a business, the establishment that uses the service. |
| `customer.type`, `customer.vatStatus` | See [customers](./customers.md). |
| `customer.vatNumber`, `customer.vatNumberValidation` | See [VAT numbers](./vat-numbers.md). |
| `serviceType` | `saas` for an automated service, `professional_service` for work done by people. |
| `transactionDate` | The date the VAT is due on. It selects the rules and the rates. The date of the invoice gives the same answer, unless a rule changed between the two. |

## The four answers

Test `status` first. Only `determined` has a rate. `reasonCode` says why, with a
[stable code](../reference/errors.md#decisions).

| Status | Meaning | What to do |
|---|---|---|
| `determined` | The treatment is known. | Use `treatment` and `rate`. |
| `missing_information` | A fact is missing, invalid or contradictory. | Ask for the fields listed in `missing`, then decide again. |
| `manual_review` | The facts are complete, and still need a person. | Show `message` to someone. |
| `unsupported` | The library has no rule for this case. | Do not charge on this basis. |

::: danger No rate is not 0%
When no VAT is charged, `rate` is `null` and `treatment` says why: `reverse_charge` or
`outside_scope`. Never replace a missing decision with 0.
:::

## What a decision explains

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export function explain(decision: DeterminedTaxDecision) {
  return {
    rule: decision.ruleId,
    version: decision.rulesVersion,
    validFrom: decision.effectiveFrom,
    sources: decision.legalReferences.map(({ title, url }) => `${title}: ${url}`),
    invoice: decision.invoiceMentions.map(({ text, basis }) => `${text} (${basis})`),
    evidence: decision.evidence,
    notices: decision.notices.map(({ message }) => message),
  };
}
```

- `invoiceMentions` are the sentences for the invoice. `basis` tells whether the wording is
  `required`, `recommended` or only `suggested`.
- `evidence` lists the facts used, without a name or an address.
- `notices` are things to do besides charging, such as the European services declaration.

## Show a price

`priceAmounts` gives what the customer pays, for a page of prices or a summary before the payment. Amounts are
in cents: `2000` is EUR 20.

```ts run
import { priceAmounts, resolveVat } from '@alk-innovations/billing-fr/tax';

const guadeloupe = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'GP' } },
  serviceType: 'saas',
  transactionDate: '2026-12-01',
});
if (guadeloupe.status === 'determined') {
  console.log(priceAmounts(2000, 'exclusive', guadeloupe));
  // { excludingVat: 2000, vat: 170, includingVat: 2170 }
}
```

## Keep the decision

Store the whole decision with the invoice. It is plain JSON, and it lets you explain in three years why
a rate was used.

## Seller options

| Option | When you need it |
|---|---|
| `euConsumerSales` | You sell to consumers of other member states. See [European Union](./european-union.md). |
| `euBusinessWithoutVatNumber` | What to do with a European business without a valid number: `ask` (default) or `charge_vat`. |
| `euVatNumberCheckUnavailable` | What to do with a European number during an outage of VIES: `ask` (default) or `reverse_charge`. See [VAT numbers](./vat-numbers.md#accept-unchecked). |
| `overseasConsumerRate` | Rate for consumers of Guadeloupe, Martinique and Réunion until the end of 2026. See [overseas](./overseas.md). |

## With VAT number checks

`TaxResolver` does the same, and calls a validator only when the decision depends on it.

```ts
import { TaxResolver, ViesVatNumberValidator } from '@alk-innovations/billing-fr/tax';

export const resolver = new TaxResolver({
  seller: { country: 'FR', vatStatus: 'taxable' },
  vatNumberValidator: new ViesVatNumberValidator(),
});
```
