---
title: Clients et associations
description: Distinguer entreprises, associations, organismes publics et particuliers, sans deviner.
---

# Clients et associations

Le lieu d’imposition dépend d’une question : le client est-il un **assujetti**, c’est-à-dire quelqu’un qui
exerce une activité économique ? La bibliothèque ne déduit jamais la réponse de l’absence d’un numéro de TVA.

## Ce qu’il faut demander

| Champ | Valeurs |
|---|---|
| `type` | `company`, `sole_trader`, `association`, `public_body`, `individual` |
| `vatStatus` | `taxable`, `small_business_exemption`, `exempt_activity`, `non_taxable` |

`small_business_exemption` (franchise en base) et `exempt_activity` (activité exonérée) désignent des
**assujettis** : ils ont une activité économique, même s’ils ne facturent pas la TVA.

## Comment ils sont classés

| Client | Résultat |
|---|---|
| Toute personne morale avec un numéro de TVA valide | Assujetti |
| `company` ou `sole_trader` | Assujetti, sauf déclaration contraire |
| `association` ou `public_body` sans statut de TVA | Inconnu : posez la question |
| `individual` | Non assujetti |
| `individual` avec un numéro de TVA, ou avec un statut d’assujetti | Contradictoire : posez la question |

`unknown` ne bloque la décision que si la réponse change la TVA. En France hexagonale et en Corse, le taux est le même
pour tout le monde :

```ts run
import { classifyCustomer, resolveVat } from '@alk-innovations/billing-fr/tax';

console.log(classifyCustomer({ type: 'association' }));
// { status: 'unknown' }

const seller = { country: 'FR', vatStatus: 'taxable' } as const;
const sale = { seller, serviceType: 'saas', transactionDate: '2026-12-29' } as const;

const lyon = resolveVat({
  ...sale,
  customer: { type: 'association', address: { country: 'FR', postalCode: '69001' } },
});
console.log(lyon.status);
// determined

const brussels = resolveVat({
  ...sale,
  customer: { type: 'association', address: { country: 'BE' } },
});
console.log(brussels.status === 'missing_information' && brussels.missing);
// [ 'customer.vatStatus', 'customer.vatNumber' ]
```

## Associations

Une association peut être d’un côté ou de l’autre :

- si elle a une activité économique (prestations payantes, boutique, cotisation en échange d’un vrai service),
  elle est assujettie ;
- si elle ne reçoit que les cotisations de ses membres et des dons, elle ne l’est pas.

Posez la question à l’inscription, avec des mots simples : *« Votre association a-t-elle une activité soumise
à la TVA, même si elle n’en facture pas ? »* Oui correspond à `taxable`, non à `non_taxable`. Ce statut détermine aussi si la vente nécessite une
[facture électronique](../invoicing/routing.md).

```ts
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

export const association = toTaxCustomer(customer, {
  type: 'association',
  vatStatus: 'non_taxable',
});
```

## Où conserver les réponses

Stripe n’a pas de champ pour la forme juridique ni pour le statut au regard de la TVA. Conservez-les dans
votre base de données, ou dans les `metadata` du client Stripe, et passez-les à `toTaxCustomer`.
