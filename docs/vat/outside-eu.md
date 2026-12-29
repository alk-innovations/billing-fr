---
title: Outside the European Union
description: No French VAT, but a local tax may be due.
---

# Outside the European Union

A service sold to a customer outside the European Union is not located in France. No French VAT is
charged, to a business or to a consumer.

```ts run
import { resolveTax } from '@alk-innovations/stripe-france/tax';

const decision = resolveTax({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'CH' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'determined') {
  console.log(decision.treatment, decision.rate);
  // outside_scope null
  console.log(decision.notices.map(({ code }) => code));
  // [ 'FOREIGN_TAX_MAY_APPLY' ]
}
```

::: warning A foreign tax may apply
Many countries tax electronic services at the customer's location, such as the United Kingdom,
Switzerland and Norway, or some states of the United States. The notice `FOREIGN_TAX_MAY_APPLY` reminds
you to check. The library does not calculate these taxes.
:::

The status of the customer matters even without VAT: the sentence on the invoice and the
[e-reporting](../reporting/sales.md) differ between a business and a consumer. When only the status is
unknown, the decision is made, and a notice asks for it.

Work done by people (`professional_service`) for a consumer abroad has rules of its own, depending on
the service. The library answers `unsupported`.
