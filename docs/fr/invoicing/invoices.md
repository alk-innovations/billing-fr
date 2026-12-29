---
title: Factures et avoirs
description: Transformer un document Stripe en facture électronique, et comprendre ce qui est vérifié.
---

# Factures et avoirs

La facture électronique est produite à partir du document Stripe finalisé. Stripe reste la source : même
numéro, mêmes dates, mêmes totaux au centime près.

## Préparer

`prepare` lit le document, cherche le client dans l’annuaire, aiguille la vente et vérifie tout. Il
n’écrit rien.

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function look(stripeId: string, decision: DeterminedTaxDecision) {
  const prepared = await billing.invoices.prepare(stripeId, { decision });

  switch (prepared.status) {
    case 'ready':
      return prepared.invoice.number;
    case 'invalid':
      for (const { path, code, message, remediation } of prepared.issues) {
        console.warn(path, code, message, remediation);
      }
      return null;
    case 'undetermined':
      console.warn(prepared.route.message);
      return null;
  }
}
```

Il accepte une facture (`in_…`) ou un avoir (`cn_…`).

La `decision` est celle que vous avez enregistrée au moment de la vente. Si Stripe a facturé une autre
TVA, ou aucune, la facture est refusée avec `VAT_DIFFERS_FROM_DECISION`.

### Factures antérieures à vos décisions

Pour une facture émise avant que vous n’enregistriez les décisions, décidez d’après ce qui y est imprimé. Le
client a pu déménager depuis.

```ts
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

export async function decideForPastInvoice(invoiceId: string, customerId: string) {
  const invoice = await stripe.invoices.retrieve(invoiceId);
  const taxIds = invoice.customer_tax_ids ?? [];
  const printed = {
    id: customerId,
    address: invoice.customer_address,
    tax_ids: { data: taxIds.flatMap(({ type, value }) => (value ? { type, value } : [])) },
  };
  return billing.tax.resolve({
    customer: toTaxCustomer(printed, await facts.of(customerId)),
    serviceType: 'saas',
    transactionDate: new Date((invoice.status_transitions.finalized_at ?? 0) * 1000),
  });
}
```

## Ce que Stripe ne sait pas

Passez-le dans `buyer`. Un champ que vous omettez garde la valeur trouvée dans Stripe.

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export const withDetails = (decision: DeterminedTaxDecision) =>
  billing.invoices.prepare('in_123', {
    decision,
    buyer: {
      siren: '200000008',
      electronicAddress: { scheme: '0225', value: '200000008_COMPTA' },
    },
    paymentMeans: { code: '48', label: 'Carte bancaire' },
    paymentTerms: 'Paiement à réception',
  });
```

Le SIREN est lu dans les numéros fiscaux du client : d’abord `fr_siren`, puis le numéro de TVA français.
Dans Checkout et dans le portail client, `tax_id_collection` permet de les demander.

## Ce qui est obligatoire

| Sujet | Exigence |
|---|---|
| Numéro | 35 caractères au plus : lettres, chiffres, `-`, `+`, `_`, `/`. Vérifiez le préfixe dans vos réglages Stripe. |
| Vendeur | Nom, adresse, SIREN, numéro de TVA, adresse électronique |
| Acheteur en France | Nom, adresse, SIREN, adresse électronique |
| Entreprise à l’étranger ou en outre-mer | Un identifiant : numéro de TVA dans l’Union, SIREN, RIDET ou numéro TAHITI. Ailleurs, il est construit à partir du pays et du nom. |
| Mentions | Pénalités de retard, escompte pour paiement anticipé, indemnité forfaitaire de recouvrement de 40 € |
| TVA | Catégorie, taux, base et montant, avec un motif quand aucune TVA n’est facturée |
| Devise | Euro |

Chaque problème a un `code` stable, le `path` du champ, et la marche à suivre. Voir la
[liste complète](../reference/errors.md#invoice-issues).

## Avoirs

Un avoir Stripe devient un avoir électronique qui renvoie à sa facture. Les montants sont positifs, comme
le format l’exige.

- Un avoir doit être envoyé de la même façon que la facture qu’il corrige.
- Une facture Stripe dont le **total est négatif** devient aussi un avoir. Stripe ne sait pas quelle
  facture elle corrige : indiquez-la dans `precedingInvoices`.
- Un avoir émis avant le paiement de la facture réduit le montant à payer, pas la facture elle-même.

## Remises, proratas et arrondis

- Une réduction Stripe devient une remise sur sa ligne.
- Un prorata est une ligne comme une autre. S’il est négatif, c’est la quantité qui devient négative,
  puisqu’un prix ne peut pas l’être.
- Stripe arrondit la TVA sur le total. Quand la somme des lignes ne tombe pas juste au centime, l’écart
  est reporté sur une ligne, avec l’avertissement `ROUNDING_ADJUSTED`. Les totaux sont toujours ceux de
  Stripe.

## Le format

La bibliothèque écrit du CII (*Cross Industry Invoice*), avec le profil EN 16931. C’est l’un des trois
formats que toutes les plateformes françaises doivent accepter.

```ts
import { toCii } from '@alk-innovations/billing-fr/invoicing';

export const xml = toCii(invoice);
```

Les exemples de la suite de tests passent le schéma CII, les règles EN 16931 et les règles françaises
(BR-FR) du FNFE-MPE.

::: warning Un fichier valide n’est pas une facture envoyée
Pour l’administration, une facture électronique n’existe qu’une fois prise en charge par une plateforme
agréée.
:::

## Sans le point d’entrée

`loadStripeInvoice`, `mapStripeDocument`, `validateInvoice` et `toCii` s’utilisent aussi séparément, par
exemple avec une autre plateforme ou pour tester vos données :

```ts
import { loadStripeInvoice, mapStripeDocument, toCii } from '@alk-innovations/billing-fr/invoicing';
import { routeSale } from '@alk-innovations/billing-fr/reporting';
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function convert(invoiceId: string, decision: DeterminedTaxDecision) {
  const document = await loadStripeInvoice(stripe, invoiceId);
  const route = routeSale({
    decision,
    seller: { companySize: 'small', vatDueOn: 'receipt' },
    directory: 'reachable',
  });
  if (route.status !== 'determined') return null;

  const options = { seller, scope: route.scope, taxDecision: decision };
  const siren = mapStripeDocument(document, options).invoice?.buyer.siren;
  const mapping = mapStripeDocument(document, {
    ...options,
    buyer: { electronicAddress: siren ? { scheme: '0225', value: siren } : null },
  });
  return mapping.status === 'valid' ? toCii(mapping.invoice) : mapping.issues;
}
```

- `scope` vient de la [route](./routing.md) de la vente. Une valeur fausse n’est pas détectée.
- L’adresse électronique vient de l’annuaire de votre plateforme. `mapStripeDocument` ne fait aucune requête,
  et ne peut donc pas la trouver. L’exemple prend le SIREN, qui est l’adresse de beaucoup d’entreprises, mais
  pas de toutes.
- Le premier passage lit le SIREN : `invoice` est là même quand il manque quelque chose.
