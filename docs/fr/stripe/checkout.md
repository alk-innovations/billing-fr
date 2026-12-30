---
title: Checkout et nouveaux abonnements
description: Facturer la bonne TVA dès le premier paiement, avec Checkout ou avec l’API.
---

# Checkout et nouveaux abonnements

Le taux de TVA doit être connu à la création de l’abonnement. Il faut donc commencer par l’adresse.

## Checkout, pour un client que vous connaissez déjà

Demandez l’adresse dans votre propre formulaire, enregistrez-la sur le client Stripe, prenez la
décision de TVA, puis ouvrez Checkout.

```ts
import { assertOneTaxSystem, toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

export async function openCheckout(customerId: string, priceId: string) {
  const customer = await stripe.customers.retrieve(customerId, { expand: ['tax_ids'] });
  if (customer.deleted) throw new Error('This customer was deleted.');
  const decision = await billing.tax.resolve({
    customer: toTaxCustomer(customer, { type: 'company' }),
    serviceType: 'saas',
    transactionDate: new Date(),
  });
  if (decision.status !== 'determined') return { status: 'ask', decision } as const;

  const taxRate = await billing.taxRates.ensure(decision, 'exclusive');
  const session = await stripe.checkout.sessions.create(
    assertOneTaxSystem({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      subscription_data: { default_tax_rates: [taxRate.id], trial_period_days: 14 },
      success_url: 'https://example.com/done',
    }),
  );
  return { status: 'open', url: session.url } as const;
}
```

::: warning Ne laissez pas Checkout changer l’adresse
La TVA a été décidée pour l’adresse que vous aviez. Ne passez pas
`customer_update: { address: 'auto' }`, ou alors refaites la décision à la fin de la session.
:::

## Checkout dans votre page

Avec Elements, Stripe laisse votre serveur changer le taux pendant que le client saisit son adresse. Créez la
session avec `ui_mode: 'elements'`, envoyez l’adresse et le numéro de TVA à votre serveur quand ils changent,
prenez la décision, puis :

```ts
import type { TaxDecision } from '@alk-innovations/billing-fr/tax';

export async function updateSessionVat(sessionId: string, forThisAddress: TaxDecision) {
  if (forThisAddress.status !== 'determined') return { status: 'ask', forThisAddress } as const;
  const { id: taxRate } = await billing.taxRates.ensure(forThisAddress, 'exclusive');
  // Every line, not only the first page: Stripe removes the ones that are left out.
  const items = [];
  for await (const { id, quantity } of stripe.checkout.sessions.listLineItems(sessionId)) {
    items.push({ id, quantity: quantity ?? 1, tax_rates: [taxRate] });
  }
  const session = await stripe.checkout.sessions.update(sessionId, { line_items: items });
  return { status: 'updated', total: session.amount_total } as const;
}
```

Le taux est alors sur les lignes. À la réception de `checkout.session.completed`, refaites la décision avec
l’adresse vraiment donnée, et [contrôlez l’abonnement](./subscriptions.md).

La page complète de Checkout, hébergée par Stripe ou intégrée, ne le permet pas. Les Payment Links n’acceptent
aucun taux. Dans les deux cas, demandez d’abord le pays, le code postal et le numéro de TVA sur une page à vous.

## Quand l’adresse arrive en dernier

Faites commencer l’abonnement par une période d’essai. Créez la session avec
`billing_address_collection: 'required'` et `tax_id_collection`, prenez la décision à la réception de
`checkout.session.completed`, puis [préparez et appliquez](./subscriptions.md) le changement avant le premier
paiement. Sans période d’essai, la première facture est payée **avant** que vous connaissiez la TVA.

N’utilisez pas `dynamic_tax_rates` : Stripe l’abandonne, et cette option ne distingue pas une entreprise d’un
particulier.

## Avec l’API

Passez le taux dans `default_tax_rates`, comme dans le [démarrage rapide](../guide/quickstart.md).
Toutes les factures de l’abonnement l’utilisent : renouvellements, proratas et lignes ponctuelles.

## Périodes d’essai

Une période d’essai crée une facture de 0 €. Il n’y a rien à envoyer à une plateforme : la conversion
répond `NOTHING_INVOICED`. Refaites la décision de TVA à la fin de l’essai, puisque la première vraie
vente a lieu à cette date.

## Prix HT ou TTC

Renseignez `tax_behavior` sur vos prix, et reprenez la même valeur pour le taux :

| Votre prix | `tax_behavior` | Taux |
|---|---|---|
| 20 € HT | `exclusive` | `ensure(decision, 'exclusive')` |
| 24 € TTC | `inclusive` | `ensure(decision, 'inclusive')` |

Avec des prix TTC, le client paie toujours le même montant, et ce qui vous reste dépend du taux.
