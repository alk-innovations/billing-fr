---
title: France et Monaco
description: Le même taux en France métropolitaine, en Corse et à Monaco, facturé par le vendeur.
---

# France et Monaco

## France métropolitaine et Corse

20 %, pour les professionnels comme pour les particuliers. Le code postal est obligatoire, car `FR` seul ne
distingue pas Paris de Pointe-à-Pitre. La Corse a son propre code, et le même taux pour les services :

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

Pour la TVA, Monaco est traité comme la France métropolitaine. Une vente à un professionnel de Monaco est une
vente intérieure :

- le taux est de **20 %** ;
- c’est **vous** qui facturez et déclarez la TVA. Il n’y a pas d’autoliquidation, même si le client donne un
  numéro de TVA qui commence par `FR`.

Stripe Tax ne calcule pas la TVA des clients situés à Monaco : un abonnement géré par Stripe Tax ne leur en
facture donc aucune.

Une adresse à Monaco peut s’écrire `MC`, ou `FR` avec le code postal 98000. Les deux fonctionnent.

::: tip La facturation électronique suit d’autres règles
Pour la réforme de la facturation, Monaco n’est pas la France. La bibliothèque répond `manual_review` pour les
professionnels de Monaco. Voir [l’aiguillage](../invoicing/routing.md).
:::
