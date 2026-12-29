import type { ReportedPayment } from '../invoicing/payments.ts';
import type { ReportedTransaction } from './records.ts';

/** A platform that reports sales to the administration. */
export interface ReportingProvider {
  /** Short stable name. */
  readonly name: string;
  readonly environment: 'sandbox' | 'production';
  /**
   * Hands sales over to the platform, which sends them on time. Must ignore the ones it already has,
   * by identifier, so that the call can be repeated safely.
   */
  reportTransactions(transactions: readonly ReportedTransaction[]): Promise<void>;
  /** Same for payments. */
  reportPayments(payments: readonly ReportedPayment[]): Promise<void>;
}
