import { type CalendarDate, calendarDateFromUnixSeconds } from '../core/dates.ts';
import type { StripeInvoicePaymentLike, StripeRefundLike } from '../invoicing/payments.ts';
import {
  collect,
  inBatches,
  loadTaxRates,
  type StripeCreditNoteLike,
  type StripeInvoiceClient,
  type StripeInvoiceLike,
  type StripeInvoiceLineLike,
  type StripeTaxAmountLike,
} from '../invoicing/stripe-documents.ts';
import type { VatMoney } from '../reporting/vat-return.ts';
import type { StripeRequestOptionsLike, StripeTaxRateLike } from './types.ts';

/** An invoice, as `invoices.list` returns it. */
export interface StripeListedInvoiceLike extends StripeInvoiceLike {
  readonly status_transitions: StripeInvoiceLike['status_transitions'] & {
    readonly voided_at: number | null;
  };
  readonly lines: { readonly data: readonly StripeInvoiceLineLike[]; readonly has_more: boolean };
}

/** A credit note, as `creditNotes.list` returns it. */
export interface StripeListedCreditNoteLike extends StripeCreditNoteLike {
  /** What it took off an invoice that was not paid yet. */
  readonly pre_payment_amount: number;
  /** Money given back outside Stripe. */
  readonly out_of_band_amount: number | null;
  /** Refunds it explains. */
  readonly refunds: readonly {
    readonly amount_refunded: number;
    readonly refund?: string | { readonly id: string } | null;
  }[];
  readonly voided_at: number | null;
  readonly lines: {
    readonly data: readonly StripeListedCreditNoteLineLike[];
    readonly has_more: boolean;
  };
}

/** A line of a credit note. */
export interface StripeListedCreditNoteLineLike {
  readonly id?: string;
  readonly amount: number;
  /** Line of the invoice it credits. */
  readonly invoice_line_item?: string | null;
  readonly taxes?: readonly StripeTaxAmountLike[] | null;
  readonly discount_amounts?: readonly { readonly amount: number }[] | null;
  readonly pretax_credit_amounts?: readonly { readonly amount: number }[] | null;
}

/** A payment of an invoice, as `invoicePayments.list` returns it. */
export interface StripeListedPaymentLike extends StripeInvoicePaymentLike {
  readonly invoice: string | { readonly id?: string };
}

/** A refund, as `refunds.list` returns it. */
export interface StripeListedRefundLike extends StripeRefundLike {
  readonly payment_intent: string | { readonly id: string } | null;
  readonly charge: string | { readonly id: string } | null;
  /** Says when a refund failed, once expanded. */
  readonly failure_balance_transaction?: string | { readonly created: number } | null;
}

/** A charge, as `charges.list` returns it. */
export interface StripeListedChargeLike {
  readonly id: string;
  readonly status: string;
  readonly captured: boolean;
  readonly created: number;
  readonly payment_intent: string | { readonly id: string } | null;
}

