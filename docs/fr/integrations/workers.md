---
title: Worker en tâche de fond
description: Une application complète, du webhook à la plateforme.
---

# Worker en tâche de fond

L’envoi d’une facture peut prendre plusieurs secondes, et échouer. Il n’a donc pas sa place dans la requête
du webhook, mais dans un worker qui lit la boîte de réception.

La boîte de réception fonctionne comme une file d’attente dans votre base : l’événement est à l’abri dans votre base avant
que Stripe reçoive sa réponse, et il y reste jusqu’à ce que son handler ait réussi.

## La boucle

<<< ../../../examples/app/worker.ts

## Les handlers

Ils envoient les factures et les avoirs, déclarent les paiements et les remboursements, et signalent les
abonnements à revoir quand un client déménage. `resume` envoie une vente que quelqu’un a réglée, avec ses
paiements.

<<< ../../../examples/app/workflow.ts

## Ce que l’application enregistre

<<< ../../../examples/app/sales.ts

## L’assemblage

<<< ../../../examples/app/main.ts

L’application complète est dans
[`examples/`](https://github.com/alk-innovations/stripe-france/tree/main/examples), et testée avec une vraie
base de données.

## Sans processus permanent {#without-a-long-running-process}

Sur une plateforme serverless, appelez `process` depuis une fonction planifiée, chaque minute par exemple :

```ts
export async function scheduled() {
  const { claimed, abandoned } = await billing.webhooks.process({ handlers, batchSize: 20 });
  if (abandoned > 0) await alertSomeone(abandoned);
  return claimed;
}
```

Gardez des lots assez petits pour la durée maximale de la fonction. La réservation d’un événement (*lease*,
5 minutes par défaut) doit durer plus longtemps que son handler.

## Avec une file d’attente

Si vous avez déjà une file d’attente, servez-vous-en pour réveiller le worker, pas pour remplacer la boîte de
réception : déposez-y un message après `receive`, et appelez `process` à son arrivée. Un message perdu ne
cause alors qu’un retard.

## Ce qu’il faut surveiller

| Signal | Signification |
|---|---|
| `abandoned` supérieur à 0 | Un événement a échoué 10 fois. Quelqu’un doit regarder. |
| Le plus ancien événement en attente est vieux | Le worker est arrêté, ou trop lent. |
| Des ventes en `review` | Un client à interroger, ou une décision à prendre. Appelez ensuite `resume` : leurs paiements attendent aussi. |
| Des factures finalisées sans vente | Des événements ont été perdus. [Faites le rapprochement](../invoicing/submission.md#reconcile). |
