---
title: Fournisseurs et points d’extension
description: Ajouter une plateforme, un service de vérification des numéros de TVA, une base de données ou un moteur de TVA.
---

# Fournisseurs et points d’extension

Tout ce qui parle à l’extérieur est une interface. Passez votre propre objet : il n’y a rien à enregistrer.

| Interface | Rôle | Inclus |
|---|---|---|
| `ElectronicInvoicingProvider` | Envoie les factures par une plateforme | `SuperPdpProvider` |
| `ReportingProvider` | Déclare les ventes et les paiements | `SuperPdpProvider` |
| `VatNumberValidator` | Vérifie les numéros de TVA | `ViesVatNumberValidator` |
| `WebhookInbox` | Enregistre les événements | `InMemoryWebhookInbox`, `PostgresWebhookInbox` |
| `SubmissionStore` | Retient ce qui a été envoyé | `InMemorySubmissionStore`, `PostgresSubmissionStore` |
| `TaxDecider` | Décide la TVA | `TaxResolver` |

Les stockages en mémoire perdent tout quand le processus s’arrête. Réservez-les aux tests.

## Ajouter une plateforme

Implémentez `ElectronicInvoicingProvider`, et `ReportingProvider` si la plateforme déclare les ventes.

```ts
import {
  type ElectronicInvoice,
  type ElectronicInvoicingProvider,
  toCii,
} from '@alk-innovations/billing-fr/invoicing';

export abstract class MyPlatform implements ElectronicInvoicingProvider {
  readonly name = 'my-platform';
  readonly environment = 'sandbox';

  async submitInvoice(
    invoice: ElectronicInvoice,
    options: { externalId: string; beforeSending?: () => Promise<void> },
  ) {
    // Right before each request that can deliver the invoice.
    await options.beforeSending?.();
    const { id } = await this.post('/invoices', toCii(invoice), options.externalId);
    return { providerReference: id };
  }

  protected abstract post(path: string, xml: string, externalId: string): Promise<{ id: string }>;
  abstract findInvoice: ElectronicInvoicingProvider['findInvoice'];
  abstract reportInvoicePayment: ElectronicInvoicingProvider['reportInvoicePayment'];
  abstract findInvoicePayment: ElectronicInvoicingProvider['findInvoicePayment'];
  abstract getInvoiceEvents: ElectronicInvoicingProvider['getInvoiceEvents'];
  abstract listInvoiceEvents: ElectronicInvoicingProvider['listInvoiceEvents'];
  abstract lookupCompany: ElectronicInvoicingProvider['lookupCompany'];
}
```

Trois règles comptent plus que les autres :

1. **Dites quand vous ne savez pas.** Si la connexion est coupée après le départ de la requête, levez
   `SUBMISSION_OUTCOME_UNKNOWN`. Toute autre erreur veut dire que la plateforme n’a pas pris la facture,
   de façon certaine : le prochain appel à `submit` pourra l’envoyer.
2. **`findInvoice` doit la retrouver.** C’est ce qui évite un doublon après une telle panne. La méthode doit
   ignorer les factures jugées invalides et jamais transmises.
3. **`beforeSending` s’appelle juste avant la requête.** Cette fonction vérifie que la facture est toujours
   réservée à ce worker. Si elle lève une erreur, n’envoyez rien.

Une facture dont la portée est `B2BINT`, pour une entreprise à l’étranger, doit seulement être déclarée à
l’administration. Si votre plateforme range les déclarations à part, `findInvoice` reçoit aussi la portée.

Pour proposer une plateforme à ajouter à la bibliothèque, ouvrez une
[demande de fournisseur](https://github.com/alk-innovations/billing-fr/issues/new/choose).

## Utiliser un autre moteur de TVA

```ts
import { BillingFR, type TaxDecider } from '@alk-innovations/billing-fr';

const decider: TaxDecider = {
  async resolve(input) {
    return myTaxEngine.decide(input);
  },
};

export const billing = new BillingFR({
  stripe,
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'external', decider },
});
```

Il doit renvoyer une `TaxDecision` complète, avec `customerType` et `customerTerritory` : les taux de TVA et
la facturation électronique en dépendent.
