---
title: Hors de l’Union européenne
description: Pas de TVA française, mais une taxe locale peut être due.
---

# Hors de l’Union européenne

Un service vendu à un client hors de l’Union européenne n’est pas situé en France. Aucune TVA française n’est
facturée, ni à un professionnel, ni à un particulier.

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

::: warning Une taxe étrangère peut s’appliquer
De nombreux pays taxent les services électroniques là où se trouve le client, comme le Royaume-Uni, la Suisse
et la Norvège, ou certains États des États-Unis. Le rappel `FOREIGN_TAX_MAY_APPLY` vous invite à vérifier. La
bibliothèque ne calcule pas ces taxes.
:::

Le statut du client compte même sans TVA : la mention sur la facture et l’[e-reporting](../reporting/sales.md)
ne sont pas les mêmes pour un professionnel et pour un particulier. S’il ne manque que ce statut, la décision
est prise, et un avis le demande.

Le travail fait par des personnes (`professional_service`) pour un particulier à l’étranger a ses propres
règles, selon le service. La bibliothèque répond `unsupported`.
