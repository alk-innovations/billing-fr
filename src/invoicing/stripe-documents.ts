import type {
  StripeAddressLike,
  StripeRequestOptionsLike,
  StripeTaxRateLike,
} from '../stripe/types.ts';

/** Tax of a line or of a document. */
export interface StripeTaxAmountLike {
  readonly amount: number;
  readonly tax_behavior: string;
  readonly tax_rate_details: { readonly tax_rate: string } | null;
  readonly taxability_reason: string;
  readonly taxable_amount: number | null;
}

/** A discount or a credit on a line. */
export interface StripeAmountLike {
  readonly amount: number;
}

/** Where a line of an invoice comes from. */
export interface StripeLineParentLike {
  readonly subscription_item_details?: { readonly proration?: boolean } | null;
  readonly invoice_item_details?: { readonly proration?: boolean } | null;
}

/**
 * Whether a line gives back the unused time of an earlier sale, for example after a downgrade. Stripe
 * keeps the VAT of that sale, which may differ from the VAT of the other lines.
 */
export const isProrationCredit = ({
  amount,
  parent,
}: {
  readonly amount: number;
  readonly parent?: StripeLineParentLike | null;
}) =>
  amount < 0 &&
  Boolean(parent?.subscription_item_details?.proration || parent?.invoice_item_details?.proration);

/** A line of an invoice. */
export interface StripeInvoiceLineLike {
  readonly id: string;
  readonly amount: number;
  readonly description: string | null;
  readonly quantity: number | null;
  /** Only exists in recent versions of the API. */
  readonly quantity_decimal?: { toString(): string } | null;
  readonly discount_amounts: readonly StripeAmountLike[] | null;
  readonly pretax_credit_amounts?: readonly (StripeAmountLike & { readonly type: string })[] | null;
  readonly taxes: readonly StripeTaxAmountLike[] | null;
  readonly period: { readonly start: number; readonly end: number };
  readonly parent?: StripeLineParentLike | null;
}

/** An invoice. */
export interface StripeInvoiceLike {
  /** Missing from a preview, which is not an invoice yet. */
  readonly id?: string;
  readonly number: string | null;
  readonly status: string | null;
  readonly livemode: boolean;
  readonly currency: string;
  readonly total: number;
  readonly amount_remaining: number;
  readonly starting_balance: number;
  readonly ending_balance: number | null;
  readonly pre_payment_credit_notes_amount: number;
  readonly due_date: number | null;
  readonly effective_at: number | null;
  readonly status_transitions: {
    readonly finalized_at: number | null;
    readonly paid_at: number | null;
  };
  readonly customer_name: string | null;
  readonly customer_tax_exempt?: string | null;
  readonly customer_address: StripeAddressLike | null;
  readonly customer_tax_ids?:
    | readonly {
        readonly type: string;
        readonly value: string | null;
      }[]
    | null;
  readonly shipping_cost: { readonly amount_total: number } | null;
  readonly total_taxes: readonly StripeTaxAmountLike[] | null;
}

/** A line of a credit note. */
export interface StripeCreditNoteLineLike {
  readonly id: string;
  readonly amount: number;
  readonly description: string | null;
  readonly quantity: number | null;
  readonly discount_amounts: readonly StripeAmountLike[];
  readonly pretax_credit_amounts?: readonly (StripeAmountLike & { readonly type: string })[] | null;
  readonly taxes: readonly StripeTaxAmountLike[] | null;
}

/** A credit note. */
export interface StripeCreditNoteLike {
  readonly id: string;
  readonly number: string;
  readonly status: string;
  readonly livemode: boolean;
  readonly currency: string;
  readonly created: number;
  readonly effective_at: number | null;
  readonly total: number;
  readonly invoice: string | { readonly id?: string };
  readonly shipping_cost: { readonly amount_total: number } | null;
  readonly total_taxes: readonly StripeTaxAmountLike[] | null;
}

/** Everything the mapping of an invoice reads from Stripe. */
export interface StripeInvoiceDocument {
  readonly type: 'invoice';
  readonly invoice: StripeInvoiceLike;
  /** Every line, not only the ones embedded in the invoice. */
  readonly lines: readonly StripeInvoiceLineLike[];
  /** Tax rates the lines refer to: a line only holds their identifiers. */
  readonly taxRates: readonly StripeTaxRateLike[];
  readonly stripeAccount: string | null;
}

/** Everything the mapping of a credit note reads from Stripe. */
export interface StripeCreditNoteDocument {
  readonly type: 'credit_note';
  readonly creditNote: StripeCreditNoteLike;
  /** Invoice the credit note corrects. */
  readonly invoice: StripeInvoiceLike;
  readonly lines: readonly StripeCreditNoteLineLike[];
  readonly taxRates: readonly StripeTaxRateLike[];
  readonly stripeAccount: string | null;
}

