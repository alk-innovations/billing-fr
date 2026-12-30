import {
  type CalendarDate,
  calendarDateFromUnixSeconds,
  type DateInput,
  toCalendarDate,
} from '../core/dates.ts';
import { BillingFRError } from '../core/errors.ts';
import { allocateAmount, type MinorUnits, sumAmounts } from '../core/money.ts';
import type { StripeRequestOptionsLike } from '../stripe/types.ts';
import { documentId } from './document-id.ts';
import type { ElectronicInvoice } from './model.ts';
import { collect } from './stripe-documents.ts';

/** Money received for a sale, or given back when negative. */
export interface ReportedPayment {
  /** Stable identifier, 64 characters at most. */
  readonly id: string;
  readonly livemode: boolean;
  /** Day the money was received. */
  readonly date: CalendarDate;
  readonly currency: 'EUR';
  /** VAT included, in cents, by VAT rate. */
  readonly breakdown: readonly { readonly rate: string; readonly amount: MinorUnits }[];
  /** Why an amount is negative, in French. Required by the administration in that case. */
  readonly reason: string | null;
}

/** Refuses amounts in another currency. */
export function assertEuro(currency: string): 'EUR' {
  if (currency === 'EUR') return currency;
  throw new BillingFRError('UNSUPPORTED_CURRENCY', 'Only amounts in EUR can be reported.', {
    remediation: 'French VAT must be reported in EUR: convert the amounts yourself.',
  });
}

/** Money that came in or went out for an invoice. */
export interface PaymentInput {
  /** Identifier in Stripe, such as `inpay_123` or `re_123`. */
  readonly id: string;
  /**
   * Day the money was received. No official text says which day counts for a card or a direct debit:
   * agree on it with your accountant, and keep to it.
   */
  readonly date: DateInput;
  /** VAT included, in cents. Negative when money was given back. */
  readonly amount: MinorUnits;
  /**
   * Sum of the earlier payments of the invoice, in cents. With it, all the payments of an invoice add
   * up to its amount at each VAT rate. Without it, each one is rounded alone. Defaults to 0.
   */
  readonly previousAmount?: MinorUnits;
  /** Why money was given back. Defaults to "Remboursement". */
  readonly reason?: string;
}

/**
 * Splits a payment over the VAT rates of its invoice, in proportion to their amounts. The law asks
 * for the split without saying how to make it when a payment is partial: this is an assumption.
 */
export function toReportedPayment(
  invoice: ElectronicInvoice,
  payment: PaymentInput,
): ReportedPayment {
  const { vatBreakdown, source } = invoice;
  const billed = vatBreakdown.map((line) => sumAmounts([line.taxableAmount, line.taxAmount]));
  const { previousAmount = 0 } = payment;
  // Splits everything received so far: rounding each payment alone can move a cent to another rate.
  const before = allocateAmount(previousAmount, billed);
  const after = allocateAmount(sumAmounts([previousAmount, payment.amount]), billed);
  const shares = after.map((share, index) => sumAmounts([share, -(before[index] ?? 0)]));
  const defaultReason =
    payment.amount < 0
      ? 'Remboursement'
      : shares.every((share) => share >= 0)
        ? null
        : billed.some((amount) => amount < 0)
          ? 'Crédit déduit sur la facture'
          : 'Arrondi';
  return {
    id: documentId({ ...source, stripeId: payment.id }),
    livemode: source.livemode,
    date: toCalendarDate(payment.date),
    currency: assertEuro(invoice.currency),
    breakdown: vatBreakdown
      .map(({ rate }, index) => ({ rate, amount: shares[index] ?? 0 }))
      .filter(({ amount }) => amount !== 0),
    reason: payment.reason ?? defaultReason,
  };
}

type Expandable = string | { readonly id: string };

/** A payment of an invoice, from `invoicePayments.list`. */
export interface StripeInvoicePaymentLike {
  readonly id: string;
  readonly amount_paid: number | null;
  readonly status_transitions: { readonly paid_at: number | null };
  readonly payment: {
    readonly charge?: Expandable;
    readonly payment_intent?: Expandable;
  };
}

/** A refund. */
export interface StripeRefundLike {
  readonly id: string;
  readonly amount: number;
  readonly created: number;
  readonly status: string | null;
}

