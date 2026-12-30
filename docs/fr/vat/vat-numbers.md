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
conservée, facturer la TVA et corriger plus tard avec un avoir, ou accepter le numéro.

### Accepter un numéro qui n’a pas pu être vérifié {#accept-unchecked}

Avec `euVatNumberCheckUnavailable: 'reverse_charge'`, une panne n’arrête plus la vente : un numéro bien formé du
pays du client est accepté comme s’il était confirmé. Un numéro que VIES refuse, ou dont le format est faux, reste
refusé.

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

::: warning Le risque est pour vous
Le [règlement 282/2011](https://eur-lex.europa.eu/eli/reg_impl/2011/282/oj), art. 18, § 1, vous permet de traiter le
client comme un professionnel si vous *obtenez la confirmation* de son numéro. Sans elle, vous pouvez devoir la TVA
si le numéro se révèle faux. Vérifiez de nouveau le numéro quand la décision porte l’avertissement
`VAT_NUMBER_NOT_CONFIRMED`, au plus tard [avant le prochain renouvellement](../stripe/renewals.md).
:::

## Utiliser votre propre service

Tout objet qui a une méthode `validate` convient :

```ts
import type { VatNumberValidator } from '@alk-innovations/billing-fr/tax';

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
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

export const taxCustomer = toTaxCustomer(customer, { useStripeVerification: true });
```

| Statut dans Stripe | Validation |
|---|---|
| `verified` | `valid` |
| `unverified` | `invalid` |
| `pending`, `unavailable` ou aucun | `unavailable` |

Sans validateur et sans cette option, une entreprise d’un autre État membre reste à
`VAT_NUMBER_NOT_VALIDATED`. La bibliothèque ne suppose jamais qu’un numéro est valide, sauf si vous
[acceptez ceux qui n’ont pas pu être vérifiés](#accept-unchecked).

## Numéros français

`frenchVatNumberFromSiren`, `isValidSiren` et `isValidSiret` vérifient le format et la clé. Elles ne disent pas
si l’entreprise existe.

```ts run
import { frenchVatNumberFromSiren, isValidSiren } from '@alk-innovations/billing-fr/tax';

console.log(isValidSiren('100000009'), frenchVatNumberFromSiren('100000009'));
// true FR88100000009
```
