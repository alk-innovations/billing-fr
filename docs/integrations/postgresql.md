---
title: PostgreSQL
description: Create the tables, and look at what the stores hold.
---

# PostgreSQL

Two stores need a durable database: the webhook inbox, and the submissions. Each step is one atomic
SQL statement, so several workers can share them.

## Create the tables

The library never changes your schema. Print the SQL, and copy it into a migration:

```ts run
import { postgresSchemaSql } from '@alk-innovations/stripe-france/postgres';

const sql = postgresSchemaSql({ schema: 'billing' });
console.log(sql.match(/CREATE TABLE IF NOT EXISTS \S+/g));
// [
//   'CREATE TABLE IF NOT EXISTS "billing".stripe_france_webhook_inbox',
//   'CREATE TABLE IF NOT EXISTS "billing".stripe_france_submissions'
// ]
```

## Use the stores

`client` is anything with a `query(text, values)` method. A `Pool` or a `Client` of
[`pg`](https://node-postgres.com/) fits as is.

```ts
import { PostgresSubmissionStore, PostgresWebhookInbox } from '@alk-innovations/stripe-france/postgres';
import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const inbox = new PostgresWebhookInbox({ client: pool, schema: 'billing' });
export const store = new PostgresSubmissionStore({ client: pool, schema: 'billing' });
```

::: warning Not the client of an open transaction, for submissions
A submission must be visible to other workers before the invoice is sent. In a transaction, a rollback
would forget an invoice that was already sent.
:::

The inbox can use the client of a transaction, to store an event together with your own changes.

## Look inside

Events that were abandoned:

```sql
SELECT key, type, object_id, error_code, attempts
  FROM stripe_france_webhook_inbox
 WHERE status = 'failed';
```

Once the cause is fixed, make one due again:

```ts
export const retry = (key: string) => inbox.replay(key);
```

Submissions that are not settled:

```sql
SELECT key, attempts, updated_at
  FROM stripe_france_submissions
 WHERE status = 'sending' AND lease_expires_at < now();
```

Do not edit these rows. Submit the invoice again: the library asks the platform first.

## How long to keep them

- **Inbox**: processed events can be deleted after 30 days. Stripe does not deliver an event again
  after that.
- **Submissions**: keep them as long as the invoices. They prevent a second submission.

## Another database

Implement `WebhookInbox` and `SubmissionStore`. The comments of the types say what each method must
guarantee. The important word is *atomic*: two workers that call at the same time must get different
answers.