/** The part of the Stripe client used by {@link loadStripeVatReturn}. Pass your `Stripe` instance. */
export interface StripeVatReturnClient {
  readonly invoices: Omit<StripeInvoiceClient['invoices'], 'retrieve'> & {
    retrieve(
      id: string,
      params?: object,
      options?: StripeRequestOptionsLike,
    ): Promise<StripeListedInvoiceLike>;
    list(
      params: { created: { gte: number }; limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedInvoiceLike>;
  };
  readonly creditNotes: {
    list(
      params: { created?: { gte: number }; invoice?: string; limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedCreditNoteLike>;
    listLineItems(
      id: string,
      params: { limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedCreditNoteLineLike>;
  };
  readonly invoicePayments: {
    list(
      params: {
        created?: { gte: number };
        invoice?: string;
        payment?: { type: 'payment_intent'; payment_intent: string };
        limit: number;
      },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedPaymentLike>;
  };
  readonly refunds: {
    list(
      params: {
        created?: { gte: number };
        payment_intent?: string;
        charge?: string;
        expand?: string[];
        limit: number;
      },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedRefundLike>;
  };
  readonly charges: {
    list(
      params: { created: { gte: number; lt: number }; limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedChargeLike>;
  };
  readonly taxRates: StripeInvoiceClient['taxRates'];
}

/** A refund of an invoice. */
export interface InvoiceRefund {
  readonly id: string;
  readonly date: CalendarDate;
  readonly amount: number;
  readonly status: string | null;
  readonly failedOn: CalendarDate | null;
}

/** What Stripe holds about a period, by identifier of invoice. */
export interface StripeRecords {
  readonly invoices: ReadonlyMap<string, StripeListedInvoiceLike>;
  readonly lines: ReadonlyMap<string, readonly StripeInvoiceLineLike[]>;
  readonly notes: ReadonlyMap<string, readonly StripeListedCreditNoteLike[]>;
  readonly payments: ReadonlyMap<string, readonly VatMoney[]>;
  readonly refunds: ReadonlyMap<string, readonly InvoiceRefund[]>;
  readonly rates: ReadonlyMap<string, StripeTaxRateLike>;
  /** Charges and refunds of the period that belong to no invoice that was read. */
  readonly withoutInvoice: readonly string[];
}

const DAY = 86_400;
const REFUND_DETAILS = ['data.failure_balance_transaction'];
const startOf = (date: CalendarDate) => Date.parse(`${date}T00:00:00Z`) / 1000;
const idOf = (value: string | { readonly id?: string } | null | undefined) =>
  typeof value === 'string' ? value : (value?.id ?? '');

/** Day of a credit note. */
export const dayOfNote = (note: StripeCreditNoteLike): CalendarDate =>
  calendarDateFromUnixSeconds(note.effective_at ?? note.created);

/** Refund a credit note explains. */
export const refundOf = (link: StripeListedCreditNoteLike['refunds'][number]) => idOf(link.refund);

/** Payment intent of a payment or a refund. Old ones have a charge only. */
const sourceOf = (from: {
  readonly payment_intent?: string | { readonly id: string } | null;
  readonly charge?: string | { readonly id: string } | null;
}) => idOf(from.payment_intent ?? from.charge);

function failureOf({ failure_balance_transaction: failure }: StripeListedRefundLike) {
  return failure && typeof failure !== 'string'
    ? calendarDateFromUnixSeconds(failure.created)
    : null;
}

function group<Item>(items: Iterable<Item>, keyOf: (item: Item) => string): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}

/**
 * Reads everything the VAT of a period can depend on.
 *
 * Lists go up to now, not to the end of the period: a sale can be invoiced after the day its VAT was
 * due. They start before the period, by the day a document was made. A payment has the day of its
 * invoice there, even when it was paid much later.
 */
export async function readRecords(
  stripe: StripeVatReturnClient,
  period: { readonly start: CalendarDate; readonly end: CalendarDate },
  lookbackDays: number,
  request: StripeRequestOptionsLike,
): Promise<StripeRecords> {
  const isInPeriod = (date: CalendarDate | null) =>
    date !== null && date >= period.start && date <= period.end;
  const isDuring = (seconds: number | null) =>
    seconds !== null && isInPeriod(calendarDateFromUnixSeconds(seconds));
  const created = { gte: startOf(period.start) - lookbackDays * DAY };
  // A day more on each side, for the hours between French time and UTC.
  const during = { gte: startOf(period.start) - DAY, lt: startOf(period.end) + 2 * DAY };
  const [listed, listedNotes, listedPayments, listedRefunds, charges] = await Promise.all([
    collect(stripe.invoices.list({ created, limit: 100 }, request)),
    collect(stripe.creditNotes.list({ created, limit: 100 }, request)),
    collect(stripe.invoicePayments.list({ created, limit: 100 }, request)),
    collect(stripe.refunds.list({ created, expand: REFUND_DETAILS, limit: 100 }, request)),
    collect(stripe.charges.list({ created: during, limit: 100 }, request)),
  ]);
  const byId = <Item extends { readonly id?: string }>(items: readonly Item[]) =>
    new Map(items.map((item) => [item.id ?? '', item]));
  const invoices = byId(listed);
  const notes = byId(listedNotes);
  const payments = byId(listedPayments);
  const refunds = byId(listedRefunds);
  const addPayments = (items: readonly StripeListedPaymentLike[]) => {
    for (const item of items) payments.set(item.id, item);
  };

  /** Invoice each source paid. When it paid several, Stripe does not say which one a refund is for. */
  const invoiceOfSource = () => {
    const orderOf = ({ id, status_transitions: { paid_at: at } }: StripeListedPaymentLike) =>
      `${String(at ?? 0).padStart(12, '0')} ${id}`;
    const latestFirst = [...payments.values()]
      // Money received outside Stripe has no source.
      .filter((item) => item.status_transitions.paid_at !== null && sourceOf(item.payment) !== '')
      .sort((a, b) => (orderOf(a) < orderOf(b) ? 1 : -1));
    return new Map(latestFirst.map((item) => [sourceOf(item.payment), idOf(item.invoice)]));
  };
  /** Invoices a refund is for. A credit note says it better than the order of the payments. */
  const invoicesOfRefund = (refund: StripeListedRefundLike, first: ReadonlyMap<string, string>) => {
    const amounts = new Map<string, number>();
    let left = refund.amount;
    for (const note of notes.values()) {
      for (const link of note.status === 'void' ? [] : note.refunds) {
        if (refundOf(link) !== refund.id) continue;
        const invoice = idOf(note.invoice);
        amounts.set(invoice, (amounts.get(invoice) ?? 0) + link.amount_refunded);
        left -= link.amount_refunded;
      }
    }
    if (left > 0) {
      const invoice = first.get(sourceOf(refund)) ?? '';
      amounts.set(invoice, (amounts.get(invoice) ?? 0) + left);
    }
    return [...amounts].map(([invoice, amount]) => ({ invoice, amount }));
  };
  const refundsOfPeriod = [...refunds.values()].filter(
    (refund) => isDuring(refund.created) || isInPeriod(failureOf(refund)),
  );
  const known = invoiceOfSource();
  const unknown = refundsOfPeriod.flatMap(({ payment_intent: intent }) =>
    intent && !known.has(idOf(intent)) ? idOf(intent) : [],
  );
  await inBatches([...new Set(unknown)], async (intent) => {
    const payment = { type: 'payment_intent', payment_intent: intent } as const;
    const params = { payment, limit: 100 } as const;
    addPayments(await collect(stripe.invoicePayments.list(params, request)));
  });

  // Invoices made before the days looked at, and paid, refunded or corrected in the period.
  const refunded = invoiceOfSource();
  const older = new Set([
    ...[...payments.values()].flatMap((item) =>
      isDuring(item.status_transitions.paid_at) ? idOf(item.invoice) : [],
    ),
    ...refundsOfPeriod.flatMap((refund) =>
      invoicesOfRefund(refund, refunded).map(({ invoice }) => invoice),
    ),
    ...listedNotes.flatMap((note) =>
      isInPeriod(dayOfNote(note)) || isDuring(note.voided_at) ? idOf(note.invoice) : [],
    ),
  ]);
  const toRead = [...older].filter((id) => id !== '' && !invoices.has(id));
  await inBatches(toRead, async (invoice) => {
    invoices.set(invoice, await stripe.invoices.retrieve(invoice, {}, request));
    for (const note of await collect(stripe.creditNotes.list({ invoice, limit: 100 }, request))) {
      notes.set(note.id, note);
    }
    const params = { invoice, limit: 100 } as const;
    const own = await collect(stripe.invoicePayments.list(params, request));
    addPayments(own);
    for (const { payment } of own) {
      const { payment_intent: intent, charge } = payment;
      if (!intent && !charge) continue;
      const source = intent ? { payment_intent: idOf(intent) } : { charge: idOf(charge) };
      const details = { ...source, expand: REFUND_DETAILS, limit: 100 };
      for (const refund of await collect(stripe.refunds.list(details, request))) {
        refunds.set(refund.id, refund);
      }
    }
  });

  const lines = new Map([...invoices].map(([id, invoice]) => [id, invoice.lines.data]));
  const cut = [...invoices].filter(([, invoice]) => invoice.lines.has_more);
  await inBatches(cut, async ([id]) => {
    lines.set(id, await collect(stripe.invoices.listLineItems(id, { limit: 100 }, request)));
  });
  const cutNotes = [...notes.values()].filter((note) => note.lines.has_more);
  await inBatches(cutNotes, async (note) => {
    const data = await collect(stripe.creditNotes.listLineItems(note.id, { limit: 100 }, request));
    notes.set(note.id, { ...note, lines: { data, has_more: false } });
  });
  const taxed = [
    ...[...lines.values()].flat(),
    ...[...notes.values()].map(({ total_taxes: taxes }) => ({ taxes })),
  ];
  const rates = await loadTaxRates(stripe, taxed, request);

  const invoiceOf = invoiceOfSource();
  const money = [...payments.values()].flatMap((item) => {
    const { paid_at: paidAt } = item.status_transitions;
    if (!item.amount_paid || paidAt === null) return [];
    const date = calendarDateFromUnixSeconds(paidAt);
    return { invoice: idOf(item.invoice), date, amount: item.amount_paid };
  });
  const given = [...refunds.values()].flatMap((refund) =>
    invoicesOfRefund(refund, invoiceOf).map(({ invoice, amount }) => ({
      invoice,
      id: refund.id,
      date: calendarDateFromUnixSeconds(refund.created),
      amount,
      status: refund.status,
      failedOn: failureOf(refund),
    })),
  );
  // Also what is not paid yet: a direct debit takes days, and has an invoice from the start.
  const invoiced = new Set([...payments.values()].map(({ payment }) => sourceOf(payment)));
  const hasInvoice = (charge: StripeListedChargeLike) => {
    const source = idOf(charge.payment_intent) || charge.id;
    return charge.status === 'pending' ? invoiced.has(source) : invoiceOf.has(source);
  };
  return {
    invoices,
    lines,
    notes: group(notes.values(), (note) => idOf(note.invoice)),
    payments: group(money, ({ invoice }) => invoice),
    refunds: group(given, ({ invoice }) => invoice),
    rates: new Map(rates.map((rate) => [rate.id, rate])),
    withoutInvoice: [
      ...charges.filter(
        (charge) =>
          // A direct debit can succeed after the return is filed. It has the same day in the next one.
          (charge.status === 'pending' || (charge.status === 'succeeded' && charge.captured)) &&
          isDuring(charge.created) &&
          !hasInvoice(charge),
      ),
      ...given.filter(
        ({ invoice, status, date }) => invoice === '' && status === 'succeeded' && isInPeriod(date),
      ),
    ].map(({ id }) => id),
  };
}
