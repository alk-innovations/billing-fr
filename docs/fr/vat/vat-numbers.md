---
title: Numéros de TVA
description: Vérifier les numéros de TVA avec VIES, et gérer un service qui ne répond pas.
---

# Numéros de TVA

Un numéro de TVA ne compte que pour la TVA des professionnels des **autres États membres**. L’absence de numéro
ne transforme jamais un client en particulier, sauf si vous le choisissez avec
[`euBusinessWithoutVatNumber`](./european-union.md).

## Vérifier avec VIES

```ts
import { ViesVatNumberValidator } from '@alk-innovations/stripe-france/tax';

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

Avec `requesterVatNumber`, VIES renvoie un **numéro de consultation** : la preuve que vous avez vérifié ce
jour-là. Il est copié dans le champ `evidence` de la décision.

## Quand VIES ne répond pas

VIES dépend du service de chaque État membre, et il est souvent indisponible. La bibliothèque ne prend jamais un
silence pour une réponse :

| Vérification | Décision |
|---|---|
| `valid` | Autoliquidation |
| `invalid` | `missing_information`, avec `VAT_NUMBER_INVALID` |
| `unavailable` | `missing_information`, avec `VAT_NUMBER_VALIDATION_UNAVAILABLE` |

La suite dépend de vous : demander au client de patienter, utiliser une vérification récente que vous avez
conservée, ou facturer la TVA et corriger plus tard avec un avoir.

## Utiliser votre propre service

Tout objet qui a une méthode `validate` convient :

```ts
import type { VatNumberValidator } from '@alk-innovations/stripe-france/tax';

export const cached: VatNumberValidator = {
  async validate(vatNumber) {
    const known = await validations.find(vatNumber);
    return known ?? { status: 'unavailable', vatNumber, checkedAt: new Date().toISOString(), source: 'cache', reason: 'service_unavailable' };
  },
};
```

## Laisser Stripe vérifier {#let-stripe-check}

Stripe interroge aussi VIES quand un numéro de TVA est ajouté à un client. Il ne refait pas la vérification, et
ne donne ni date ni numéro de consultation. Pour accepter sa réponse, indiquez-le :

```ts
import { toTaxCustomer } from '@alk-innovations/stripe-france/stripe';

export const taxCustomer = toTaxCustomer(customer, { useStripeVerification: true });
```

| Statut dans Stripe | Validation |
|---|---|
| `verified` | `valid` |
| `unverified` | `invalid` |
| `pending`, `unavailable` ou aucun | `unavailable` |

Sans validateur et sans cette option, une entreprise d’un autre État membre reste à
`VAT_NUMBER_NOT_VALIDATED`. La bibliothèque ne suppose jamais qu’un numéro est valide.

## Numéros français

`frenchVatNumberFromSiren`, `isValidSiren` et `isValidSiret` vérifient le format et la clé. Elles ne disent pas
si l’entreprise existe.

```ts run
import { frenchVatNumberFromSiren, isValidSiren } from '@alk-innovations/stripe-france/tax';

console.log(isValidSiren('100000009'), frenchVatNumberFromSiren('100000009'));
// true FR88100000009
```
