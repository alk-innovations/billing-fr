---
title: Règles dans le temps
description: Comment les décisions restent les mêmes pour les ventes passées quand la loi change.
---

# Règles dans le temps

Chaque règle et chaque taux a une période. C’est la date de la vente qui les détermine : une vente de 2024 est
toujours traitée avec les règles de 2024, quelle que soit la version de la bibliothèque.

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const sale = (transactionDate: string) =>
  resolveVat({
    seller: { country: 'FR', vatStatus: 'taxable' },
    customer: { type: 'individual', address: { country: 'GP' } },
    serviceType: 'saas',
    transactionDate,
  });

for (const date of ['2026-12-31', '2027-01-01']) {
  const decision = sale(date);
  console.log(decision.status === 'determined' && decision.ruleId);
}
// overseas-consumer-local-rate
// overseas-consumer
```

## 1er janvier 2027

Les règles françaises de TVA passent du code général des impôts (CGI) au code des impositions sur les biens et
services (CIBS). La plupart gardent le même contenu. La bibliothèque cite le texte en vigueur à la date de la
vente.

Une règle change pour les éditeurs de logiciels : les particuliers de Guadeloupe, de Martinique et de La Réunion
sont taxés uniquement au taux local.

Les règles de la facturation électronique restent dans le CGI pour l’instant.

## Limites

- Pour la France hexagonale, la Corse, Monaco et les entreprises des départements d’outre-mer, les règles commencent
  au 1er janvier 2014. Toutes les autres commencent au 1er juillet 2021. Avant, la réponse est `unsupported`, avec `DATE_NOT_SUPPORTED`.
- `rulesVersion` identifie le jeu de règles qui a servi à décider. Conservez-le avec la décision.

## Quand une règle change

Une règle n’est jamais modifiée : elle prend fin, et une nouvelle commence. Chaque changement est relu, testé,
et listé dans les notes de version avec sa source. Voir
[la maintenance des règles](../project/tax-rules.md).

Vos propres données ne changent pas toutes seules. Après une mise à jour qui concerne des clients actuels,
[passez vos abonnements en revue](../stripe/subscriptions.md#review-every-subscription) avec une simulation.
