import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresSubmissionStore,
  PostgresWebhookInbox,
  postgresSchemaSql,
} from '../../src/postgres/index.ts';
import { processWebhookInbox, toEventReference } from '../../src/webhooks/index.ts';
import { stripeEvent } from '../support/stripe-events.ts';
import { describeSubmissionStore } from '../support/submission-store-contract.ts';

const connectionString = process.env['DATABASE_URL'];
if (!connectionString) throw new Error('Set DATABASE_URL to a disposable PostgreSQL database.');

const pool = new pg.Pool({ connectionString, max: 10 });
const schema = 'stripe_france_test';
const inbox = new PostgresWebhookInbox({ client: pool, schema });
const submissions = new PostgresSubmissionStore({ client: pool, schema });

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema}`);
  await pool.query(postgresSchemaSql({ schema }));
  // Running the migration again must be harmless.
  await pool.query(postgresSchemaSql({ schema }));
});

beforeEach(async () => {
  await pool.query(
    `TRUNCATE ${schema}.stripe_france_webhook_inbox, ${schema}.stripe_france_submissions`,
  );
});

afterAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
});

const reference = (overrides: Record<string, unknown> = {}) =>
  toEventReference(stripeEvent('invoice.finalized', { object: 'invoice', id: 'in_1' }, overrides));

const expireLeases = async () => {
  await pool.query(
    `UPDATE ${schema}.stripe_france_webhook_inbox SET due_at = now() - interval '1 second'`,
  );
  await pool.query(
    `UPDATE ${schema}.stripe_france_submissions SET lease_expires_at = now() - interval '1 second'`,
  );
};

describe('PostgresWebhookInbox', () => {
  it('stores an event once under concurrent deliveries', async () => {
    const event = reference();
    const results = await Promise.all(Array.from({ length: 20 }, () => inbox.store(event)));
    expect(results.filter((result) => result === 'stored')).toHaveLength(1);
  });

  it('gives back exactly what was stored', async () => {
    const event = reference({
      account: 'acct_1',
      livemode: true,
      previous_attributes: { address: { city: 'x' }, name: 'y' },
    });
    await inbox.store(event);
    const [claimed] = await inbox.claim({ limit: 1, leaseSeconds: 60 });
    expect(claimed?.event).toEqual(event);
    expect(claimed?.attempt).toBe(1);
  });

  it('never gives the same event to two workers', async () => {
    for (let index = 0; index < 50; index += 1) await inbox.store(reference());
    const batches = await Promise.all(
      Array.from({ length: 10 }, () => inbox.claim({ limit: 10, leaseSeconds: 60 })),
    );
    const keys = batches.flat().map((claimed) => claimed.event.key);
    expect(new Set(keys).size).toBe(keys.length);
    const rest = await inbox.claim({ limit: 100, leaseSeconds: 60 });
    expect(keys.length + rest.length).toBe(50);
  });

  it('reclaims an event after its lease, and ignores the worker that lost it', async () => {
    const event = reference();
    await inbox.store(event);
    const [stalled] = await inbox.claim({ limit: 1, leaseSeconds: 60 });
    expect(await inbox.claim({ limit: 1, leaseSeconds: 60 })).toEqual([]);
    await expireLeases();
    const [current] = await inbox.claim({ limit: 1, leaseSeconds: 60 });
    if (!stalled || !current) return expect.unreachable();
    expect(current.attempt).toBe(2);
    await inbox.complete(stalled);
    await expireLeases();
    const [again] = await inbox.claim({ limit: 1, leaseSeconds: 60 });
    expect(again?.attempt).toBe(3);
  });

  it('retries, abandons and replays', async () => {
    const event = reference();
    await inbox.store(event);
    const run = (maxAttempts: number) =>
      processWebhookInbox({
        inbox,
        maxAttempts,
        handlers: {
          'invoice.finalized': async () => {
            throw new Error('nope');
          },
        },
      });
    expect(await run(2)).toMatchObject({ retried: 1 });
    expect(await run(2)).toMatchObject({ claimed: 0 });
    await expireLeases();
    expect(await run(2)).toMatchObject({ abandoned: 1 });
    await expireLeases();
    expect(await run(2)).toMatchObject({ claimed: 0 });
    expect(await inbox.replay(event.key)).toBe(true);
    expect(await inbox.replay('unknown')).toBe(false);
    expect(await processWebhookInbox({ inbox, handlers: {} })).toMatchObject({ processed: 1 });
  });

  it('records an event inside the transaction of the caller', async () => {
    const event = reference();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await new PostgresWebhookInbox({ client, schema }).store(event);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    expect(await inbox.store(event)).toBe('stored');
  });
});

describeSubmissionStore('PostgresSubmissionStore', submissions, expireLeases);

describe('postgresSchemaSql', () => {
  it('refuses a schema name that is not a plain identifier', () => {
    expect(() => postgresSchemaSql({ schema: 'x"; DROP TABLE y; --' })).toThrowError(
      expect.objectContaining({ code: 'INVALID_CONFIGURATION' }),
    );
  });
});
