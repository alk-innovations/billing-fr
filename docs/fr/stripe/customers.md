---
title: Clients
description: Passer d’un client Stripe au client d’une décision de TVA.
---

# Clients

Stripe connaît l’adresse de facturation et les numéros fiscaux d’un client. Il ne connaît ni sa forme
juridique, ni son statut au regard de la TVA. `toTaxCustomer` réunit les deux.

```ts
import { toTaxCustomer } from '@alk-innovations/stripe-france/stripe';

export async function decideFor(customerId: string) {
  const customer = await stripe.customers.retrieve(customerId, { expand: ['tax_ids'] });
  if (customer.deleted) throw new Error('This customer was deleted.');

  return billing.tax.resolve({
    customer: toTaxCustomer(customer, {
      type: 'association',
      vatStatus: 'non_taxable',
    }),
    serviceType: 'saas',
    transactionDate: new Date(),
  });
}
```

Demandez à Stripe de développer `tax_ids` (`expand`). Sans ces numéros, la fonction lève
`STRIPE_OBJECT_NOT_EXPANDED` : elle ne pourrait pas distinguer un client sans numéro de TVA d’un client
dont les numéros n’ont pas été chargés.

Quand un client a plusieurs numéros de TVA, celui que vous avez vérifié passe en premier, puis celui de
son pays.

Pour accepter la vérification faite par Stripe d’un numéro de TVA européen, ajoutez
`useStripeVerification: true`. Voir [les numéros de TVA](../vat/vat-numbers.md#let-stripe-check).

## L’adresse

Recueillez le pays et le code postal avant le premier paiement. Dans Checkout, utilisez
`billing_address_collection: 'required'`.

L’adresse du client Stripe doit être celle où l’entreprise est établie, ou celle où le particulier habite. L’adresse de la carte peut
être différente : servez-vous-en comme
[élément de preuve](../vat/european-union.md#evidence-of-location), pas comme adresse.

## Quand un client change

Un changement d’adresse ou de numéro de TVA peut changer la TVA. Rien ne se fait tout seul : écoutez les
événements, refaites la décision, puis choisissez.

```ts
import { mayAffectTax, type StripeEventReference } from '@alk-innovations/stripe-france/webhooks';

/** Handler of `customer.updated` and `customer.tax_id.*`. */
export async function onCustomerChanged(event: StripeEventReference) {
  if (!mayAffectTax(event) || !event.customerId) return;
  const decision = await decideFor(event.customerId);
  for await (const { id } of stripe.subscriptions.list({ customer: event.customerId })) {
    const plan = await billing.subscriptions.plan(id, decision);
    // Show it to someone, or apply it if that is your rule.
    if (plan.status !== 'up_to_date') await reviews.add(plan);
  }
}
```

Une décision de TVA vaut pour la date que vous donnez. Les factures déjà envoyées gardent leur TVA.

## `tax_exempt`

Laissez `tax_exempt` à `none`. Avec `exempt` ou `reverse`, Stripe ne facture aucune taxe, quel que soit
le Tax Rate. Un plan est bloqué avec `CUSTOMER_TAX_EXEMPT` quand la TVA est due et que ce champ empêche
de la facturer.
