---
title: Quitter Stripe Tax
description: Passer les abonnements de Stripe Tax aux Tax Rates, une étape à la fois.
---

# Quitter Stripe Tax

Rien ne vous y oblige. Gardez Stripe Tax si vous avez seulement besoin de factures électroniques, avec
[`managedBy: 'stripe_tax'`](./configuration.md#who-sets-the-vat).

Quittez-le si vous avez des clients à Monaco, en Guadeloupe, en Martinique ou à La Réunion : Stripe Tax ne
calcule pas leur taxe, et leurs factures n’ont pas de TVA.

## 1. Regarder, sans rien changer

```ts
import { toTaxCustomer } from '@alk-innovations/stripe-france/stripe';

export async function report() {
  const plans = billing.subscriptions.planAll(
    ({ customer }) => {
      if (typeof customer === 'string' || customer.deleted) throw new Error('No customer');
      return billing.tax.resolve({
        customer: toTaxCustomer(customer),
        serviceType: 'saas',
        transactionDate: new Date(),
      });
    },
    { replaceStripeTax: true },
  );
  for await (const plan of plans) {
    console.log(plan.subscriptionId, plan.status, plan.issues.map(({ code }) => code));
  }
}
```

Passez en revue les plans `blocked`. Il manque le plus souvent une forme juridique, un statut au regard
de la TVA ou un code postal.

## 2. Comparer quelques factures

Pour chaque type de client, comparez le taux de la décision avec la TVA de la dernière facture. Un écart
vient soit d’une erreur passée, soit d’une information manquante.

::: tip Factures passées
Si des factures passées étaient fausses, par exemple sans TVA pour un client en Guadeloupe, demandez à
votre expert-comptable comment les corriger. La bibliothèque n’y touche pas.
:::

## 3. Appliquer à un abonnement, puis aux autres

```ts
export async function migrate(subscriptionId: string) {
  const plan = await billing.subscriptions.plan(subscriptionId, decision, { replaceStripeTax: true });
  if (plan.status === 'change') await billing.subscriptions.apply(plan);
}
```

Cela désactive `automatic_tax` sur l’abonnement et fixe son Tax Rate, en une seule requête.

## 4. Ne plus activer Stripe Tax

Retirez `automatic_tax: { enabled: true }` de votre code et de vos liens de paiement, et fixez le taux
des [nouveaux abonnements](./checkout.md). Vérifiez ensuite que Stripe Tax n’est pas activé par défaut
dans le Dashboard Stripe.

## Revenir en arrière

Mettez `automatic_tax: { enabled: true }` et `default_tax_rates: ''` sur l’abonnement. Les Tax Rates
restent dans Stripe, sans être utilisés.
