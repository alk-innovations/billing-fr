---
title: Outre-mer
description: Les taux et les règles de chaque territoire d’outre-mer, quelle que soit la façon d’écrire l’adresse.
---

# Outre-mer

Les douze territoires ne suivent pas les mêmes règles.

| Territoire | Code | Code postal | TVA |
|---|---|---|---|
| Guadeloupe | `GP` | 971 | 8,5 % |
| Martinique | `MQ` | 972 | 8,5 % |
| La Réunion | `RE` | 974 | 8,5 % |
| Guyane | `GF` | 973 | Aucune : la TVA ne s’y applique pas |
| Mayotte | `YT` | 976 | Aucune : la TVA ne s’y applique pas |
| Saint-Pierre-et-Miquelon | `PM` | 975 | Pas de TVA française |
| Saint-Barthélemy | `BL` | 97133 | Pas de TVA française |
| Saint-Martin | `MF` | 97150 | Pas de TVA française |
| Terres australes et antarctiques françaises | `TF` | 984 | Pas de TVA française |
| Wallis-et-Futuna | `WF` | 986 | Pas de TVA française |
| Polynésie française | `PF` | 987 | Pas de TVA française |
| Nouvelle-Calédonie | `NC` | 988 | Pas de TVA française |

Pour un service, un professionnel de Guadeloupe, de Martinique ou de La Réunion n’autoliquide **pas** la TVA :
c’est le vendeur qui facture le taux local.

## Adresses

Les clients Stripe écrivent leur adresse de deux façons : avec le code du territoire, ou avec `FR` et un code
postal d’outre-mer. Les deux donnent le même résultat. Une adresse qui se contredit est refusée.

```ts run
import { resolveTerritory } from '@alk-innovations/billing-fr/tax';

console.log(resolveTerritory({ country: 'RE' }));
// { status: 'resolved', territory: { kind: 'french', code: 'RE' } }
console.log(resolveTerritory({ country: 'FR', postalCode: '97400' }));
// { status: 'resolved', territory: { kind: 'french', code: 'RE' } }
console.log(resolveTerritory({ country: 'RE', postalCode: '75001' }).status);
// contradictory
```

## Particuliers, jusqu’à fin 2026

Pour les particuliers de Guadeloupe, de Martinique et de La Réunion, l’administration fiscale admet le taux
local (8,5 %), et pose comme principe le taux du vendeur (20 %). La bibliothèque applique le taux local.
Indiquez `overseasConsumerRate: 'european_france'` pour appliquer l’autre.

À partir du 1er janvier 2027, la loi ne prévoit plus que le taux local, et l’option est ignorée.

## Mentions sur la facture

Aucun texte officiel ne donne de formulation pour les ventes en Guyane, à Mayotte et dans les autres
territoires sans TVA française. La bibliothèque propose un énoncé de la règle, marqué `suggested`.
