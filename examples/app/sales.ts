import type { PreparedInvoice } from '@alk-innovations/stripe-france';
import type { DeterminedTaxDecision } from '@alk-innovations/stripe-france/tax';
import type { Pool } from 'pg';

/**
 * What the application keeps about an invoice or a credit note.
 *
 * - `new`: not sent yet.
 * - `done`: sent, reported, or nothing to send.
 * - `review`: someone has to look at it, see `note`, then call `resume`.
 */
export interface Sale {
  readonly stripeId: string;
  /** Why this VAT was charged. Never decide again for a sale that was made. */
  readonly decision: DeterminedTaxDecision | null;
  /**
   * What was sent, and how. The payments follow the same way. It holds the name and the address of
   * the customer: protect it like your invoices.
   */
  readonly prepared: Extract<PreparedInvoice, { status: 'ready' }> | null;
  readonly status: 'new' | 'done' | 'review';
  /** Reference of the electronic invoice, when there is one. */
  readonly providerReference: string | null;
  readonly note: string | null;
}

export interface SaleStore {
  find(stripeId: string): Promise<Sale | null>;
  save(sale: Sale): Promise<void>;
  /** Remembers that a payment or a refund of an invoice may have been reported. */
  addPayment(paymentId: string, stripeId: string): Promise<void>;
  /** Invoice of a payment or a refund that may have been reported. */
  invoiceOf(paymentId: string): Promise<string | null>;
}

export const salesTables = `CREATE TABLE IF NOT EXISTS sales (
  stripe_id text PRIMARY KEY,
  decision jsonb,
  prepared jsonb,
  status text NOT NULL,
  provider_reference text,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS reported_payments (
  payment_id text PRIMARY KEY,
  stripe_id text NOT NULL REFERENCES sales
);`;

export class PostgresSaleStore implements SaleStore {
  constructor(private readonly pool: Pool) {}

  async find(stripeId: string): Promise<Sale | null> {
    const { rows } = await this.pool.query<Sale>(
      `SELECT stripe_id AS "stripeId", decision, prepared, status, note,
              provider_reference AS "providerReference"
         FROM sales WHERE stripe_id = $1`,
      [stripeId],
    );
    return rows[0] ?? null;
  }

  async save(sale: Sale): Promise<void> {
    const { stripeId, decision, prepared, status, providerReference, note } = sale;
    await this.pool.query(
      `INSERT INTO sales (stripe_id, decision, prepared, status, provider_reference, note)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (stripe_id) DO UPDATE
         SET decision = $2, prepared = $3, status = $4, provider_reference = $5, note = $6,
             updated_at = now()`,
      [
        stripeId,
        JSON.stringify(decision),
        JSON.stringify(prepared),
        status,
        providerReference,
        note,
      ],
    );
  }

  async addPayment(paymentId: string, stripeId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO reported_payments (payment_id, stripe_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [paymentId, stripeId],
    );
  }

  async invoiceOf(paymentId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ stripe_id: string }>(
      'SELECT stripe_id FROM reported_payments WHERE payment_id = $1',
      [paymentId],
    );
    return rows[0]?.stripe_id ?? null;
  }
}
