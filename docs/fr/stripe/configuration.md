---
title: Configuration
description: Tout configurer une seule fois avec StripeFrance, et choisir qui fixe la TVA.
---

# Configuration

`StripeFrance` contient la configuration et relie les différentes parties. Sa création n’envoie aucune
requête.

```ts
import Stripe from 'stripe';
import { StripeFrance } from '@alk-innovations/stripe-france';
import { PostgresSubmissionStore, PostgresWebhookInbox } from '@alk-innovations/stripe-france/postgres';
import { SuperPdpProvider } from '@alk-innovations/stripe-france/superpdp';
import { ViesVatNumberValidator } from '@alk-innovations/stripe-france/tax';

const { STRIPE_SECRET_KEY = '', STRIPE_WEBHOOK_SECRET = '' } = process.env;
const { SUPERPDP_CLIENT_ID = '', SUPERPDP_CLIENT_SECRET = '' } = process.env;

export const billing = new StripeFrance({
  stripe: new Stripe(STRIPE_SECRET_KEY),

  // What the VAT depends on.
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'library', vatNumberValidator: new ViesVatNumberValidator() },

  // Only for electronic invoicing and e-reporting.
  invoicing: {
    companySize: 'small',
    seller: {
      name: 'Exemple SaaS SAS',
      siren: '100000009',
      vatNumber: 'FR88100000009',
      address: { line1: '1 rue de l’Exemple', postalCode: '75001', city: 'Paris', country: 'FR' },
      electronicAddress: { scheme: '0225', value: '100000009' },
      vatDueOn: 'receipt',
      legalInformation: 'SAS au capital de 1 000 EUR – RCS Paris 100 000 009',
      terms: {
        latePayment: 'Pénalités de retard : trois fois le taux d’intérêt légal, dès l’échéance.',
        earlyPayment: 'Pas d’escompte pour paiement anticipé.',
      },
    },
    provider: new SuperPdpProvider({
      clientId: SUPERPDP_CLIENT_ID,
      clientSecret: SUPERPDP_CLIENT_SECRET,
      environment: 'sandbox',
    }),
    store: new PostgresSubmissionStore({ client: pool }),
  },

  // Only for webhooks.
  webhooks: {
    secret: STRIPE_WEBHOOK_SECRET,
    expectedMode: 'test',
    inbox: new PostgresWebhookInbox({ client: pool }),
  },
});
```

La bibliothèque ne lit jamais les variables d’environnement : c’est votre code qui le fait.

| Propriété | Rôle | Nécessite |
|---|---|---|
| `billing.tax` | Décide la TVA | |
| `billing.taxRates` | Trouve et crée les Tax Rates | |
| `billing.subscriptions` | Contrôle et modifie les abonnements | |
| `billing.invoices` | Factures électroniques et e-reporting | `invoicing` |
| `billing.webhooks` | Reçoit et traite les événements | `webhooks` |

Utiliser une partie qui n’a pas été configurée lève `INVALID_CONFIGURATION`, avec le nom de l’option
manquante.

## Qui fixe la TVA {#who-sets-the-vat}

`tax.managedBy` est obligatoire. Un abonnement doit avoir un seul système de TVA, jamais deux.

| Valeur | Qui décide | Qui écrit | Quand l’utiliser |
|---|---|---|---|
| `library` | Cette bibliothèque | Cette bibliothèque, avec des Tax Rates | Vous vendez à Monaco ou en outre-mer, ou vous voulez des décisions expliquées |
| `stripe_tax` | Stripe Tax | Stripe | Vous ajoutez seulement la facturation électronique |
| `external` | Votre `decider` | Cette bibliothèque, avec des Tax Rates | Vous utilisez un autre moteur de TVA |

Avec `stripe_tax`, l’accès à `billing.taxRates` et à `billing.subscriptions` lève
`INCOMPATIBLE_TAX_CONFIGURATION`. `billing.tax` fonctionne toujours, pour aiguiller les factures et pour
comparer.

Pour vos propres requêtes Stripe, `assertOneTaxSystem` refuse les paramètres qui mélangent les deux :

```ts
import { assertOneTaxSystem } from '@alk-innovations/stripe-france/stripe';

export const session = await stripe.checkout.sessions.create(
  assertOneTaxSystem({
    mode: 'subscription',
    line_items: [{ price: 'price_123', quantity: 1 }],
    subscription_data: { default_tax_rates: ['txr_123'] },
    success_url: 'https://example.com/done',
  }),
);
```

## Comptes connectés

Passez `stripeAccount` pour travailler sur un compte connecté. Créez une instance par compte.

## Versions de Stripe

| | Version |
|---|---|
| SDK Stripe | 18 à 23, testé aux deux extrémités |
| Version de l’API dans les tests | `2026-12-16.endive` |

La bibliothèque utilise la version de l’API de votre client Stripe. Les versions antérieures à
`2025-03-31.basil` décrivent autrement les taxes des factures et ne sont pas prises en charge : le SDK
Stripe 18 est le premier à suivre le format actuel.
