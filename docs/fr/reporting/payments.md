---
title: Déclarer les paiements
description: Dire quand l’argent a été reçu, quand la TVA en dépend.
---

# Déclarer les paiements

En France, la TVA sur les prestations de services est due quand l’argent est **reçu**, sauf si vous avez
choisi de la payer dès la facturation (*option pour les débits*). L’administration a donc besoin de savoir
quand vous êtes payé.

L’[aiguillage](../invoicing/routing.md) dit comment le déclarer, dans `payments` :

| Valeur | Quand | Comment |
|---|---|---|
| `invoice_status` | La vente a une facture électronique | Statut « Encaissée » de cette facture |
| `daily_totals` | La vente est dans les totaux par jour | Totaux par jour et par taux de TVA |
| `none` | Pas de TVA française, ou TVA sur les débits | Rien à déclarer |

Si vous avez pris cette option, indiquez `vatDueOn: 'debit'` dans le vendeur. Interrogez votre
expert-comptable sur les acomptes : certains doivent quand même être déclarés.

## Déclarer les paiements d’une facture

`payments` lit les paiements et les remboursements dans Stripe. `reportPayment` en déclare un, une seule
fois.

```ts
export async function reportPayments(stripeId: string) {
  const { prepared, providerReference } = await invoices.load(stripeId);

  for (const payment of await billing.invoices.payments(stripeId)) {
    await billing.invoices.reportPayment(prepared, payment, providerReference);
  }
}
```

Appelez cette fonction sur `invoice_payment.paid`, `refund.created` et `refund.updated`. L’appeler deux
fois est sans conséquence.

Prenez le `prepared` que vous avez
[enregistré en envoyant la facture](../invoicing/submission.md#send). Si vous la préparez de nouveau, le client a
pu entrer dans l’annuaire entre-temps, et le paiement suivrait une autre voie que sa facture.

Quand un seul paiement Stripe règle plusieurs factures, Stripe ne dit pas laquelle concerne un remboursement.
`payments` le donne pour la facture payée en premier, et pour aucune autre.

## Quel jour retenir

La bibliothèque retient le jour où Stripe marque le paiement comme payé. Aucun texte officiel ne dit quel
jour compte pour une carte ou un prélèvement : ce pourrait aussi être celui du virement de Stripe.
Choisissez avec votre expert-comptable, puis n’en changez plus :

```ts
import type { StripePayment } from '@alk-innovations/billing-fr/invoicing';

export async function withPayoutDate(payment: StripePayment, payoutDate: string) {
  await billing.invoices.reportPayment(prepared, { ...payment, date: payoutDate }, providerReference);
}
```

Décidez avant la première déclaration. Un paiement déclaré à une date, puis à une autre, donne un
`conflict`.

## Paiements partiels

Un paiement est réparti entre les taux de TVA de la facture, en proportion de leurs montants. La loi demande cette
répartition sans donner la méthode : celle-ci est une hypothèse.

Les centimes tombent toujours juste : pour chaque paiement, et à chaque taux pour l’ensemble des paiements d’une facture.
C’est le rôle de `previousAmount`, que `payments` remplit.

Le remboursement d’un paiement entier rend les mêmes centimes à chaque taux. Si vous le déclarez vous-même, par exemple
après un litige perdu, passez `previousAmount: payment.previousAmount + payment.amount`. Les remboursements partiels sont
arrondis un par un, car un remboursement précédent peut encore échouer : ils peuvent différer du paiement d’un centime
à certains taux.

Une facture peut contenir un crédit à un autre taux, par exemple après un déménagement du client. Sa part
est alors négative.

## Remboursements et paiements échoués

- Un remboursement est un paiement négatif, avec le motif « Remboursement ».
- Un paiement qui échoue avant que l’argent soit reçu n’est pas déclaré.
- Un remboursement peut réussir, puis échouer des jours plus tard : Stripe envoie `refund.failed`. Si vous
  l’aviez déclaré, déclarez le montant opposé avec un identifiant à part, comme `re_123_failed`.
- Un prélèvement que la banque reprend plus tard, ou un litige perdu, est de l’argent rendu : déclarez-le
  vous-même, comme ci-dessous.

## L’argent que Stripe ne connaît pas {#money-stripe-does-not-know-about}

Un virement reçu ailleurs et jamais noté dans Stripe, le solde client, un litige : Stripe ne les liste pas parmi
les paiements de la facture. Une facture que vous avez marquée comme payée hors de Stripe y figure, au jour où vous
l’avez marquée. Déclarez-les avec un identifiant et une date qui ne changent jamais : un autre appel avec le même
identifiant et une autre date répond `conflict`, et ne déclare rien. Testez le `status` de la réponse.

```ts
import type { Stripe } from 'stripe';

export async function lostDispute(stripeId: string, dispute: Stripe.Dispute, lostOn: Date) {
  const { prepared, providerReference } = await invoices.load(stripeId);
  return billing.invoices.reportPayment(
    prepared,
    { id: dispute.id, date: lostOn, amount: -dispute.amount, reason: 'Impayé' },
    providerReference,
  );
}
```

## Corriger un paiement

Déclarez le montant opposé, puis le bon paiement. Chacun a besoin de son propre identifiant : un paiement
déclaré n’est jamais remplacé.

```ts
import type { StripePayment } from '@alk-innovations/billing-fr/invoicing';

export async function replacePayment(reported: StripePayment, right: StripePayment) {
  const cancellation = {
    id: `${reported.id}_cancelled`,
    date: reported.date,
    amount: -reported.amount,
    // Takes back the same cents at each rate.
    previousAmount: reported.previousAmount + reported.amount,
    reason: 'Annulation',
  };
  await billing.invoices.reportPayment(prepared, cancellation, providerReference);
  await billing.invoices.reportPayment(
    prepared,
    { ...right, id: `${right.id}_corrected` },
    providerReference,
  );
}
```

Si vous envoyez vous-même les totaux par jour, `reverseRecord` fait la première étape.
