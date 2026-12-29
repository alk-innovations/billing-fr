# Webhooks and durable idempotency

Stripe delivers an event at least once, in any order. The endpoint stores it, and a worker processes it.

## Tables

Print the SQL, and add it to the migrations of the project. Do not run it at start-up.

```ts
import { postgresSchemaSql } from '@alk-innovations/stripe-france/postgres';

console.log(postgresSchemaSql());
```

Another database: implement `WebhookInbox` and `SubmissionStore`. `claim` must be atomic. The in-memory
stores are for tests only: they forget everything when the process stops.

## Configuration

```ts
import { StripeFrance } from '@alk-innovations/stripe-france';
import { PostgresWebhookInbox } from '@alk-innovations/stripe-france/postgres';

export function createBilling(webhookSecret: string, mode: 'test' | 'live') {
  return new StripeFrance({
    stripe,
    seller: { country: 'FR', vatStatus: 'taxable' },
    tax: { managedBy: 'library' },
    webhooks: {
      secret: webhookSecret,
      expectedMode: mode,
      inbox: new PostgresWebhookInbox({ client: pool }),
    },
  });
}
```

## Endpoint

```ts
import { isStripeFranceError } from '@alk-innovations/stripe-france';

export async function POST(request: Request): Promise<Response> {
  const payload = await request.text(); // the raw body, never request.json()
  const signature = request.headers.get('stripe-signature');
  try {
    await billing.webhooks.receive({ payload, signature });
    return new Response(null, { status: 200 });
  } catch (error) {
    if (isStripeFranceError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID') {
      return new Response(null, { status: 400 });
    }
    throw error; // 500: Stripe delivers it again
  }
}
```

Raw body elsewhere: Express `express.raw({ type: 'application/json' })` on this route, before
`express.json()`. NestJS `NestFactory.create(AppModule, { rawBody: true })`, then `request.rawBody`.
Fastify: a content type parser with `parseAs: 'buffer'`, in a plugin of its own. Complete files:
<https://github.com/alk-innovations/stripe-france/tree/main/examples/webhooks>.

If the application has an endpoint already, keep it and add `receive` for these events, or create a
second endpoint in Stripe with its own secret. Do not process the same workflow in both.

## Worker

```ts
export async function tick() {
  await billing.webhooks.process({
    handlers: {
      'customer.updated': async ({ customerId }) => reviewCustomer(customerId),
      'invoice.finalized': async ({ objectId }) => sendInvoice(objectId),
    },
    onFailure: ({ event, errorCode, willRetry }) => {
      console.warn(event.type, errorCode, willRetry);
    },
  });
}
```

Call it from the queue, the cron or the loop the project already has, every few seconds.

- An event holds identifiers, not data. Read the current state in Stripe.
- A handler that throws runs again later. Make it idempotent: it can also run again after it succeeded.
- `onFailure` with `willRetry: false` needs a person. Alert someone.
