---
title: Renouvellements et factures ponctuelles
description: Refaire la décision de TVA avant que Stripe émette une facture, et donner un taux à une facture sans abonnement.
---

# Renouvellements et factures ponctuelles

Un abonnement garde son taux de TVA tant que personne ne le change. Mais un client peut déménager ou obtenir un
numéro de TVA, et un taux peut changer. Stripe Tax refait le calcul à chaque facture. Pour obtenir la même
chose, regardez le renouvellement **avant** son émission.

## Avant chaque renouvellement

Stripe crée la facture d’un renouvellement en **brouillon**, envoie `invoice.created`, et l’émet environ une
heure plus tard. Pendant cette heure, sa TVA peut encore changer. Refaites la décision avec le client tel qu’il
est maintenant, pour le jour indiqué par `automatically_finalizes_at` car un taux peut changer à minuit, puis :

```ts
import type { TaxDecision } from '@alk-innovations/billing-fr/tax';

export async function reviewRenewal(invoiceId: string, decision: TaxDecision) {
  const { status, billing_reason: reason } = await stripe.invoices.retrieve(invoiceId);
  // Other drafts belong to whoever made them.
  if (status !== 'draft' || reason !== 'subscription_cycle') return;
  const plan = await billing.draftInvoices.plan(invoiceId, decision);
  // Not moved to Billing FR yet.
  if (plan.current.managedBy === 'stripe_tax') return;
  if (plan.status === 'change') await billing.draftInvoices.apply(plan);
  if (plan.status === 'blocked') {
    // Stripe does not issue it anymore. Turn auto_advance back on once the VAT is right.
    await stripe.invoices.update(invoiceId, { auto_advance: false });
    console.warn(invoiceId, plan.issues.map(({ code }) => code));
  }
}
```

`plan` ne fait que lire. `apply` fixe le taux de la facture, après avoir vérifié que c’est toujours le même
brouillon. L’abonnement garde son propre taux : [changez-le aussi](./subscriptions.md), sinon le prochain
renouvellement repartira de l’ancien.

Le crédit d’un passage à une offre moins chère n’est pas modifié. Stripe garde la TVA de la vente remboursée :
un client facturé à 20 % à Paris récupère 20 %, même après avoir déménagé en Guadeloupe. Le reste de la facture
prend le nouveau taux, et `billing.invoices.prepare` accepte les deux sur une même facture électronique.

L’[application complète](../integrations/workers.md) le fait, et laisse de côté les abonnements encore gérés par
Stripe Tax. Si la TVA ne peut pas être décidée dans l’heure, par exemple parce que VIES est en panne, la facture
part avec le taux de l’abonnement. Stripe permet d’allonger ce délai jusqu’à 72 heures, dans les réglages des
factures.

::: warning Pas de brouillon pour ces factures
La première facture d’un abonnement, celle d’un changement d’offre facturé tout de suite et celle d’un
abonnement en pause qui reprend sont émises immédiatement. Le taux doit déjà être bon sur l’abonnement.
:::

## Une facture sans abonnement {#an-invoice-without-a-subscription}

Elle commence sans aucun taux de TVA, même si le client a un abonnement. Donnez-lui-en un à la création :

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function invoiceOnce(customer: string, amount: number, today: DeterminedTaxDecision) {
  const taxRate = await billing.taxRates.ensure(today, 'exclusive');
  const invoice = await stripe.invoices.create({ customer, default_tax_rates: [taxRate.id] });
  const line = { customer, amount, currency: 'eur', description: 'Formation' };
  await stripe.invoiceItems.create({ ...line, invoice: invoice.id ?? '' });
  return invoice.id;
}
```

Pour un brouillon créé ailleurs, par exemple dans le Dashboard Stripe, utilisez `billing.draftInvoices.plan`
comme ci-dessus. Quand Stripe n’a encore calculé aucune taxe, passez `taxBehavior` : rien sur la facture ne dit
si les prix contiennent la TVA.

## Ce qui bloque un plan

| Problème | Pourquoi | Que faire |
|---|---|---|
| `TAX_NOT_DETERMINED` | La décision a besoin d’autres informations | Retenir la facture, et les compléter |
| `INVOICE_NOT_DRAFT` | Elle a été émise avec une autre TVA | Émettre un avoir et une nouvelle facture |
| `STRIPE_TAX_ENABLED` | Stripe Tax est activé | [Le remplacer](./migration.md), ou passer `replaceStripeTax: true` |
| `CUSTOMER_TAX_EXEMPT` | `tax_exempt` empêche toute TVA | Le mettre à `none` |
| `LINE_TAX_RATES_WOULD_BE_REPLACED` | Une ligne a son propre taux | Vérifier pourquoi, puis passer `replaceLineTaxRates: true` |
| `CREDIT_AT_ANOTHER_RATE` | Un crédit prendrait le nouveau taux, car Stripe Tax a calculé la vente d’origine, ou aucune TVA n’a été facturée | Fixer vous-même le taux de chaque ligne |
| `PRICE_TAX_BEHAVIOR_UNKNOWN` | Rien ne dit si certains prix contiennent la TVA | Passer `taxBehavior` |
| `PRICE_TAX_BEHAVIOR_CONFLICT` | `taxBehavior` dit le contraire des lignes | Ne pas le passer |
| `PRICE_TAX_BEHAVIOR_MIXED` | Certains prix contiennent la TVA, d’autres non | Fixer vous-même le taux de chaque ligne |
