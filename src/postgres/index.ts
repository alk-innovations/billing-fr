/**
 * PostgreSQL stores, for production.
 *
 * @module postgres
 */

import { randomUUID } from 'node:crypto';
import { StripeFranceError } from '../core/errors.ts';
import type {
  SubmissionOutcome,
  SubmissionStart,
  SubmissionStore,
} from '../invoicing/submission-store.ts';
import type { StripeEventReference } from '../webhooks/event-reference.ts';
import type { ClaimedEvent, EventFailure, WebhookInbox } from '../webhooks/inbox.ts';

/**
 * The part of a PostgreSQL client this module needs. A `Pool` or a `Client` from `pg` fits as is.
 *
 * Pass the client of an open transaction to record an event together with your own changes.
 */
export interface PostgresQueryable {
  query(
    text: string,
    values?: unknown[],
  ): Promise<{ readonly rows: ReadonlyArray<Record<string, unknown>> }>;
}

/** Options shared by the PostgreSQL stores. */
export interface PostgresStoreOptions {
  readonly client: PostgresQueryable;
  /** Schema that holds the tables. Defaults to `public`. */
  readonly schema?: string;
}

function qualifiedSchema(schema = 'public'): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) {
    throw new StripeFranceError(
      'INVALID_CONFIGURATION',
      'The schema name must be a plain lower-case SQL identifier.',
    );
  }
  return `"${schema}"`;
}

/**
 * SQL that creates the tables. It can be run again without harm. Copy it into your own migration
 * tool: the library never runs it by itself.
 */
export function postgresSchemaSql(options: { readonly schema?: string } = {}): string {
  const schema = qualifiedSchema(options.schema);
  return `CREATE TABLE IF NOT EXISTS ${schema}.stripe_france_webhook_inbox (
  key text PRIMARY KEY,
  event_id text NOT NULL,
  type text NOT NULL,
  account text,
  livemode boolean NOT NULL,
  created bigint NOT NULL,
  object_type text NOT NULL,
  object_id text,
  customer_id text,
  changed_fields text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  due_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  error_code text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS stripe_france_webhook_inbox_due
  ON ${schema}.stripe_france_webhook_inbox (due_at) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS ${schema}.stripe_france_submissions (
  key text PRIMARY KEY,
  content_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('sending', 'submitted', 'not_sent')),
  provider_reference text,
  attempts integer NOT NULL DEFAULT 1,
  lease_token uuid NOT NULL,
  lease_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);`;
}

function toEvent(row: Record<string, unknown>): StripeEventReference {
  return {
    key: String(row['key']),
    eventId: String(row['event_id']),
    type: String(row['type']),
    account: row['account'] === null ? null : String(row['account']),
    livemode: row['livemode'] === true,
    created: Number(row['created']),
    objectType: String(row['object_type']),
    objectId: row['object_id'] === null ? null : String(row['object_id']),
    customerId: row['customer_id'] === null ? null : String(row['customer_id']),
    changedFields: (row['changed_fields'] as string[] | null) ?? [],
  };
}

/** Durable {@link WebhookInbox} on PostgreSQL. Safe with any number of workers. */
export class PostgresWebhookInbox implements WebhookInbox {
  readonly #client: PostgresQueryable;
  readonly #table: string;

  constructor(options: PostgresStoreOptions) {
    this.#client = options.client;
    this.#table = `${qualifiedSchema(options.schema)}.stripe_france_webhook_inbox`;
  }

  async store(event: StripeEventReference): Promise<'stored' | 'duplicate'> {
    const { rows } = await this.#client.query(
      `INSERT INTO ${this.#table}
         (key, event_id, type, account, livemode, created, object_type, object_id, customer_id,
          changed_fields)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (key) DO NOTHING
       RETURNING key`,
      [
        event.key,
        event.eventId,
        event.type,
        event.account,
        event.livemode,
        event.created,
        event.objectType,
        event.objectId,
        event.customerId,
        [...event.changedFields],
      ],
    );
    return rows.length > 0 ? 'stored' : 'duplicate';
  }

  async claim(options: { limit: number; leaseSeconds: number }): Promise<ClaimedEvent[]> {
    // MATERIALIZED matters: without it, the planner may run the locking subquery several times and
    // lease more events than asked.
    const { rows } = await this.#client.query(
      `WITH due AS MATERIALIZED (
         SELECT key FROM ${this.#table}
          WHERE status = 'pending' AND due_at <= now()
          ORDER BY due_at, created
          LIMIT $1
          FOR UPDATE SKIP LOCKED)
       UPDATE ${this.#table} AS inbox
          SET attempts = inbox.attempts + 1,
              lease_token = gen_random_uuid(),
              due_at = now() + make_interval(secs => $2)
         FROM due
        WHERE inbox.key = due.key
        RETURNING inbox.*`,
      [options.limit, options.leaseSeconds],
    );
    return rows
      .map((row) => ({
        event: toEvent(row),
        attempt: Number(row['attempts']),
        leaseToken: String(row['lease_token']),
      }))
      .sort((a, b) => a.event.created - b.event.created);
  }

  async complete(claimed: ClaimedEvent): Promise<void> {
    await this.#client.query(
      `UPDATE ${this.#table}
          SET status = 'processed', processed_at = now(), lease_token = NULL, error_code = NULL
        WHERE key = $1 AND lease_token = $2`,
      [claimed.event.key, claimed.leaseToken],
    );
  }

  async fail(claimed: ClaimedEvent, failure: EventFailure): Promise<void> {
    await this.#client.query(
      `UPDATE ${this.#table}
          SET status = CASE WHEN $3::timestamptz IS NULL THEN 'failed' ELSE 'pending' END,
              due_at = COALESCE($3::timestamptz, due_at),
              error_code = $4,
              lease_token = NULL
        WHERE key = $1 AND lease_token = $2`,
      [claimed.event.key, claimed.leaseToken, failure.retryAt, failure.errorCode],
    );
  }

  async replay(key: string): Promise<boolean> {
    const { rows } = await this.#client.query(
      `UPDATE ${this.#table}
          SET status = 'pending', attempts = 0, due_at = now(), lease_token = NULL
        WHERE key = $1
        RETURNING key`,
      [key],
    );
    return rows.length > 0;
  }
}

