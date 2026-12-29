---
layout: page
sidebar: false
title: TVA française et facturation électronique pour Stripe Billing
titleTemplate: stripe-france
description: Bibliothèque TypeScript qui décide la TVA en France, à Monaco, outre-mer et en Europe, puis transforme les factures Stripe en factures électroniques exigées par la France.
---

<div class="landing vp-doc"><div>

<LandingHero />

## La bonne TVA, où que soit le client

Un client indique `FR` et le code postal de Pointe-à-Pitre : le taux est de 8,5 %, pas de 20 %. La
bibliothèque connaît les douze territoires d’outre-mer, Monaco, les autres États membres, et les
particuliers qui paient la TVA de leur propre pays.

<TerritoryTable />

Réponses de la bibliothèque pour un abonnement vendu le 1er septembre 2027 par une petite entreprise.
[Voir tous les cas](./guide/supported-scenarios.md).

## Stripe continue de faire son travail

Les abonnements, les paiements, les factures et les avoirs restent dans Stripe. Vous appelez la
bibliothèque là où Stripe s’arrête. D’abord, pour décider la TVA :

```ts
import { resolveTax } from '@alk-innovations/stripe-france/tax';

export const decision = resolveTax({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'FR', postalCode: '97110' } },
  serviceType: 'saas',
  transactionDate: new Date(),
});
// status: 'determined', rate: 8.5, ruleId: 'overseas-business', legalReferences: […]
```

Ensuite, pour corriger un abonnement, après avoir vu ce qui changerait :

```ts
const plan = await billing.subscriptions.plan('sub_123', decision);
if (plan.status === 'change') await billing.subscriptions.apply(plan);
```

Enfin, pour envoyer la facture électronique, une seule fois, même si la connexion est coupée :

```ts
const prepared = await billing.invoices.prepare('in_123', { decision });
if (prepared.status === 'ready') await billing.invoices.submit(prepared);
```

[Commencez par le démarrage rapide](./guide/quickstart.md), ou
[donnez la documentation à votre agent de code](./ai-integration/index.md).

## À savoir avant de la choisir

- **Version 0.x.** Les règles de TVA sont testées d’après les textes officiels. La connexion à la
  plateforme SUPER PDP suit l’API publiée, et n’a jamais été essayée avec un compte.
- **Pour les vendeurs de France métropolitaine** qui facturent la TVA et vendent des logiciels ou des
  services. Les autres reçoivent un refus explicite.
- **Ce n’est pas une plateforme agréée.** Il vous faut un contrat avec l’une d’elles pour envoyer des
  factures électroniques.
- **Ce n’est pas un conseil fiscal.** Chaque décision cite sa source, pour que votre expert-comptable
  puisse la vérifier.

[Lire toutes les limites](./guide/limitations.md).

</div></div>
