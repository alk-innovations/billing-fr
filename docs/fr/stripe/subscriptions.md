---
title: Abonnements existants
description: Contrôler la TVA des abonnements en cours, et la changer sans toucher au reste.
---

# Abonnements existants

Les abonnements restent où ils sont. La bibliothèque compare chacun d’eux à une décision de TVA, montre
ce qui changerait, et n’écrit que si vous le demandez.

## Préparer, puis appliquer

```ts
export async function correct(subscriptionId: string) {
  const plan = await billing.subscriptions.plan(subscriptionId, decision);

  switch (plan.status) {
    case 'up_to_date':
      return;
    case 'blocked':
      for (const { code, message, remediation } of plan.issues) {
        console.warn(code, message, remediation);
      }
      return;
    case 'change':
      console.log(plan.current.percentages, '->', plan.decision.status);
      await billing.subscriptions.apply(plan);
  }
}
```

`plan` ne fait que lire. `apply` vérifie que l’abonnement n’a pas changé entre-temps, et lève
`TAX_PLAN_STALE` si c’est le cas.

## Ce que `apply` change

- Les prochaines factures utilisent le nouveau taux.
- **Les factures existantes gardent le leur**, brouillons compris. Un brouillon [peut encore changer](./renewals.md).
  Pour corriger une facture passée, émettez un avoir et une nouvelle facture.
- Aucun prorata n’est créé. Le prix, la quantité, les remises, la période d’essai et la date de
  facturation ne changent pas.

## Ce qui bloque un plan

| Problème | Pourquoi | Que faire |
|---|---|---|
| `TAX_NOT_DETERMINED` | Il manque des informations pour décider | Complétez-les |
| `STRIPE_TAX_ENABLED` | Stripe Tax est activé | [Migrez](./migration.md) avec `replaceStripeTax: true` |
| `CUSTOMER_TAX_EXEMPT` | `tax_exempt` empêche toute TVA | Mettez-le à `none` |
| `ITEM_TAX_RATES_WOULD_BE_REPLACED` | Un élément de l’abonnement a son propre taux | Vérifiez pourquoi, puis passez `replaceItemTaxRates: true` |
| `PRICE_TAX_BEHAVIOR_UNKNOWN` | Rien ne dit si les prix sont HT ou TTC | Passez `taxBehavior` |
| `PRICE_TAX_BEHAVIOR_CONFLICT` | Le prix, le taux en place et `taxBehavior` se contredisent | Regardez une facture passée, puis choisissez entre le prix et le taux avec `taxBehavior` |
| `PRICE_TAX_BEHAVIOR_MIXED` | Certains prix sont TTC, d’autres HT | Passez à des prix du même type |
| `SUBSCRIPTION_HAS_SCHEDULE` | Un calendrier (`schedule`) écraserait le changement | Modifiez les phases du calendrier |
| `SUBSCRIPTION_INCOMPLETE`, `SUBSCRIPTION_ENDED` | Stripe refuse les modifications, ou il n’y a rien à faire | Attendez, ou ignorez |

Ne passez pas `taxBehavior` tant que rien ne le demande. Il répond à une question ouverte, et ne l’emporte
jamais sur un prix : un taux ajouté à un prix TTC facturerait la TVA deux fois.

## Contrôler tous les abonnements {#review-every-subscription}

`planAll` les lit tous, l’un après l’autre, et n’écrit rien. Utilisez-le avant une migration, ou après
un changement de règles.

```ts
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

export async function review() {
  const plans = billing.subscriptions.planAll(async ({ customer }) => {
    if (typeof customer === 'string' || customer.deleted) throw new Error('No customer');
    return billing.tax.resolve({
      // Legal form and VAT status, from your own database.
      customer: toTaxCustomer(customer, await facts.of(customer.id)),
      serviceType: 'saas',
      transactionDate: new Date(),
    });
  });
  for await (const plan of plans) {
    if (plan.status !== 'up_to_date') console.log(plan.subscriptionId, plan.status, plan.issues);
  }
}
```

## Remises, proratas et changements d’offre

Stripe les calcule, et applique le taux de l’abonnement après la remise. La bibliothèque lit le résultat
sur la facture, ligne par ligne. Quand un abonnement change, ne refaites la décision que si le client ou
le service a changé.