/** The part of the Stripe client used by {@link loadStripePayments}. */
export interface StripePaymentsClient {
  readonly invoicePayments: {
    list(
      params: {
        invoice?: string;
        payment?: { type: 'payment_intent'; payment_intent: string };
        status: 'paid';
        limit: number;
      },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeInvoicePaymentLike>;
  };
  readonly refunds: {
    list(
      params: { payment_intent?: string; charge?: string; limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeRefundLike>;
  };
}

/** A payment or a refund found in Stripe. */
export interface StripePayment extends PaymentInput {
  readonly type: 'payment' | 'refund';
  /** Day Stripe marked it as paid. Replace it if you count another day, such as the payout. */
  readonly date: CalendarDate;
  /**
   * For the refund of a whole payment, what was received including it: the same cents go back at each
   * rate. 0 for the refund of a part, which is rounded alone because an earlier refund can still fail.
   */
  readonly previousAmount: MinorUnits;
}

const idOf = (value: Expandable) => (typeof value === 'string' ? value : value.id);
const orderOf = ({ id, status_transitions: { paid_at: paidAt } }: StripeInvoicePaymentLike) =>
  `${String(paidAt ?? 0).padStart(12, '0')} ${id}`;

/**
 * Reads the payments of an invoice and their refunds from Stripe, oldest first. Refunds are
 * negative. Only reads.
 *
 * An invoice you marked as paid outside Stripe counts on the day you marked it.
 *
 * What Stripe does not record as a payment is not returned: the credit balance of the customer, money
 * given back outside Stripe, and disputes, including a SEPA direct debit returned by the bank. Add
 * those yourself.
 *
 * When one payment intent pays several invoices, Stripe does not say which one a refund is for. It is
 * returned for the invoice that was paid first, and for no other, so that it is counted once.
 */
export async function loadStripePayments(
  stripe: StripePaymentsClient,
  invoiceId: string,
  options: { readonly stripeAccount?: string | null } = {},
): Promise<StripePayment[]> {
  const request = options.stripeAccount ? { stripeAccount: options.stripeAccount } : {};
  const found: StripePayment[] = [];
  const params = { invoice: invoiceId, status: 'paid', limit: 100 } as const;
  const listed = await collect(stripe.invoicePayments.list(params, request));
  let previousAmount = 0;
  // Always in the same order, so that a payment is split in the same way each time.
  for (const item of [...listed].sort((a, b) => (orderOf(a) < orderOf(b) ? -1 : 1))) {
    const { paid_at: paidAt } = item.status_transitions;
    if (!item.amount_paid || paidAt === null) continue;
    found.push({
      type: 'payment',
      id: item.id,
      date: calendarDateFromUnixSeconds(paidAt),
      amount: item.amount_paid,
      previousAmount,
    });
    previousAmount = sumAmounts([previousAmount, item.amount_paid]);
    const { payment_intent: intent, charge } = item.payment;
    const source = intent
      ? { payment_intent: idOf(intent) }
      : charge
        ? { charge: idOf(charge) }
        : undefined;
    if (!source) continue;
    const refunds: StripePayment[] = [];
    for await (const refund of stripe.refunds.list({ ...source, limit: 100 }, request)) {
      if (refund.status !== 'succeeded') continue;
      refunds.push({
        type: 'refund',
        id: refund.id,
        date: calendarDateFromUnixSeconds(refund.created),
        amount: -refund.amount,
        previousAmount: refund.amount === item.amount_paid ? previousAmount : 0,
      });
    }
    if (refunds.length === 0) continue;
    if (intent && !(await isFirstPaymentOf(idOf(intent), item, stripe, request))) continue;
    found.push(...refunds);
  }
  return found.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Whether an invoice is the first one its payment intent paid. */
async function isFirstPaymentOf(
  paymentIntent: string,
  payment: StripeInvoicePaymentLike,
  stripe: StripePaymentsClient,
  request: StripeRequestOptionsLike,
): Promise<boolean> {
  const params = {
    payment: { type: 'payment_intent', payment_intent: paymentIntent },
    status: 'paid',
    limit: 100,
  } as const;
  for await (const other of stripe.invoicePayments.list(params, request)) {
    if (orderOf(other) < orderOf(payment)) return false;
  }
  return true;
}
