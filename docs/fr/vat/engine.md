---
title: Décisions de TVA
description: Ce dont resolveVat a besoin, ce que la fonction renvoie, et que faire de chaque réponse.
---

# Décisions de TVA

`resolveVat` décide comment une vente est taxée. C’est une fonction pure : pas de requête, pas d’horloge, pas
de valeur par défaut cachée.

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

## Les données d’entrée

| Champ | Signification |
|---|---|
| `seller` | Votre propre situation. Voir les [options du vendeur](#seller-options). |
| `customer.address` | Pays et code postal. Pour un professionnel, l’établissement qui utilise le service. |
| `customer.type`, `customer.vatStatus` | Voir [les clients](./customers.md). |
| `customer.vatNumber`, `customer.vatNumberValidation` | Voir [les numéros de TVA](./vat-numbers.md). |
| `serviceType` | `saas` pour un service automatisé, `professional_service` pour un travail fait par des personnes. |
| `transactionDate` | La date d’exigibilité de la TVA. Elle détermine les règles et les taux. La date de la facture donne la même réponse, sauf si une règle a changé entre les deux. |

## Les quatre réponses

Testez d’abord `status`. Seul `determined` donne un taux. `reasonCode` dit pourquoi, avec un
[code stable](../reference/errors.md#decisions).

| Statut | Signification | Que faire |
|---|---|---|
| `determined` | Le traitement est connu. | Utilisez `treatment` et `rate`. |
| `missing_information` | Un fait est manquant, invalide ou contradictoire. | Demandez les champs listés dans `missing`, puis refaites la décision. |
| `manual_review` | Les faits sont complets, mais il faut quand même une personne. | Montrez `message` à quelqu’un. |
| `unsupported` | La bibliothèque n’a pas de règle pour ce cas. | Ne facturez pas sur cette base. |

::: danger Pas de taux ne veut pas dire 0 %
Quand aucune TVA n’est facturée, `rate` vaut `null` et `treatment` dit pourquoi : `reverse_charge` ou
`outside_scope`. Ne remplacez jamais une décision manquante par 0.
:::

## Ce qu’une décision explique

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

- `invoiceMentions` contient les mentions à porter sur la facture. `basis` indique si la formulation est
  obligatoire (`required`), recommandée (`recommended`) ou seulement proposée (`suggested`).
- `evidence` liste les faits utilisés, sans nom ni adresse.
- `notices` contient ce qu’il reste à faire en plus de facturer, comme la déclaration européenne de services.

## Afficher un prix {#show-a-price}

`priceAmounts` donne ce que paie le client, pour une page de prix ou un récapitulatif avant le paiement. Les
montants sont en centimes : `2000` vaut 20 €.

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

## Conserver la décision

Conservez la décision entière avec la facture. C’est du JSON simple, et vous pourrez expliquer dans trois ans
pourquoi tel taux a été appliqué.

## Options du vendeur {#seller-options}

| Option | Quand vous en avez besoin |
|---|---|
| `euConsumerSales` | Vous vendez à des particuliers d’autres États membres. Voir [Union européenne](./european-union.md). |
| `euBusinessWithoutVatNumber` | Que faire d’un professionnel européen sans numéro valide : `ask` (par défaut) ou `charge_vat`. |
| `euVatNumberCheckUnavailable` | Que faire quand VIES ne peut pas vérifier un numéro européen : `ask` (par défaut) ou `reverse_charge`. Voir [les numéros de TVA](./vat-numbers.md#accept-unchecked). |
| `overseasConsumerRate` | Taux pour les particuliers de Guadeloupe, de Martinique et de La Réunion jusqu’à fin 2026. Voir [outre-mer](./overseas.md). |

## Avec la vérification des numéros de TVA

`TaxResolver` fait la même chose, et n’appelle un service de vérification que si la décision en dépend.

```ts
import { TaxResolver, ViesVatNumberValidator } from '@alk-innovations/billing-fr/tax';

export const resolver = new TaxResolver({
  seller: { country: 'FR', vatStatus: 'taxable' },
  vatNumberValidator: new ViesVatNumberValidator(),
});
```
