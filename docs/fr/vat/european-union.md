---
title: Union européenne
description: L’autoliquidation pour les professionnels, et le guichet unique pour les particuliers.
---

# Union européenne

## Professionnels : autoliquidation

Un professionnel d’un autre État membre qui a un **numéro de TVA valide** doit la TVA dans son propre pays.
Vous n’en facturez pas, et votre facture doit porter la mention *Autoliquidation* et les deux numéros de TVA.

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: {
    type: 'company',
    address: { country: 'BE' },
    vatNumber: 'BE0123456749',
    vatNumberValidation: {
      status: 'valid',
      vatNumber: 'BE0123456749',
      checkedAt: '2026-12-29T09:00:00Z',
      source: 'vies',
    },
  },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'determined') {
  console.log(decision.treatment, decision.rate, decision.liableParty);
  // reverse_charge null customer
  console.log(decision.notices.map(({ code }) => code));
  // [ 'BOTH_VAT_NUMBERS_ON_INVOICE', 'EU_SERVICES_DECLARATION' ]
}
```

`EU_SERVICES_DECLARATION` vous rappelle la déclaration européenne de services, à faire chaque mois. La
bibliothèque ne la dépose pas.

### Sans numéro valide

Par défaut, la décision le demande. Avec `euBusinessWithoutVatNumber: 'charge_vat'`, le client est traité comme
un particulier, ce que le règlement 282/2011 permet pour les services électroniques. L’option n’a pas d’effet
sur `professional_service`.

## Particuliers {#consumers}

Le lieu d’imposition dépend de votre situation. C’est donc à vous de l’indiquer :

| Votre situation | `euConsumerSales` |
|---|---|
| Vous ne leur vendez jamais rien | Ne le renseignez pas. La décision le demandera si le cas se présente. |
| Vous êtes établi uniquement en France, avec 10 000 € ou moins de ventes de ce type, ventes à distance de biens comprises, cette année et l’année précédente, et vous n’avez pas opté pour l’imposition à destination | `{ taxedIn: 'france' }` |
| Vous dépassez le seuil, ou vous avez opté, et vous utilisez le guichet unique (OSS) | `{ taxedIn: 'customer_country', collectedThrough: 'union_oss' }` |
| Même situation, avec un numéro de TVA dans chaque pays | `{ taxedIn: 'customer_country', collectedThrough: 'local_registration' }` |

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
  seller: {
    country: 'FR',
    vatStatus: 'taxable',
    euConsumerSales: { taxedIn: 'customer_country', collectedThrough: 'union_oss' },
  },
  customer: { type: 'individual', address: { country: 'DE', postalCode: '10115' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

console.log(decision.status === 'determined' && [decision.rate, decision.jurisdiction]);
// [ 19, 'DE' ]
```

### Surveiller le seuil

`exceedsEuConsumerThreshold` applique la règle à vos propres totaux. La vente qui fait dépasser le seuil est
déjà taxée à destination, comme toutes les autres ventes du même jour.

```ts run
import { exceedsEuConsumerThreshold } from '@alk-innovations/billing-fr/tax';

console.log(exceedsEuConsumerThreshold({ previousYear: 420_000, currentYear: 999_000, sale: 1_900 }));
// true
```

Les montants sont en centimes, HT. Avec Stripe, la bibliothèque peut [additionner ces
totaux](../reporting/vat-returns.md#watch-the-eur-10-000-threshold) à partir de vos factures.

### Preuves de localisation {#evidence-of-location}

Conservez ce qui montre où habite un particulier : adresse de facturation, coordonnées bancaires, adresse IP.
Passez ces éléments dans `locationEvidence`. Si l’un d’eux contredit l’adresse et qu’aucun autre ne la confirme,
la décision est `manual_review`. L’adresse de facturation seule ne confirme rien : c’est l’adresse elle-même.

## Territoires particuliers

- Certains territoires sont hors du territoire de TVA de l’Union, comme les îles Canaries, Livigno ou
  Büsingen. Ils sont traités comme des territoires hors de l’Union européenne.
- Quelques régions ont leur propre taux, comme Madère. Leurs particuliers donnent `manual_review` quand ils
  sont taxés à destination.

Pour les repérer, le code postal est obligatoire en Autriche, en Finlande, en Allemagne, en Grèce, en Italie,
au Portugal et en Espagne.