/** The part of the Stripe client used by {@link loadStripeInvoice}. */
export interface StripeInvoiceClient {
  readonly invoices: {
    retrieve(
      id: string,
      params?: object,
      options?: StripeRequestOptionsLike,
    ): Promise<StripeInvoiceLike>;
    listLineItems(
      id: string,
      params?: { limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeInvoiceLineLike>;
  };
  readonly taxRates: {
    retrieve(
      id: string,
      params?: object,
      options?: StripeRequestOptionsLike,
    ): Promise<StripeTaxRateLike>;
  };
}

/** The part of the Stripe client used by {@link loadStripeCreditNote}. */
export interface StripeCreditNoteClient extends StripeInvoiceClient {
  readonly creditNotes: {
    retrieve(
      id: string,
      params?: object,
      options?: StripeRequestOptionsLike,
    ): Promise<StripeCreditNoteLike>;
    listLineItems(
      id: string,
      params?: { limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeCreditNoteLineLike>;
  };
}

/** Options of the loaders. */
export interface LoadStripeDocumentOptions {
  /** Connected account that owns the document. */
  readonly stripeAccount?: string | null;
}

/**
 * Reads a whole list. Each item is kept once: Stripe repeats the last invoice payment of a page at the
 * top of the next one.
 *
 * @internal
 */
export async function collect<Item extends { readonly id?: string | undefined }>(
  items: AsyncIterable<Item>,
): Promise<Item[]> {
  const all: Item[] = [];
  const seen = new Set<string>();
  for await (const item of items) {
    if (item.id !== undefined) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
    }
    all.push(item);
  }
  return all;
}

const AT_ONCE = 4;

/**
 * Runs few requests at a time: Stripe limits them, and the payments of the application share the limit.
 *
 * @internal
 */
export async function inBatches<Item, Result>(
  items: readonly Item[],
  run: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = [];
  for (let index = 0; index < items.length; index += AT_ONCE) {
    results.push(...(await Promise.all(items.slice(index, index + AT_ONCE).map(run))));
  }
  return results;
}

/** @internal */
export async function loadTaxRates(
  stripe: Pick<StripeInvoiceClient, 'taxRates'>,
  lines: readonly { readonly taxes: readonly StripeTaxAmountLike[] | null }[],
  options: StripeRequestOptionsLike,
): Promise<StripeTaxRateLike[]> {
  const ids = new Set(
    lines.flatMap((line) =>
      (line.taxes ?? []).flatMap(({ tax_rate_details: details }) => details?.tax_rate ?? []),
    ),
  );
  return inBatches([...ids], (id) => stripe.taxRates.retrieve(id, {}, options));
}

const requestOptions = (options: LoadStripeDocumentOptions): StripeRequestOptionsLike =>
  options.stripeAccount ? { stripeAccount: options.stripeAccount } : {};

/**
 * Reads an invoice, all its lines and their tax rates from Stripe. Only reads.
 *
 * @example
 * ```ts
 * const document = await loadStripeInvoice(stripe, 'in_123');
 * const result = mapStripeDocument(document, { seller, scope: 'B2B' });
 * ```
 */
export async function loadStripeInvoice(
  stripe: StripeInvoiceClient,
  invoiceId: string,
  options: LoadStripeDocumentOptions = {},
): Promise<StripeInvoiceDocument> {
  const request = requestOptions(options);
  const [invoice, lines] = await Promise.all([
    stripe.invoices.retrieve(invoiceId, {}, request),
    collect(stripe.invoices.listLineItems(invoiceId, { limit: 100 }, request)),
  ]);
  return {
    type: 'invoice',
    invoice,
    lines,
    taxRates: await loadTaxRates(stripe, lines, request),
    stripeAccount: options.stripeAccount ?? null,
  };
}

/** Reads a credit note, its lines, their tax rates and its invoice from Stripe. Only reads. */
export async function loadStripeCreditNote(
  stripe: StripeCreditNoteClient,
  creditNoteId: string,
  options: LoadStripeDocumentOptions = {},
): Promise<StripeCreditNoteDocument> {
  const request = requestOptions(options);
  const [creditNote, lines] = await Promise.all([
    stripe.creditNotes.retrieve(creditNoteId, {}, request),
    collect(stripe.creditNotes.listLineItems(creditNoteId, { limit: 100 }, request)),
  ]);
  const invoiceId =
    typeof creditNote.invoice === 'string' ? creditNote.invoice : (creditNote.invoice.id ?? '');
  const [invoice, taxRates] = await Promise.all([
    stripe.invoices.retrieve(invoiceId, {}, request),
    loadTaxRates(stripe, lines, request),
  ]);
  return {
    type: 'credit_note',
    creditNote,
    invoice,
    lines,
    taxRates,
    stripeAccount: options.stripeAccount ?? null,
  };
}
