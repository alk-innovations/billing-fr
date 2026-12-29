import type { CalendarDate } from '../core/dates.ts';
import { StripeFranceError } from '../core/errors.ts';
import type { MinorUnits } from '../core/money.ts';
import { documentId } from '../invoicing/document-id.ts';
import type { ElectronicInvoice } from '../invoicing/model.ts';
import { assertEuro, type ReportedPayment } from '../invoicing/payments.ts';
import type { TransactionCategory } from './rules.ts';

/** Amounts of a sale for one VAT rate, in cents. */
export interface ReportedVat {
  /** Percentage as a decimal string, such as `8.5`. `0` when no French VAT is charged. */
  readonly rate: string;
  readonly taxableAmount: MinorUnits;
  readonly taxAmount: MinorUnits;
}

/** A sale to report in daily totals. It holds nothing about the customer. */
export interface ReportedTransaction {
  /** Stable identifier, 64 characters at most. A provider ignores one it already has. */
  readonly id: string;
  readonly livemode: boolean;
  readonly date: CalendarDate;
  readonly category: TransactionCategory;
  readonly currency: 'EUR';
  readonly vatDueOn: 'receipt' | 'debit';
  /** Negative for a credit note. */
  readonly excludingVat: MinorUnits;
  readonly vat: MinorUnits;
  readonly breakdown: readonly ReportedVat[];
}

/**
 * Turns an invoice or a credit note into a transaction to report.
 *
 * Refuses an invoice whose VAT does not fit the category: foreign VAT must never be reported as
 * French VAT.
 */
export function toReportedTransaction(
  invoice: ElectronicInvoice,
  category: TransactionCategory,
): ReportedTransaction {
  // Not the amount of VAT: it can round to zero, or add up to zero.
  const hasVat = invoice.vatBreakdown.some((vat) => vat.category === 'S');
  if (hasVat !== (category === 'TPS1')) {
    throw new StripeFranceError(
      'INVALID_ARGUMENT',
      'TPS1 is for sales with French VAT, and TNT1 for sales without any.',
      { remediation: 'Use the category given by routeSale for this invoice.' },
    );
  }
  const sign = invoice.kind === 'credit_note' ? -1 : 1;
  // Adding zero turns -0 into 0.
  const signed = (amount: MinorUnits) => amount * sign + 0;
  return {
    id: documentId(invoice.source),
    livemode: invoice.source.livemode,
    date: invoice.issueDate,
    category,
    currency: assertEuro(invoice.currency),
    vatDueOn: invoice.vatDueOn,
    excludingVat: signed(invoice.totals.excludingVat),
    vat: signed(invoice.totals.vat),
    breakdown: invoice.vatBreakdown.map(({ rate, taxableAmount, taxAmount }) => ({
      rate,
      taxableAmount: signed(taxableAmount),
      taxAmount: signed(taxAmount),
    })),
  };
}

/**
 * Reverses a record that was reported by mistake. Report the result, then the right record. Both
 * need an identifier of their own.
 */
export function reverseRecord<Record extends ReportedTransaction | ReportedPayment>(
  record: Record,
  id: string,
): Record {
  const negate = (value: unknown): unknown => {
    if (typeof value === 'number') return -value + 0;
    if (Array.isArray(value)) return value.map(negate);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, negate(item)]));
    }
    return value;
  };
  const reversed = { ...(negate(record) as Record), id };
  // The administration wants to know why a payment is taken back.
  return 'reason' in reversed ? { ...reversed, reason: 'Annulation' } : reversed;
}
