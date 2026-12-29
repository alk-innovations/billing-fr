---
title: Configuration
description: Configure everything once with StripeFrance, and choose who sets the VAT.
---

# Configuration

`StripeFrance` holds the configuration and connects the parts. Creating it makes no request.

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

The library never reads the environment: your code does.

| Property | Role | Needs |
|---|---|---|
| `billing.tax` | Decides the VAT | |
| `billing.taxRates` | Finds and creates tax rates | |
| `billing.subscriptions` | Reviews and changes subscriptions | |
| `billing.invoices` | Electronic invoices and e-reporting | `invoicing` |
| `billing.webhooks` | Receives and processes events | `webhooks` |

Using a part that was not configured throws `INVALID_CONFIGURATION`, with the name of the missing
option.

## Who sets the VAT

`tax.managedBy` is mandatory. A subscription must have one tax system, never two.

| Value | Who decides | Who writes | Use it when |
|---|---|---|---|
| `library` | This library | This library, with tax rates | You sell in Monaco or overseas, or want explained decisions |
| `stripe_tax` | Stripe Tax | Stripe | You only add electronic invoicing |
| `external` | Your `decider` | This library, with tax rates | You use another tax engine |

With `stripe_tax`, access to `billing.taxRates` and `billing.subscriptions` throws
`INCOMPATIBLE_TAX_CONFIGURATION`. `billing.tax` still works, to route invoices and to compare.

For your own Stripe requests, `assertOneTaxSystem` refuses parameters that mix both:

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

## Connected accounts

Pass `stripeAccount` to work on a connected account. Create one instance per account.

## Stripe versions

| | Version |
|---|---|
| Stripe SDK | 18 to 23, tested at both ends |
| API version in the tests | `2026-12-16.endive` |

The library works with the API version of your client. Versions before `2025-03-31.basil` describe the
taxes of invoices differently and are not supported: the Stripe SDK 18 is the first one that follows
the current format.
