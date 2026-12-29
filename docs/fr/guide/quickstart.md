---
title: Démarrage rapide
description: Décider de la TVA d’une vente et l’appliquer à un abonnement Stripe, en cinq minutes.
---

# Démarrage rapide

Cette page décide de la TVA d’un client en Guadeloupe, puis l’applique à un abonnement Stripe. Utilisez une
clé du [mode test de Stripe](https://docs.stripe.com/test-mode).

## 1. Décider de la TVA

`resolveTax` est une fonction pure. Elle n’a besoin d’aucun compte et ne fait aucune requête.

```ts run
import { resolveTax } from '@alk-innovations/stripe-france/tax';

const decision = resolveTax({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'FR', postalCode: '97110' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'determined') {
  console.log(decision.treatment, decision.rate, decision.reasonCode);
  // taxable 8.5 OVERSEAS_RATE
}
```

L’adresse indique `FR`, mais le code postal est en Guadeloupe : le taux est de 8,5 %, pas de 20 %.

S’il manque quelque chose, la réponse dit quoi. Ce n’est jamais un 0 % silencieux.

```ts run
import { resolveTax } from '@alk-innovations/stripe-france/tax';

const decision = resolveTax({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'BE' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'missing_information') {
  console.log(decision.reasonCode, decision.missing);
  // VAT_NUMBER_REQUIRED [ 'customer.vatNumber' ]
}
```

## 2. Connecter Stripe

```ts
import Stripe from 'stripe';
import { StripeFrance } from '@alk-innovations/stripe-france';
import { ViesVatNumberValidator } from '@alk-innovations/stripe-france/tax';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '');

export const billing = new StripeFrance({
  stripe,
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'library', vatNumberValidator: new ViesVatNumberValidator() },
});
```

## 3. Créer un abonnement avec la bonne TVA

```ts
import { toTaxCustomer } from '@alk-innovations/stripe-france/stripe';

export async function subscribe(customerId: string, priceId: string) {
  const customer = await stripe.customers.retrieve(customerId, { expand: ['tax_ids'] });
  if (customer.deleted) throw new Error('This customer was deleted.');

  const decision = await billing.tax.resolve({
    customer: toTaxCustomer(customer, { type: 'company' }),
    serviceType: 'saas',
    transactionDate: new Date(),
  });
  if (decision.status !== 'determined') {
    // Ask the customer for what is missing, or have someone look at it.
    throw new Error(decision.message);
  }

  const taxRate = await billing.taxRates.ensure(decision, 'exclusive');
  return stripe.subscriptions.create({
    customer: customerId,
    items: [{ price: priceId }],
    default_tax_rates: [taxRate.id],
  });
}
```

`ensure` retrouve le Tax Rate dans Stripe, ou le crée une seule fois. `'exclusive'` signifie que vos prix
sont HT.

## Et ensuite

- [Corriger la TVA de vos abonnements existants](../stripe/subscriptions.md).
- [Quitter Stripe Tax](../stripe/migration.md), ou [le garder](../stripe/configuration.md#who-sets-the-vat)
  et n’ajouter que la facturation électronique.
- [Envoyer des factures électroniques](../invoicing/submission.md).
