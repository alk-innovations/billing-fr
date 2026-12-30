import { type CalendarDate, calendarDateFromUnixSeconds, toCalendarDate } from '../core/dates.ts';
import { normalizeCurrency, sumAmounts } from '../core/money.ts';
import { chargedRate, treatmentWithoutVat } from '../invoicing/from-stripe.ts';
import {
  loadStripePayments,
  type StripeInvoicePaymentLike,
  type StripePaymentsClient,
  type StripeRefundLike,
} from '../invoicing/payments.ts';
import {
  collect,
  loadTaxRates,
  type StripeCreditNoteLike,
  type StripeInvoiceClient,
  type StripeInvoiceLike,
  type StripeInvoiceLineLike,
  type StripeTaxAmountLike,
} from '../invoicing/stripe-documents.ts';
import {
  dueOn,
  totalVatReturn,
  type VatDueOptions,
  type VatEntry,
  type VatMoney,
  type VatReturn,
  type VatSale,
  type VatSalePart,
  vatEntriesOf,
} from '../reporting/vat-return.ts';
import { OTHER_EU_MEMBER_STATES, resolveTerritory } from '../tax/territories/territories.ts';
import { TAX_RATE_METADATA_KEY } from './tax-rates.ts';
import type { StripeAddressLike, StripeRequestOptionsLike, StripeTaxRateLike } from './types.ts';

type Expandable = string | { readonly id: string };

/** An invoice, as `invoices.list` returns it. */
export interface StripeListedInvoiceLike extends StripeInvoiceLike {
  readonly status_transitions: StripeInvoiceLike['status_transitions'] & {
    readonly voided_at: number | null;
  };
  readonly lines: { readonly data: readonly StripeInvoiceLineLike[]; readonly has_more: boolean };
}

/** A credit note, as `creditNotes.list` returns it. */
export interface StripeListedCreditNoteLike extends StripeCreditNoteLike {
  /** Money given back outside Stripe. */
  readonly out_of_band_amount: number | null;
  readonly voided_at: number | null;
}

/** A payment of an invoice, as `invoicePayments.list` returns it. */
export interface StripeListedPaymentLike extends StripeInvoicePaymentLike {
  readonly invoice: Expandable;
}

/** A refund, as `refunds.list` returns it. */
export interface StripeListedRefundLike extends StripeRefundLike {
  readonly payment_intent: Expandable | null;
  readonly charge: Expandable | null;
}

