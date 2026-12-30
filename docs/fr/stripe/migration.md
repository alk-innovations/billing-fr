---
title: Remplacer Stripe Tax
description: Ce qui remplace chaque partie de Stripe Tax, et comment passer vos abonnements une étape à la fois.
---

# Remplacer Stripe Tax

Pour vendre en France et dans l’Union européenne, vous n’avez pas besoin de Stripe Tax. La bibliothèque décide
la TVA des clients en France, dans chaque territoire français, à Monaco et dans l’Union européenne, et dit
quand une vente à l’étranger se fait sans TVA française. Stripe Tax ne facture **aucune TVA** aux clients de
Monaco, de Guadeloupe, de Martinique et de La Réunion, alors qu’elle est due.

| Stripe Tax | Avec la bibliothèque |
|---|---|
| Trouve le taux d’après l’adresse | [`billing.tax.resolve`](../vat/engine.md), avec la raison et le texte officiel |
| Affiche la TVA avant le paiement | [`priceAmounts`](../vat/engine.md#show-a-price), ou un aperçu de Stripe |
| Calcule dans Checkout | [Votre formulaire, ou une mise à jour de la session](./checkout.md) |
| Refait le calcul à chaque facture | [`billing.draftInvoices`](./renewals.md), quand Stripe crée le brouillon |
| Applique l’autoliquidation | Pareil, et seulement avec un [numéro de TVA vérifié](../vat/vat-numbers.md) |
| Taxe les factures sans abonnement | [`billing.taxRates.ensure`](./renewals.md#an-invoice-without-a-subscription) |
| Payment Links | Impossible : Stripe n’y accepte aucun taux. Utilisez [une page à vous](./checkout.md) qui ouvre Checkout |
| Surveille le seuil de 10 000 € | [`euConsumerTurnover`](../reporting/vat-returns.md#watch-the-eur-10-000-threshold), à partir de vos factures. C’est vous qui lancez la vérification |
| Rapports pour vos déclarations de TVA | [`billing.vatReturn`](../reporting/vat-returns.md), par ligne de la déclaration française et par pays du guichet unique |

Vous pouvez aussi garder Stripe Tax et n’ajouter que la facturation électronique, avec
[`managedBy: 'stripe_tax'`](./configuration.md#who-sets-the-vat). Les taxes hors de l’Union européenne ne sont
[pas couvertes](../guide/limitations.md).

## 1. Regarder, sans rien changer

```ts
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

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

::: warning Offre moins chère avant le prochain renouvellement
Stripe oublie le taux que Stripe Tax a utilisé. Si le client prend une offre moins chère avant le prochain
renouvellement, le crédit pour le temps non utilisé prend le **nouveau** taux. Un client de Guadeloupe facturé sans
TVA serait crédité de 8,5 %. Migrez ces clients juste après un renouvellement, ou vérifiez ce crédit vous-même.
:::

## 4. Ne plus activer Stripe Tax

Retirez `automatic_tax: { enabled: true }` de votre code, fixez le taux des
[nouveaux abonnements](./checkout.md) et remplacez vos Payment Links. Vérifiez ensuite que Stripe Tax n’est pas
activé par défaut dans le Dashboard Stripe.

Stripe facture Stripe Tax pour chaque transaction dans un pays où vous êtes enregistré, même quand la taxe est
de zéro. Quand plus aucun abonnement ne l’utilise, vous pouvez retirer vos enregistrements dans le Dashboard.

## 5. Garder la bonne TVA

Traitez `invoice.created` pour [refaire la décision avant chaque renouvellement](./renewals.md), et
`customer.updated` pour [contrôler les abonnements](./subscriptions.md) d’un client qui a déménagé.

## Revenir en arrière

Mettez `automatic_tax: { enabled: true }` et `default_tax_rates: ''` sur l’abonnement. Les Tax Rates
restent dans Stripe, sans être utilisés.
