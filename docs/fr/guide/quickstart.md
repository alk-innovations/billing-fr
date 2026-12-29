---
title: Démarrage rapide
description: Décider de la TVA d’une vente et l’appliquer à un abonnement Stripe, en cinq minutes.
---

# Démarrage rapide

Cette page décide de la TVA d’un client en Guadeloupe, puis l’applique à un abonnement Stripe. Utilisez une
clé du [mode test de Stripe](https://docs.stripe.com/test-mode).

## 1. Décider de la TVA

`resolveVat` est une fonction pure. Elle n’a besoin d’aucun compte et ne fait aucune requête.

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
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
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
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

Installez le SDK Stripe avec `npm install stripe`. Configurez ensuite l’ensemble une seule fois.

```ts
import Stripe from 'stripe';
import { BillingFR } from '@alk-innovations/billing-fr';
import { ViesVatNumberValidator } from '@alk-innovations/billing-fr/tax';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '');

export const billing = new BillingFR({
  stripe,
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'library', vatNumberValidator: new ViesVatNumberValidator() },
});
```

## 3. Créer un abonnement avec la bonne TVA

```ts
export async function subscribe(customerId: string, priceId: string) {
  const decision = await billing.tax.resolve({
    customer: await billing.customer(customerId, { type: 'company' }),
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