/** Durable {@link SubmissionStore} on PostgreSQL. */
export class PostgresSubmissionStore implements SubmissionStore {
  readonly #client: PostgresQueryable;
  readonly #table: string;

  constructor(options: PostgresStoreOptions) {
    this.#client = options.client;
    this.#table = `${qualifiedSchema(options.schema)}.stripe_france_submissions`;
  }

  async begin(options: {
    key: string;
    contentHash: string;
    leaseSeconds: number;
  }): Promise<SubmissionStart> {
    const leaseToken = randomUUID();
    const inserted = await this.#client.query(
      `INSERT INTO ${this.#table} (key, content_hash, status, lease_token, lease_expires_at)
       VALUES ($1, $2, 'sending', $3, now() + make_interval(secs => $4))
       ON CONFLICT (key) DO NOTHING
       RETURNING key`,
      [options.key, options.contentHash, leaseToken, options.leaseSeconds],
    );
    if (inserted.rows.length > 0) return { status: 'started', leaseToken };

    // The row exists. Take it over in one statement, only if no live attempt owns it. The status
    // before the update tells whether a document may already have reached the provider. In that
    // case the hash stays the one of the content that may have been sent.
    const taken = await this.#client.query(
      `WITH previous AS MATERIALIZED (
         SELECT key, status, content_hash FROM ${this.#table} WHERE key = $1 FOR UPDATE)
       UPDATE ${this.#table} AS submission
          SET status = 'sending',
              content_hash = CASE WHEN previous.status = 'not_sent' THEN $2
                                  ELSE previous.content_hash END,
              lease_token = $3,
              lease_expires_at = now() + make_interval(secs => $4),
              attempts = submission.attempts + 1,
              updated_at = now()
         FROM previous
        WHERE submission.key = previous.key
          AND (submission.status = 'not_sent'
               OR (submission.status = 'sending' AND submission.lease_expires_at <= now()))
        RETURNING previous.status AS previous_status,
                  previous.content_hash <> $2 AS content_changed`,
      [options.key, options.contentHash, leaseToken, options.leaseSeconds],
    );
    const previous = taken.rows[0];
    if (previous?.['previous_status'] === 'not_sent') return { status: 'started', leaseToken };
    if (previous) {
      const contentChanged = previous['content_changed'] === true;
      return { status: 'uncertain', leaseToken, contentChanged };
    }

    const { rows } = await this.#client.query(
      `SELECT status, content_hash, provider_reference FROM ${this.#table} WHERE key = $1`,
      [options.key],
    );
    const current = rows[0];
    if (current && current['content_hash'] !== options.contentHash) return { status: 'conflict' };
    if (current?.['status'] === 'submitted') {
      return { status: 'submitted', providerReference: String(current['provider_reference']) };
    }
    return { status: 'in_progress' };
  }

  async renew(options: {
    key: string;
    leaseToken: string;
    leaseSeconds: number;
  }): Promise<boolean> {
    const { rows } = await this.#client.query(
      `UPDATE ${this.#table}
          SET lease_expires_at = now() + make_interval(secs => $3), updated_at = now()
        WHERE key = $1 AND lease_token = $2 AND status = 'sending' AND lease_expires_at > now()
        RETURNING key`,
      [options.key, options.leaseToken, options.leaseSeconds],
    );
    return rows.length > 0;
  }

  async finish(options: {
    key: string;
    leaseToken: string;
    outcome: SubmissionOutcome;
  }): Promise<void> {
    await this.#client.query(
      `UPDATE ${this.#table}
          SET status = $3, provider_reference = $4, updated_at = now()
        WHERE key = $1 AND lease_token = $2 AND status = 'sending'`,
      [
        options.key,
        options.leaseToken,
        options.outcome.status,
        options.outcome.status === 'submitted' ? options.outcome.providerReference : null,
      ],
    );
  }

  async reopen(options: { key: string; providerReference: string }): Promise<boolean> {
    const { rows } = await this.#client.query(
      `UPDATE ${this.#table}
          SET status = 'not_sent', provider_reference = NULL, updated_at = now()
        WHERE key = $1 AND provider_reference = $2 AND status = 'submitted'
        RETURNING key`,
      [options.key, options.providerReference],
    );
    return rows.length > 0;
  }
}
