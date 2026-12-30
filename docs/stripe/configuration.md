---
title: Configuration
description: Configure everything once with BillingFR, and choose who sets the VAT.
---

# Configuration

`BillingFR` holds the configuration and connects the parts. Creating it makes no request.

```ts
import Stripe from 'stripe';
import { BillingFR } from '@alk-innovations/billing-fr';
import { PostgresSubmissionStore, PostgresWebhookInbox } from '@alk-innovations/billing-fr/postgres';
import { SuperPdpProvider } from '@alk-innovations/billing-fr/superpdp';
import { ViesVatNumberValidator } from '@alk-innovations/billing-fr/tax';

const { STRIPE_SECRET_KEY = '', STRIPE_WEBHOOK_SECRET = '' } = process.env;
const { SUPERPDP_CLIENT_ID = '', SUPERPDP_CLIENT_SECRET = '' } = process.env;

export const billing = new BillingFR({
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
| `billing.customer` | Reads a Stripe customer for `billing.tax` | |
| `billing.taxRates` | Finds and creates tax rates | |
| `billing.subscriptions` | Reviews and changes subscriptions | |
| `billing.draftInvoices` | Reviews and changes invoices before they are issued | |
| `billing.invoices` | Electronic invoices and e-reporting | `invoicing` |
| `billing.webhooks` | Receives and processes events | `webhooks` |

Using a part that was not configured throws `INVALID_CONFIGURATION`, with the name of the missing
option.

## One part only {#one-part-only}

Every part also works without `BillingFR`. To set the VAT of Stripe subscriptions and nothing else, use
`StripeAdapter`:

```ts
import { StripeAdapter } from '@alk-innovations/billing-fr/stripe';
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const adapter = new StripeAdapter({ stripe });

const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: await adapter.customer('cus_123', { type: 'company' }),
  serviceType: 'saas',
  transactionDate: new Date(),
});

const plan = await adapter.subscriptions.plan('sub_123', decision);
if (plan.status === 'change') await adapter.subscriptions.apply(plan);
```

`resolveVat` makes no request. To check European VAT numbers, use
[`TaxResolver`](../vat/vat-numbers.md) instead.

## Who sets the VAT

`tax.managedBy` is mandatory. A subscription must have one tax system, never two.

| Value | Who decides | Who writes | Use it when |
|---|---|---|---|
| `library` | This library | This library, with tax rates | You want one answer for France, Monaco, the overseas territories and the European Union. The usual choice |
| `stripe_tax` | Stripe Tax | Stripe | You only add electronic invoicing |
| `external` | Your `decider` | This library, with tax rates | You use another tax engine |

With `stripe_tax`, access to `billing.taxRates`, `billing.subscriptions` and `billing.draftInvoices` throws
`INCOMPATIBLE_TAX_CONFIGURATION`. `billing.tax` still works, to route invoices and to compare.

For your own Stripe requests, `assertOneTaxSystem` refuses parameters that mix both:

```ts
import { assertOneTaxSystem } from '@alk-innovations/billing-fr/stripe';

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
