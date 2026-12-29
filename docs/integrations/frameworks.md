---
title: Frameworks
description: Receive Stripe webhooks with Node.js, Express, Fastify, NestJS and Next.js.
---

# Frameworks

The library does not depend on a framework. Only the webhook endpoint differs, because each framework
has its own way to give the **raw body**.

These examples are tested in the repository with real signatures. `billing` is your
[`StripeFrance`](../stripe/configuration.md) instance.

::: code-group

<<< ../../examples/webhooks/node.ts [Node.js]

<<< ../../examples/webhooks/express.ts [Express]

<<< ../../examples/webhooks/fastify.ts [Fastify]

<<< ../../examples/webhooks/nestjs.ts [NestJS]

<<< ../../examples/webhooks/nextjs.ts [Next.js]

:::

## Notes

- **Express**: register the route before `express.json()`.
- **NestJS**: create the application with `rawBody: true`.
- **Next.js**: use the Node.js runtime, not the Edge runtime. The library needs `node:crypto`.
- **Serverless**: the endpoint only stores the event. Process the inbox from a scheduled function, see
  [workers](./workers.md#without-a-long-running-process).

## Try it locally

```sh
stripe listen --forward-to localhost:3000/webhooks/stripe
stripe trigger invoice.finalized
```

The first command prints the secret to use as `STRIPE_WEBHOOK_SECRET`.
