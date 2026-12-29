import { StripeFrance } from '@alk-innovations/stripe-france';
import {
  PostgresSubmissionStore,
  PostgresWebhookInbox,
} from '@alk-innovations/stripe-france/postgres';
import { SuperPdpProvider } from '@alk-innovations/stripe-france/superpdp';
import { ViesVatNumberValidator } from '@alk-innovations/stripe-france/tax';
import type { Pool } from 'pg';
import type Stripe from 'stripe';

export interface Settings {
  readonly mode: 'test' | 'live';
  readonly stripeWebhookSecret: string;
  readonly superPdpClientId: string;
  readonly superPdpClientSecret: string;
}

/** The only place that knows the seller. Replace every value with yours. */
export function createBilling(stripe: Stripe, pool: Pool, settings: Settings): StripeFrance {
  return new StripeFrance({
    stripe,
    seller: { country: 'FR', vatStatus: 'taxable' },
    tax: { managedBy: 'library', vatNumberValidator: new ViesVatNumberValidator() },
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
        clientId: settings.superPdpClientId,
        clientSecret: settings.superPdpClientSecret,
        environment: settings.mode === 'live' ? 'production' : 'sandbox',
      }),
      store: new PostgresSubmissionStore({ client: pool }),
    },
    webhooks: {
      secret: settings.stripeWebhookSecret,
      expectedMode: settings.mode,
      inbox: new PostgresWebhookInbox({ client: pool }),
    },
  });
}
