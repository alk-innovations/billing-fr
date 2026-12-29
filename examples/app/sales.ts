import type { DeterminedTaxDecision } from '@alk-innovations/stripe-france/tax';
import type { Pool } from 'pg';

/**
 * What the application keeps about an invoice or a credit note.
 *
 * - `new`: decided, and not sent yet.
 * - `done`: sent, reported, or nothing to send.
 * - `review`: someone has to look at it, see `note`.
 */
export interface Sale {
  readonly stripeId: string;
  /** Why this VAT was charged. Never decide again for a sale that was made. */
  readonly decision: DeterminedTaxDecision | null;
  readonly status: 'new' | 'done' | 'review';
  /** Reference of the electronic invoice, when there is one. */
  readonly providerReference: string | null;
  readonly note: string | null;
}

export interface SaleStore {
  find(stripeId: string): Promise<Sale | null>;
  save(sale: Sale): Promise<void>;
}

export const salesTable = `CREATE TABLE IF NOT EXISTS sales (
  stripe_id text PRIMARY KEY,
  decision jsonb,
  status text NOT NULL,
  provider_reference text,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);`;

export class PostgresSaleStore implements SaleStore {
  constructor(private readonly pool: Pool) {}

  async find(stripeId: string): Promise<Sale | null> {
    const { rows } = await this.pool.query<Sale>(
      `SELECT stripe_id AS "stripeId", decision, status, note,
              provider_reference AS "providerReference"
         FROM sales WHERE stripe_id = $1`,
      [stripeId],
    );
    return rows[0] ?? null;
  }

  async save({ stripeId, decision, status, providerReference, note }: Sale): Promise<void> {
    await this.pool.query(
      `INSERT INTO sales (stripe_id, decision, status, provider_reference, note)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (stripe_id) DO UPDATE
         SET decision = $2, status = $3, provider_reference = $4, note = $5, updated_at = now()`,
      [stripeId, JSON.stringify(decision), status, providerReference, note],
    );
  }
}
