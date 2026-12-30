---
title: Webhooks et idempotence
description: Recevoir les événements Stripe une seule fois, dans n’importe quel ordre, et résister aux pannes.
---

# Webhooks et idempotence

Stripe livre un événement **au moins une fois**, dans n’importe quel ordre, et attend une réponse rapide.
Le travail est donc coupé en deux : le point d’accès enregistre l’événement, et un worker le traite.

## Recevoir

```ts
import { isBillingFRError } from '@alk-innovations/billing-fr';

/** `payload` is the raw body of the request, before any JSON parsing. */
export async function webhookEndpoint(payload: string | Uint8Array, signature: string | null) {
  try {
    await billing.webhooks.receive({ payload, signature });
    return 200;
  } catch (error) {
    if (isBillingFRError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID') return 400;
    throw error; // The database is down: answer 500, and Stripe tries again.
  }
}
```

::: warning Le corps brut
La signature porte sur les octets exacts envoyés par Stripe. Un corps lu comme du JSON puis réécrit a une
autre signature. Voyez comment l’obtenir dans [chaque framework](../integrations/frameworks.md).
:::

`receive` vérifie la signature, ignore les événements de l’autre mode ou d’un compte que vous n’acceptez
pas, et enregistre l’événement. Ne répondez 200 que lorsqu’il a terminé.

## Traiter {#process}

```ts
export async function work() {
  return billing.webhooks.process({
    batchSize: 20,
    handlers: {
      'invoice.finalized': async (event) => sendInvoice(event.objectId),
      'customer.updated': async (event) => reviewCustomer(event.customerId),
    },
    onFailure: ({ event, errorCode, willRetry }) => {
      console.warn(event.type, errorCode, willRetry ? 'will retry' : 'abandoned');
    },
  });
}
```

Un appel prend au plus `batchSize` événements, 10 par défaut, et renvoie dans `claimed` combien il en a pris.
Rappelez-le jusqu’à obtenir 0.

Lancez-le depuis un [worker](../integrations/workers.md). Plusieurs peuvent tourner ensemble : chaque
événement appartient à l’un d’eux pendant la durée de son bail.

Un worker qui ne fait que traiter les événements n’a besoin ni du secret de signature ni du reste de la
configuration : `processWebhookInbox({ inbox, handlers })`, dans `/webhooks`, fait la même chose. Son pendant
pour le point de réception est `receiveStripeWebhook`.

## Ce qui est garanti

| Situation | Ce qui se passe |
|---|---|
| Le même événement deux fois | Enregistré une seule fois |
| Deux workers | Un événement est pris par l’un des deux |
| Un handler lève une erreur | Réessayé plus tard, avec un délai croissant, jusqu’à 10 tentatives par défaut |
| Un worker s’arrête brutalement | Son bail expire, et un autre worker reprend l’événement |
| Un handler a réussi, puis le worker s’est arrêté | **L’événement est traité une nouvelle fois** |

La dernière ligne veut dire que vos handlers doivent être idempotents. Ceux de la bibliothèque le sont :
`apply` ne fait rien quand le taux est bon, et `submit` n’envoie une facture qu’une fois.

## Ordre

Les événements ne transportent aucun contenu, seulement des identifiants. Votre handler lit l’état actuel
dans Stripe : un vieil événement qui arrive en retard ne fait donc aucun dégât.

## Quels événements

| Besoin | Événements |
|---|---|
| Envoyer les factures et les avoirs | `invoice.finalized`, `credit_note.created` |
| Déclarer les paiements | `invoice_payment.paid`, `refund.created`, `refund.updated`, `refund.failed` |
| [Corriger un renouvellement](./renewals.md) avant son émission | `invoice.created` |
| Surveiller la TVA des clients | `customer.updated`, `customer.tax_id.created`, `customer.tax_id.updated`, `customer.tax_id.deleted` |

`invoice.voided` et `credit_note.voided` demandent l’intervention d’une personne : un document déjà
envoyé ne peut pas être retiré. `invoice.payment_failed` ne change rien pour l’administration,
puisqu’aucun argent n’a été reçu.

## Rejouer

Un événement abandonné reste dans la boîte de réception avec son code d’erreur. Une fois la cause
corrigée, `replay` le remet à traiter. Voir [PostgreSQL](../integrations/postgresql.md).
