---
title: Envoi et cycle de vie
description: Envoyer chaque facture une seule fois, suivre ce qu’elle devient, et gérer les refus.
---

# Envoi et cycle de vie

## Envoyer {#send}

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function send(stripeId: string, decision: DeterminedTaxDecision) {
  const prepared = await billing.invoices.prepare(stripeId, { decision });
  if (prepared.status !== 'ready') return prepared;

  const result = await billing.invoices.submit(prepared);
  if (result.status === 'submitted') {
    await invoices.save(stripeId, { prepared, providerReference: result.providerReference });
  } else if (result.status === 'reported') {
    await invoices.save(stripeId, { prepared });
  }
  return result;
}
```

Gardez `prepared` avec la facture : ses [paiements](../reporting/payments.md) en ont besoin. C’est du JSON
ordinaire, qui contient le nom et l’adresse du client.

`submit(prepared, { dryRun: true })` vérifie tout et n’envoie rien.

| Résultat | Signification | Que faire |
|---|---|---|
| `submitted` | La plateforme a la facture. | Enregistrez `providerReference`, et suivez les événements. |
| `reported` | La vente est dans les totaux par jour. Aucune facture n’a été envoyée, donc il n’y a pas de référence. `prepared.route.channel` vaut `daily_totals` : vous pouvez le savoir avant. | Rien |
| `in_progress` | Un autre worker est en train de l’envoyer, ou le sort d’une tentative précédente n’est pas encore connu. | Rappelez `submit` plus tard. Une fois la facture envoyée, il répond `submitted` avec la même référence. |
| `conflict` | Le même document Stripe a déjà été envoyé avec un autre contenu. | Comparez les deux. Rien n’a été envoyé. |
| `invalid` | Une vérification locale a échoué. | Corrigez `issues`. |
| `ready` | Simulation seulement. | |

`submitted` ne veut **pas** dire acceptée. La plateforme, puis le client, peuvent encore dire non.

## Une seule fois, même après une panne

Une plateforme peut ne pas reconnaître un doublon, et une facture en double est un problème comptable.
Donc :

- le stockage retient ce qui a été envoyé. Prenez-en un durable, comme
  [PostgreSQL](../integrations/postgresql.md) ;
- quand la connexion coupe en plein milieu, personne ne sait si la facture est arrivée. `submit` lève
  `SUBMISSION_OUTCOME_UNKNOWN`. Rappelez-le plus tard : il interroge d’abord la plateforme, et n’envoie
  que si la facture n’y est pas.

Tant que la tentative est trop récente pour être vérifiée (5 minutes par défaut), la réponse est
`in_progress`.

```ts
import { isBillingFRError } from '@alk-innovations/billing-fr';
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function trySending(stripeId: string, decision: DeterminedTaxDecision) {
  try {
    return await send(stripeId, decision);
  } catch (error) {
    if (!isBillingFRError(error)) throw error;
    const canTryAgain = error.retryable || error.code === 'SUBMISSION_OUTCOME_UNKNOWN';
    return { status: canTryAgain ? 'later' : 'failed', code: error.code } as const;
  }
}
```

Dans un [handler de webhook](../stripe/webhooks.md#process), laissez simplement passer l’erreur :
l’événement sera réessayé plus tard.

## Suivre le cycle de vie

Une facture n’a pas un statut unique. Elle a des événements, qui s’ajoutent les uns aux autres. Lisez
régulièrement les nouveaux, et enregistrez le curseur.

```ts
export async function readEvents() {
  let hasMore = true;
  while (hasMore) {
    const page = await provider.listInvoiceEvents({ after: await cursors.load() });
    for (const event of page.events) {
      await invoices.addEvent(event.providerReference, event);
    }
    await cursors.save(page.cursor);
    hasMore = page.hasMore;
  }
}
```

| Événement | Émis par | Que faire |
|---|---|---|
| `queued` | Votre plateforme | Attendre |
| `invalid` | Votre plateforme. La facture n’a pas été transmise. | [La corriger et la renvoyer](#correct-an-invalid-invoice) |
| `deposited`, `issued`, `received`, `made_available` | Les plateformes | Rien |
| `in_process`, `approved`, `partially_approved` | Le client | Rien |
| `disputed`, `suspended` | Le client | Lui répondre |
| `refused` | Le client | [Émettre un avoir et une nouvelle facture](#after-a-refusal) |
| `rejected` | Une plateforme | Idem |
| `payment_sent` | Le client | Rien |
| `payment_received` | Vous | Voir [les paiements](../reporting/payments.md) |

`message` peut venir du client : ne l’affichez pas tel quel en HTML.

Une vente à une entreprise à l’étranger est déclarée, pas transmise : avec SUPER PDP, ses événements
[arrivent plus tard, et d’ailleurs](./superpdp.md#sales-to-businesses-abroad).

## Corriger une facture invalide {#correct-an-invalid-invoice}

Une facture que la plateforme a jugée `invalid` n’a jamais été transmise : elle n’existe donc pas.
Corrigez les données, puis autorisez un nouvel envoi avec le même numéro :

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function sendAgain(
  stripeId: string,
  providerReference: string,
  decision: DeterminedTaxDecision,
) {
  const prepared = await billing.invoices.prepare(stripeId, { decision });
  if (prepared.status !== 'ready') return prepared;
  await billing.invoices.reopen(prepared.invoice, providerReference);
  return billing.invoices.submit(prepared);
}
```

Déclarez à nouveau les paiements que vous aviez déclarés sur la facture invalide : ils y sont restés
attachés.

## Après un refus {#after-a-refusal}

Une facture `refused` ou `rejected` l’est définitivement, et garde son numéro. Dans Stripe, émettez un
avoir pour la totalité de la facture, puis une nouvelle facture. `reopen` refuse ces cas.

## Rapprocher {#reconcile}

Une fois par jour, comparez :

- les factures finalisées dans Stripe avec celles que vous avez envoyées ou déclarées ;
- les factures que vous avez envoyées avec celles qui sont `deposited` ;
- les totaux d’une période avec votre comptabilité, avec `totalTransactionsByDay` et
  `totalPaymentsByDay`.

Une facture qui n’est jamais arrivée à la plateforme est l’erreur la plus coûteuse, parce que personne
ne s’en plaint.
