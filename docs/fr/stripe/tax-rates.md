---
title: Taux de TVA
description: Trouver ou créer le Tax Rate Stripe d’une décision, sans doublon.
---

# Taux de TVA

Dans Stripe, on ne peut ni changer le pourcentage d’un Tax Rate, ni le supprimer : un doublon reste pour toujours.
`ensure` cherche donc d’abord le taux, et ne le crée qu’une fois.

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function rateOf(decision: DeterminedTaxDecision) {
  const lookup = await billing.taxRates.find(decision, 'exclusive');
  if (lookup.status === 'to_create') console.log('Would create', lookup.params);

  const taxRate = await billing.taxRates.ensure(decision, 'exclusive');
  return taxRate.id;
}
```

`find` sert de simulation. Deux processus qui appellent `ensure` en même temps obtiennent le même taux,
grâce à une clé d’idempotence Stripe.

## Ce qui identifie un taux

La bibliothèque marque ses taux avec la métadonnée `billing_fr_rate`. Celle-ci couvre le traitement,
le pourcentage, le pays de la TVA et le caractère HT ou TTC des prix. `ensure` ne renvoie jamais un taux
que vous avez créé vous-même.

Un abonnement qui utilise déjà votre propre taux français, au bon pourcentage, est laissé tel quel : il
facture la bonne TVA.

Un taux archivé n’est pas réutilisé : un nouveau est créé.

## Ventes sans TVA

Une autoliquidation et une vente hors du champ de la TVA ont aussi un taux, de 0 %, avec leur propre
libellé. La facture dit ainsi pourquoi il n’y a pas de TVA, et peut servir plus tard à produire la
facture électronique.

| Traitement | Libellé sur la facture |
|---|---|
| Vente taxée | TVA |
| Autoliquidation | Autoliquidation |
| Hors du champ de la TVA | TVA non applicable |

*Autoliquidation* est imposé par la loi. Pour changer les autres libellés, passez `taxRateName` :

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

Le libellé est fixé à la création du taux. Ensuite, modifiez-le dans Stripe.
