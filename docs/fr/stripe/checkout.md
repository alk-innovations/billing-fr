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
import { assertOneTaxSystem, toTaxCustomer } from '@alk-innovations/stripe-france/stripe';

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

## Checkout, pour un client inconnu

Quand l’adresse n’est connue qu’à la fin, faites commencer l’abonnement par une période d’essai, ou
fixez la TVA avant le premier renouvellement :

1. créez la session avec `billing_address_collection: 'required'` et `tax_id_collection` ;
2. à la réception de `checkout.session.completed`, décidez la TVA avec l’adresse recueillie ;
3. [préparez puis appliquez](./subscriptions.md) le changement.

Sans période d’essai, la première facture est payée **avant** que vous connaissiez la TVA. Mieux vaut
demander l’adresse d’abord. L’option `dynamic_tax_rates` de Checkout choisit un taux selon le pays, mais
ne prend pas en charge tous les territoires. Elle ne distingue pas non plus une entreprise d’un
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