/** Instants, in Unix seconds. */
interface CreatedRange {
  readonly gte: number;
  readonly lt: number;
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
      params: { created: CreatedRange; limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedInvoiceLike>;
  };
  readonly creditNotes: {
    list(
      params: { created: CreatedRange; limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedCreditNoteLike>;
  };
  readonly invoicePayments: {
    list(
      params: {
        created?: CreatedRange;
        invoice?: string;
        payment?: { type: 'payment_intent'; payment_intent: string };
        status: 'paid';
        limit: number;
      },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedPaymentLike>;
  };
  readonly refunds: {
    list(
      params: {
        created?: CreatedRange;
        payment_intent?: string;
        charge?: string;
        limit: number;
      },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeListedRefundLike>;
  };
  readonly taxRates: StripeInvoiceClient['taxRates'];
}

/** Why a document is not in the totals. */
export type VatReturnIssueCode =
  /** Not in euros. Convert it, and add it yourself. */
  | 'CURRENCY'
  /**
   * No VAT is charged, and nothing says why. Also a credit note made for an amount and not for lines:
   * Stripe then records no VAT on it.
   */
  | 'VAT_NOT_EXPLAINED'
  /**
   * A tax of a country outside the European Union, or of a member state while your settings say that you
   * charge French VAT. Also a tax rate without a country, for a customer of another member state.
   */
  | 'FOREIGN_TAX'
  /** The address of the customer does not say which territory it is in. */
  | 'UNKNOWN_TERRITORY'
  /** Its lines do not add up to its total, for example because of shipping costs. */
  | 'AMOUNTS_DIFFER'
  /** It is marked as paid, and Stripe does not say how or when. */
  | 'PAYMENT_NOT_FOUND';

/** A document left out of the totals. Handle each one by hand: the totals are wrong without it. */
export interface VatReturnIssue {
  readonly code: VatReturnIssueCode;
  /** Identifier in Stripe, `in_…` or `cn_…`. */
  readonly documentId: string;
}

/** Options of {@link loadStripeVatReturn}. */
export interface StripeVatReturnOptions extends VatDueOptions {
  /** First and last day of the return, in French time. */
  readonly start: CalendarDate;
  readonly end: CalendarDate;
  readonly stripeAccount?: string | null;
  /**
   * How many days before the period an unpaid invoice is still looked for. It matters for services
   * whose VAT is due without a payment. Defaults to 400, enough for a service of one year.
   */
  readonly lookbackDays?: number;
}

/** Totals of a period, and what could not be counted. */
export interface StripeVatReturn extends VatReturn {
  /** Every amount of the period, with the document it comes from. Keep them with the return. */
  readonly entries: readonly VatEntry[];
  /** Documents of the period that are **not** in the totals. */
  readonly issues: readonly VatReturnIssue[];
}

const DAY = 86_400;

/** Few requests at a time, since Stripe limits them. */
async function inBatches<Item, Result>(
  items: readonly Item[],
  run: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = [];
  for (let index = 0; index < items.length; index += 10) {
    results.push(...(await Promise.all(items.slice(index, index + 10).map(run))));
  }
  return results;
}

const idOf = (value: Expandable) => (typeof value === 'string' ? value : value.id);
const startOf = (date: CalendarDate) => Date.parse(`${date}T00:00:00Z`) / 1000;

/** Code of the territory of an address, or `null` when it does not say. */
function territoryOf(address: StripeAddressLike | null): string | null {
  const result = resolveTerritory({
    country: address?.country ?? '',
    postalCode: address?.postal_code ?? null,
  });
  return result.status === 'resolved' ? result.territory.code : null;
}

/** Territory whose VAT a tax rate charges, or `null` for a country it cannot be declared in. */
function jurisdictionOf(
  taxRate: StripeTaxRateLike,
  rate: string,
  customerTerritory: string | null,
  options: VatDueOptions,
): string | null {
  const isMemberState = (code: string | null) =>
    options.euConsumerSales?.taxedIn === 'customer_country' &&
    (OTHER_EU_MEMBER_STATES as readonly (string | null)[]).includes(code);
  const own = taxRate.metadata?.[TAX_RATE_METADATA_KEY]?.split(':')[2];
  const country = own ?? taxRate.country;
  // A rate without a country is a French one, unless it could be the one of the customer: 20% is also the
  // rate of Austria.
  if (!country) return isMemberState(customerTerritory) ? null : 'FR';
  if (country === 'FR' || country === 'MC') {
    // Stripe files the rates of overseas departments under France.
    const isOverseas = ['GP', 'MQ', 'RE'].includes(customerTerritory ?? '');
    return isOverseas && ['8.5', '2.1'].includes(rate) ? customerTerritory : 'FR';
  }
  if (['GP', 'MQ', 'RE'].includes(country)) return country;
  return isMemberState(country) ? country : null;
}

interface Amounts {
  readonly tax: StripeTaxAmountLike | undefined;
  readonly taxableAmount: number;
  readonly suppliedOn: CalendarDate;
}

interface PartContext {
  readonly rates: ReadonlyMap<string, StripeTaxRateLike>;
  readonly address: StripeAddressLike | null;
  readonly customerTaxExempt: string | null | undefined;
  readonly options: VatDueOptions;
}

function partOf(amounts: Amounts, context: PartContext): VatSalePart | VatReturnIssueCode {
  const { tax, taxableAmount, suppliedOn } = amounts;
  const taxRate = context.rates.get(tax?.tax_rate_details?.tax_rate ?? '');
  const territory = territoryOf(context.address);
  const rate = chargedRate(tax, taxRate);
  if (rate === null || !taxRate) {
    const treatment = treatmentWithoutVat(tax, taxRate, context.customerTaxExempt);
    if (!treatment) return 'VAT_NOT_EXPLAINED';
    if (!territory) return 'UNKNOWN_TERRITORY';
    return {
      treatment,
      jurisdiction: null,
      customerTerritory: territory,
      rate: '0',
      taxableAmount,
      taxAmount: 0,
      suppliedOn,
    };
  }
  const jurisdiction = jurisdictionOf(taxRate, rate, territory, context.options);
  if (!jurisdiction) return 'FOREIGN_TAX';
  return {
    treatment: 'taxable',
    jurisdiction,
    customerTerritory: territory ?? jurisdiction,
    rate,
    taxableAmount,
    taxAmount: tax?.amount ?? 0,
    suppliedOn,
  };
}

/** Lines of an invoice, with the VAT Stripe charged on each. */
function amountsOf(lines: readonly StripeInvoiceLineLike[]): Amounts[] {
  return lines.flatMap((line): Amounts[] => {
    const { start, end } = line.period;
    // A period ends where the next one starts: at midnight, its last day is the day before.
    const suppliedOn = calendarDateFromUnixSeconds(Math.max(start, end - 1));
    const taxes = line.taxes ?? [];
    if (taxes.length > 0) {
      return taxes.map((tax) => ({ tax, taxableAmount: tax.taxable_amount ?? 0, suppliedOn }));
    }
    const reductions = [...(line.discount_amounts ?? []), ...(line.pretax_credit_amounts ?? [])];
    // A discount is listed in both.
    const discounts = line.pretax_credit_amounts?.length ? line.pretax_credit_amounts : reductions;
    const taxableAmount = line.amount - sumAmounts(discounts.map(({ amount }) => amount));
    return taxableAmount === 0 ? [] : [{ tax: undefined, taxableAmount, suppliedOn }];
  });
}

/** Stripe may round VAT on the total rather than on each line: puts the difference on one line. */
function matchTotals(amounts: Amounts[], totals: readonly StripeTaxAmountLike[]): Amounts[] {
  const rateOf = (tax: StripeTaxAmountLike | undefined) => tax?.tax_rate_details?.tax_rate;
  const result = [...amounts];
  for (const total of totals) {
    const own = result.filter(({ tax }) => tax && rateOf(tax) === rateOf(total));
    const largest = [...own].sort(
      (a, b) => Math.abs(b.taxableAmount) - Math.abs(a.taxableAmount),
    )[0];
    if (!largest?.tax) continue;
    const missingTax = total.amount - sumAmounts(own.map(({ tax }) => tax?.amount ?? 0));
    const missingNet =
      total.taxable_amount === null
        ? -missingTax
        : total.taxable_amount - sumAmounts(own.map(({ taxableAmount }) => taxableAmount));
    result[result.indexOf(largest)] = {
      ...largest,
      tax: { ...largest.tax, amount: largest.tax.amount + missingTax },
      taxableAmount: largest.taxableAmount + missingNet,
    };
  }
  return result;
}

const dayOf = (note: StripeCreditNoteLike): CalendarDate =>
  calendarDateFromUnixSeconds(note.effective_at ?? note.created);

const issueDayOf = (invoice: StripeInvoiceLike): CalendarDate =>
  calendarDateFromUnixSeconds(invoice.effective_at ?? invoice.status_transitions.finalized_at ?? 0);

function saleOf(
  document: {
    readonly id: string;
    readonly livemode: boolean;
    readonly currency: string;
    readonly total: number;
    readonly issuedOn: CalendarDate;
    readonly corrects?: CalendarDate;
  },
  amounts: readonly Amounts[],
  context: PartContext,
): VatSale | VatReturnIssueCode {
  const { id, livemode, currency, total, issuedOn, corrects } = document;
  if (normalizeCurrency(currency) !== 'EUR') return 'CURRENCY';
  const parts: VatSalePart[] = [];
  for (const item of amounts) {
    const part = partOf(item, context);
    if (typeof part === 'string') return part;
    parts.push(part);
  }
  const sum = sumAmounts(parts.flatMap((part) => [part.taxableAmount, part.taxAmount]));
  if (sum !== total) return 'AMOUNTS_DIFFER';
  return { id, livemode, currency: 'EUR', issuedOn, parts, ...(corrects && { corrects }) };
}

/** Whether an invoice was settled by the end of the period, without a payment that says how. */
function unexplainedPayment(
  invoice: StripeInvoiceLike,
  money: readonly VatMoney[],
  end: CalendarDate,
): boolean {
  if (invoice.status !== 'paid' || invoice.total <= 0) return false;
  const { paid_at: paidAt } = invoice.status_transitions;
  // Its payment is not read when it came after the period.
  if (paidAt !== null && calendarDateFromUnixSeconds(paidAt) > end) return false;
  const credit = (balance: number | null) => Math.max(0, -(balance ?? 0));
  const debt = (balance: number | null) => Math.max(0, balance ?? 0);
  const received = sumAmounts(money.map(({ amount }) => Math.max(0, amount)));
  const expected =
    invoice.total -
    invoice.pre_payment_credit_notes_amount -
    // Paid by the credit of the customer, which counted for less when it was given.
    (credit(invoice.starting_balance) - credit(invoice.ending_balance)) +
    // A debt of an earlier invoice, paid with this one.
    (debt(invoice.starting_balance) - debt(invoice.ending_balance));
  return received !== expected;
}

/**
 * Totals the VAT to declare for a period from what Stripe recorded: invoices, credit notes, payments
 * and refunds. Only reads.
 *
 * It reads the VAT that was really charged. It does not check that the rates were right.
 *
 * **Look at `issues` first**: these documents are not in the totals.
 *
 * What is never seen: payments without an invoice, disputes, and your purchases.
 *
 * @example
 * ```ts
 * const vat = await loadStripeVatReturn(stripe, {
 *   start: '2027-01-01',
 *   end: '2027-01-31',
 *   vatDueOn: 'receipt',
 * });
 * if (vat.issues.length === 0) console.table(vat.frenchReturn);
 * ```
 */
export async function loadStripeVatReturn(
  stripe: StripeVatReturnClient,
  options: StripeVatReturnOptions,
): Promise<StripeVatReturn> {
  const { stripeAccount, lookbackDays = 400 } = options;
  const start = toCalendarDate(options.start);
  const end = toCalendarDate(options.end);
  const request: StripeRequestOptionsLike = stripeAccount ? { stripeAccount } : {};
  const isInPeriod = (date: CalendarDate) => date >= start && date <= end;
  // Two days more, for the hours between French time and UTC.
  const created = { gte: startOf(start) - lookbackDays * DAY, lt: startOf(end) + 2 * DAY };
  const [invoices, creditNotes, payments, refunds] = await Promise.all([
    collect(stripe.invoices.list({ created, limit: 100 }, request)),
    collect(stripe.creditNotes.list({ created, limit: 100 }, request)),
    collect(stripe.invoicePayments.list({ created, status: 'paid', limit: 100 }, request)),
    collect(stripe.refunds.list({ created, limit: 100 }, request)),
  ]);

  const known = new Map(invoices.map((invoice) => [invoice.id ?? '', invoice]));
  const older = new Set<string>();
  const money = new Map<string, VatMoney[]>();
  const addMoney = (invoiceId: string, item: VatMoney) => {
    if (!known.has(invoiceId)) {
      if (isInPeriod(item.date)) older.add(invoiceId);
      return;
    }
    money.set(invoiceId, [...(money.get(invoiceId) ?? []), item]);
  };

  const bySource = new Map<string, StripeListedPaymentLike[]>();
  for (const payment of payments) {
    const { paid_at: paidAt } = payment.status_transitions;
    if (!payment.amount_paid || paidAt === null) continue;
    addMoney(idOf(payment.invoice), {
      date: calendarDateFromUnixSeconds(paidAt),
      amount: payment.amount_paid,
    });
    // Old payments have a charge only.
    const source = payment.payment.payment_intent ?? payment.payment.charge;
    if (source) bySource.set(idOf(source), [...(bySource.get(idOf(source)) ?? []), payment]);
  }
  const given = refunds.flatMap((refund) => {
    const intent = refund.payment_intent && idOf(refund.payment_intent);
    const source = intent ?? (refund.charge && idOf(refund.charge));
    if (refund.status !== 'succeeded' || !source) return [];
    const { created: at, amount } = refund;
    return { date: calendarDateFromUnixSeconds(at), amount: -amount, intent, source };
  });
  // Payments from before the days looked at.
  const unknown = given.flatMap(({ date, intent, source }) =>
    intent && isInPeriod(date) && !bySource.has(source) ? intent : [],
  );
  await inBatches([...new Set(unknown)], async (intent) => {
    const payment = { type: 'payment_intent', payment_intent: intent } as const;
    const params = { payment, status: 'paid', limit: 100 } as const;
    bySource.set(intent, await collect(stripe.invoicePayments.list(params, request)));
  });
  // When one payment covers several invoices, Stripe does not say which one a refund is for.
  const orderOf = ({ id, status_transitions: { paid_at: at } }: StripeListedPaymentLike) =>
    `${String(at ?? 0).padStart(12, '0')} ${id}`;
  for (const { date, amount, source } of given) {
    const paid = bySource.get(source) ?? [];
    const first = [...paid].sort((a, b) => (orderOf(a) < orderOf(b) ? -1 : 1))[0];
    if (first) addMoney(idOf(first.invoice), { date, amount });
  }

  const notes = new Map<string, StripeListedCreditNoteLike[]>();
  for (const note of creditNotes) {
    const invoiceId = typeof note.invoice === 'string' ? note.invoice : (note.invoice.id ?? '');
    notes.set(invoiceId, [...(notes.get(invoiceId) ?? []), note]);
    const date = dayOf(note);
    if (!known.has(invoiceId) && isInPeriod(date)) older.add(invoiceId);
    if (note.out_of_band_amount && note.status !== 'void') {
      addMoney(invoiceId, { date, amount: -note.out_of_band_amount });
    }
  }

  // Invoices from before the days looked at, paid or corrected in the period.
  await inBatches([...older], async (id) => {
    const [invoice, paid] = await Promise.all([
      stripe.invoices.retrieve(id, {}, request),
      loadStripePayments(stripe satisfies StripePaymentsClient, id, {
        stripeAccount: stripeAccount ?? null,
      }),
    ]);
    const outside = (notes.get(id) ?? []).flatMap((note) =>
      note.out_of_band_amount && note.status !== 'void'
        ? { date: dayOf(note), amount: -note.out_of_band_amount }
        : [],
    );
    known.set(id, invoice);
    money.set(id, [...paid, ...outside]);
  });

  const issued = [...known].filter(
    ([, invoice]) => invoice.status !== 'draft' && invoice.status_transitions.finalized_at !== null,
  );
  const linesOf = new Map(issued.map(([id, { lines }]) => [id, lines.data]));
  const cut = issued.filter(([, { lines }]) => lines.has_more);
  await inBatches(cut, async ([id]) => {
    linesOf.set(id, await collect(stripe.invoices.listLineItems(id, { limit: 100 }, request)));
  });
  const taxed = [
    ...[...linesOf.values()].flat(),
    ...creditNotes.map(({ total_taxes: taxes }) => ({ taxes })),
  ];
  const rates = new Map(
    (await loadTaxRates(stripe, taxed, request)).map((rate) => [rate.id, rate] as const),
  );

  const entries: VatEntry[] = [];
  const issues: VatReturnIssue[] = [];
  /** Adds what a document makes due. When it was voided later, takes it back on that day. */
  const add = (due: readonly VatEntry[], voidedAt: number | null) => {
    if (voidedAt === null) return entries.push(...due);
    const voidedOn = calendarDateFromUnixSeconds(voidedAt);
    for (const entry of due) {
      if (entry.date > voidedOn) continue;
      // Voided in the same period, it was never declared.
      if (voidedOn > end) entries.push(entry);
      else if (entry.date < start) {
        const { taxableAmount, taxAmount, date: corrects } = entry;
        entries.push({
          ...entry,
          date: voidedOn,
          corrects,
          taxableAmount: -taxableAmount,
          taxAmount: -taxAmount,
        });
      }
    }
  };
  for (const [id, invoice] of issued) {
    const received = money.get(id) ?? [];
    const lines = linesOf.get(id) ?? [];
    const context: PartContext = {
      rates,
      address: invoice.customer_address,
      customerTaxExempt: invoice.customer_tax_exempt,
      options,
    };
    const issuedOn = issueDayOf(invoice);
    const amounts = matchTotals(amountsOf(lines), invoice.total_taxes ?? []);
    const { livemode, currency } = invoice;
    // A negative invoice credits the balance of the customer. It corrects itself, on its own date.
    const corrects = invoice.total < 0 ? { corrects: issuedOn } : {};
    const sale = saleOf(
      { id, livemode, currency, total: invoice.total, issuedOn, ...corrects },
      amounts,
      context,
    );
    const { voided_at: voidedAt } = invoice.status_transitions;
    const isConcerned =
      isInPeriod(issuedOn) ||
      (voidedAt !== null && isInPeriod(calendarDateFromUnixSeconds(voidedAt))) ||
      received.some(({ date }) => isInPeriod(date)) ||
      amounts.some(({ suppliedOn }) => isInPeriod(suppliedOn));
    if (typeof sale === 'string') {
      if (isConcerned) issues.push({ code: sale, documentId: id });
    } else if (unexplainedPayment(invoice, received, end)) {
      if (isConcerned) issues.push({ code: 'PAYMENT_NOT_FOUND', documentId: id });
    } else {
      add(vatEntriesOf(sale, received, options), voidedAt);
    }

    // Where VAT is due on receipt, only the money given back counts.
    const isByMoney =
      typeof sale !== 'string' && sale.parts.every((part) => dueOn(part, options) === 'receipt');
    if (isByMoney) continue;
    const suppliedOn =
      amounts
        .map((item) => item.suppliedOn)
        .sort()
        .at(-1) ?? issuedOn;
    for (const note of notes.get(id) ?? []) {
      const date = dayOf(note);
      const isVoidedNow =
        note.voided_at !== null && isInPeriod(calendarDateFromUnixSeconds(note.voided_at));
      if (!isInPeriod(date) && !isVoidedNow) continue;
      const taxes = note.total_taxes ?? [];
      const credited =
        taxes.length === 0
          ? 'VAT_NOT_EXPLAINED'
          : saleOf(
              {
                id: note.id,
                livemode,
                currency,
                total: -note.total,
                issuedOn: date,
                corrects: options.vatDueOn === 'debit' ? issuedOn : suppliedOn,
              },
              taxes.map((tax) => ({
                tax: { ...tax, amount: -tax.amount },
                taxableAmount: -(tax.taxable_amount ?? 0),
                suppliedOn,
              })),
              context,
            );
      if (typeof credited === 'string') issues.push({ code: credited, documentId: note.id });
      else add(vatEntriesOf(credited, [], options), note.voided_at);
    }
  }
  const inPeriod = entries.filter(({ date }) => isInPeriod(date));
  return { ...totalVatReturn(inPeriod, { start, end }), entries: inPeriod, issues };
}
