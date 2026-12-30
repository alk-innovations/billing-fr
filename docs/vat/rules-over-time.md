---
title: Rules over time
description: How decisions stay the same for past sales when the law changes.
---

# Rules over time

Each rule and each rate has a period. The date of the sale selects them, so a sale of 2024 is always
decided with the rules of 2024, whatever the version of the library.

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const sale = (transactionDate: string) =>
  resolveVat({
    seller: { country: 'FR', vatStatus: 'taxable' },
    customer: { type: 'individual', address: { country: 'GP' } },
    serviceType: 'saas',
    transactionDate,
  });

for (const date of ['2026-12-31', '2027-01-01']) {
  const decision = sale(date);
  console.log(decision.status === 'determined' && decision.ruleId);
}
// overseas-consumer-local-rate
// overseas-consumer
```

## 1 January 2027

The French VAT rules move from the tax code (CGI) to the code of taxes on goods and services (CIBS).
Most rules keep their content. The library cites the text in force on the date of the sale.

One rule changes for software sellers: consumers of Guadeloupe, Martinique and Réunion are taxed at the
local rate only.

The rules on electronic invoicing stay in the CGI for now.

## Limits

- For mainland France, Corsica, Monaco and the businesses of the overseas departments, rules start on
  1 January 2014. All the others start on 1 July 2021. Before, the answer is `unsupported`, with
  `DATE_NOT_SUPPORTED`.
- `rulesVersion` identifies the set of rules that decided. Store it with the decision.

## When a rule changes

A rule is never edited: it is ended, and a new one starts. Every change is reviewed, tested, and listed
in the release notes with its source. See [how rules are maintained](../project/tax-rules.md).

Your own data does not change by itself. After an update that affects current customers,
[review your subscriptions](../stripe/subscriptions.md#review-every-subscription) with a dry run.
