---
title: Aiguillage
description: Savoir si une vente demande une facture électronique, une déclaration ou une décision humaine.
---

# Aiguillage

`routeSale` dit ce que la réforme exige pour une vente. C’est une fonction pure, comme `resolveTax`, et
elle part de la décision de TVA.

```ts run
import { routeSale } from '@alk-innovations/stripe-france/reporting';
import { resolveTax } from '@alk-innovations/stripe-france/tax';

const decision = resolveTax({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'FR', postalCode: '69001' } },
  serviceType: 'saas',
  transactionDate: '2027-09-14',
});

if (decision.status === 'determined') {
  const route = routeSale({
    decision,
    seller: { companySize: 'small', vatDueOn: 'receipt' },
    directory: 'reachable',
  });
  if (route.status === 'determined') {
    console.log(route.channel, route.payments, route.mandatory);
    // electronic_invoice invoice_status true
  }
}
```

## Canaux

| `channel` | Quoi envoyer | À qui |
|---|---|---|
| `electronic_invoice` | La facture | Au client, par la plateforme. L’administration reçoit les données dont elle a besoin. |
| `invoice_data` | La facture | À l’administration seulement. Le client reçoit son PDF comme avant. |
| `daily_totals` | Des montants, sans le client | À l’administration |

## Selon le client

| Client | Canal |
|---|---|
| Entreprise en France, en Guadeloupe, en Martinique ou à La Réunion | `electronic_invoice` |
| La même, mais absente de l’annuaire | `daily_totals` |
| Particulier, ou association sans activité économique, en France ou à Monaco | `daily_totals` |
| Entreprise en Guyane, à Mayotte ou dans une collectivité d’outre-mer | `invoice_data` |
| Entreprise dans un autre État membre ou hors de l’Union | `invoice_data` |
| Particulier d’un autre État membre, taxé en France | `daily_totals` |
| Particulier hors de l’Union, ou dans un territoire français sans TVA française | `daily_totals` |
| Entreprise à Monaco | ✋ Décision humaine |
| Particulier d’un autre État membre, taxé dans son pays | ✋ Décision humaine |
| Organisme public en France, en Guadeloupe, en Martinique ou à La Réunion | ✋ Décision humaine : Chorus Pro a ses propres règles |

Une association qui a une activité économique est ici une entreprise, même si elle ne facture pas de TVA.

Le type et le statut du client au regard de la TVA viennent de la décision de TVA. En France, le type est
nécessaire même quand la TVA est la même pour tous, parce que les organismes publics ont leurs propres
règles.

`basis` vaut `inferred` quand aucun texte officiel ne traite le cas et que la règle se déduit d’autres
règles.

## L’annuaire

Pour une entreprise en France, la réponse dépend de l’annuaire. `lookupCompany` interroge votre
plateforme :

| Réponse | Signification |
|---|---|
| `reachable` | Le client a une plateforme. `defaultAddress` est l’adresse où envoyer. |
| `no_platform` | Il est dans l’annuaire, mais n’a pas encore de plateforme. Il reçoit quand même une facture électronique, à l’adresse `{ scheme: '0225', value: siren }`. |
| `absent` | Il n’est pas dans l’annuaire. Déclarez la vente comme une vente à un particulier. |

`billing.invoices.prepare` fait cette recherche et remplit l’adresse pour vous. Pour éviter la recherche, passez-lui la
réponse dans `directory`, et l’adresse dans `buyer.electronicAddress`.

## Paiements

`payments` dit comment déclarer l’argent reçu. Voir [les paiements](../reporting/payments.md).
