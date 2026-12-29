---
title: Frameworks
description: Recevoir les webhooks Stripe avec Node.js, Express, Fastify, NestJS et Next.js.
---

# Frameworks

La bibliothèque ne dépend d’aucun framework. Seul le point de réception des webhooks change, parce que
chaque framework a sa façon de donner le **corps brut** de la requête.

Ces exemples sont testés dans le dépôt avec de vraies signatures. `billing` est votre instance de
[`StripeFrance`](../stripe/configuration.md).

::: code-group

<<< ../../../examples/webhooks/node.ts [Node.js]

<<< ../../../examples/webhooks/express.ts [Express]

<<< ../../../examples/webhooks/fastify.ts [Fastify]

<<< ../../../examples/webhooks/nestjs.ts [NestJS]

<<< ../../../examples/webhooks/nextjs.ts [Next.js]

:::

## Remarques

- **Express** : déclarez la route avant `express.json()`.
- **NestJS** : créez l’application avec `rawBody: true`.
- **Next.js** : utilisez le runtime Node.js, pas le runtime Edge. La bibliothèque a besoin de `node:crypto`.
- **Serverless** : la route se contente d’enregistrer l’événement. Traitez la boîte de réception depuis une
  fonction planifiée, voir [la page sur les workers](./workers.md#without-a-long-running-process).

## Essayer en local

```sh
stripe listen --forward-to localhost:3000/webhooks/stripe
stripe trigger invoice.finalized
```

La première commande affiche le secret à utiliser comme `STRIPE_WEBHOOK_SECRET`.
