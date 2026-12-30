import {
  type CalendarDate,
  calendarDateFromUnixSeconds,
  laterOf,
  toCalendarDate,
} from '../core/dates.ts';
import { divideRoundHalfUp } from '../core/decimal.ts';
import { BillingFRError } from '../core/errors.ts';
import { allocateAmount, normalizeCurrency, sumAmounts } from '../core/money.ts';
import { chargedRate, treatmentWithoutVat } from '../invoicing/from-stripe.ts';
import type {
  StripeInvoiceLike,
  StripeInvoiceLineLike,
  StripeTaxAmountLike,
} from '../invoicing/stripe-documents.ts';
import {
  correctableEntries,
  creditEntriesOf,
  dueOn,
  entriesByPart,
  isSameVat,
  splitPart,
  totalVatReturn,
  type VatDueOptions,
  type VatEntry,
  type VatMoney,
  type VatReturn,
  type VatSale,
  type VatSalePart,
} from '../reporting/vat-return.ts';
import { OTHER_EU_MEMBER_STATES, resolveTerritory } from '../tax/territories/territories.ts';
import { TAX_RATE_METADATA_KEY } from './tax-rates.ts';
import type { StripeAddressLike, StripeRequestOptionsLike, StripeTaxRateLike } from './types.ts';
import {
  dayOfNote,
  type InvoiceRefund,
  readRecords,
  refundOf,
  type StripeListedCreditNoteLike,
  type StripeListedCreditNoteLineLike,
  type StripeListedInvoiceLike,
  type StripeVatReturnClient,
} from './vat-records.ts';

/** Why something is not in the totals. */
export type VatReturnIssueCode =
  /** Not in euros. Convert it, and add it yourself. */
  | 'CURRENCY'
  /**
   * No VAT is charged, and nothing says why. Also a credit note made for an amount and not for lines:
   * Stripe then records no VAT on it, or does not say which of two services it is for.
   */
  | 'VAT_NOT_EXPLAINED'
  /**
   * A tax of a country outside the European Union, or of a member state while your settings say that you
   * charge French VAT. Also a tax rate without a country, for a customer of another member state.
   */
  | 'FOREIGN_TAX'
  /** No VAT is charged, and the address does not say which country the customer is in. */
  | 'UNKNOWN_TERRITORY'
  /** Its lines do not add up to its total, for example because of shipping costs. */
  | 'AMOUNTS_DIFFER'
  /** It is marked as paid, and Stripe does not say how or when. */
  | 'PAYMENT_NOT_FOUND'
  /** A payment or a refund without an invoice, or whose invoice is older than `lookbackDays`. */
  | 'PAYMENT_WITHOUT_INVOICE'
  /** A refund that no credit note explains, where only a credit note takes VAT back. */
  | 'REFUND_WITHOUT_CREDIT_NOTE'
  /** A refund that has not succeeded yet. It counts on its own date once it has. */
  | 'REFUND_PENDING'
  /** A refund of an earlier period failed in this one. Its VAT was taken back, and is due again. */
  | 'REFUND_FAILED';

/** Something left out of the totals. Handle each one by hand: the totals are wrong without it. */
export interface VatReturnIssue {
  readonly code: VatReturnIssueCode;
  /** Identifier in Stripe: an invoice, a credit note, a refund or a charge. */
  readonly documentId: string;
}

/** Options of {@link loadStripeVatReturn}. */
export interface StripeVatReturnOptions extends VatDueOptions {
  /** First and last day of the return, in French time. */
  readonly start: CalendarDate;
  readonly end: CalendarDate;
  readonly stripeAccount?: string | null;
  /**
   * How many days before the period invoices are read from. It must be longer than your longest service,
   * and than the longest time a customer takes to pay. Defaults to 400.
   */
  readonly lookbackDays?: number;
}

/** Totals of a period, and what could not be counted. */
export interface StripeVatReturn extends VatReturn {
  /** Every amount of the period, with the document it comes from. Keep them with the return. */
  readonly entries: readonly VatEntry[];
  /** What is **not** in the totals, and should be looked at. */
  readonly issues: readonly VatReturnIssue[];
  /**
   * VAT of documents made in this period, that was due before it: a service invoiced after its end, or a
   * document with an earlier date. **Not** in the totals. It belongs to the earlier return: check that
   * it was there.
   */
  readonly dueEarlier: readonly VatEntry[];
}

/** Country or territory of an address, or `null` when it does not say. */
function territoryOf(address: StripeAddressLike | null): string | null {
  const country = address?.country ?? '';
  const result = resolveTerritory({ country, postalCode: address?.postal_code ?? null });
  if (result.status === 'resolved') return result.territory.code;
  const isKnown =
    (result.status === 'incomplete' || result.status === 'invalid') &&
    ('missing' in result ? result.missing : result.field) === 'postalCode';
  // The country is enough to know where to declare. Only the engine needs more.
  return isKnown ? country.trim().toUpperCase() : null;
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
  /** For a credit note without VAT, the largest tax of its invoice at the same rate. */
  readonly billed?: StripeTaxAmountLike | undefined;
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
  // The VAT of small lines can round to nothing on each one, but not on their sum.
  // The invoice then says if the rate was applied.
  const rate = chargedRate(tax?.amount ? tax : (amounts.billed ?? tax), taxRate);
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

/** What is left of a line after its discounts. */
function netOf(line: StripeListedCreditNoteLineLike): number {
  // A discount is listed in both.
  const discounts = line.pretax_credit_amounts?.length
    ? line.pretax_credit_amounts
    : (line.discount_amounts ?? []);
  return sumAmounts([line.amount, ...discounts.map(({ amount }) => -amount)]);
}

/** A period ends where the next one starts: at midnight, its last day is the day before. */
const lastDayOf = ({ period: { start, end } }: StripeInvoiceLineLike): CalendarDate =>
  calendarDateFromUnixSeconds(Math.max(start, end - 1));

/** Lines of an invoice, with the VAT Stripe charged on each. */
function amountsOf(lines: readonly StripeInvoiceLineLike[]): Amounts[] {
  return lines.flatMap((line): Amounts[] => {
    const suppliedOn = lastDayOf(line);
    const taxes = line.taxes ?? [];
    if (taxes.length > 0) {
      return taxes.map((tax) => ({ tax, taxableAmount: tax.taxable_amount ?? 0, suppliedOn }));
    }
    const taxableAmount = netOf(line);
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

/**
 * Splits a credited amount by service, from the lines of the credit note.
 *
 * @param rate - Tax rate of the amount. Without one, the lines have no VAT.
 * @returns `null` when the lines do not say which services they credit.
 */
function creditedServices(
  note: StripeListedCreditNoteLike,
  credit: VatSalePart,
  rate: string | undefined,
  lastDays: ReadonlyMap<string, CalendarDate>,
): VatSalePart[] | null {
  const services = new Map<CalendarDate, VatSalePart>();
  let count = 0;
  for (const line of note.lines.data) {
    const taxes = (line.taxes ?? []).filter((tax) => tax.tax_rate_details?.tax_rate === rate);
    const amounts = rate
      ? taxes.map((tax) => ({ taxable: tax.taxable_amount ?? 0, tax: tax.amount }))
      : [{ taxable: netOf(line), tax: 0 }];
    if (amounts.length === 0) continue;
    const suppliedOn = lastDays.get(line.invoice_line_item ?? '');
    if (suppliedOn === undefined) return null;
    count += 1;
    const known = services.get(suppliedOn) ?? { ...credit, taxableAmount: 0, taxAmount: 0 };
    services.set(suppliedOn, {
      ...known,
      suppliedOn,
      taxableAmount: sumAmounts([known.taxableAmount, ...amounts.map(({ taxable }) => -taxable)]),
      taxAmount: sumAmounts([known.taxAmount, ...amounts.map(({ tax }) => -tax)]),
    });
  }
  const [largest, ...others] = [...services.values()].sort(
    (a, b) => Math.abs(b.taxableAmount) - Math.abs(a.taxableAmount),
  );
  if (!largest) return null;
  // Stripe can round on the total and not on each line: a cent for each line at most.
  const missing = (amountOf: (part: VatSalePart) => number) =>
    sumAmounts([amountOf(credit), ...[largest, ...others].map((part) => -amountOf(part))]);
  const taxable = missing((part) => part.taxableAmount);
  const tax = missing((part) => part.taxAmount);
  if (Math.abs(taxable) > count || Math.abs(tax) > count) return null;
  return [
    {
      ...largest,
      taxableAmount: sumAmounts([largest.taxableAmount, taxable]),
      taxAmount: sumAmounts([largest.taxAmount, tax]),
    },
    ...others,
  ];
}

/** Gives a credited amount to the services with the same VAT, when its lines do not name them. */
function sharedServices(
  sale: VatSale,
  credit: VatSalePart,
  options: VatDueOptions,
): VatSalePart[] | VatReturnIssueCode {
  const same = sale.parts.filter((item) => isSameVat(item, credit));
  const billed = new Map<CalendarDate, number>();
  for (const { suppliedOn, taxableAmount } of same) {
    billed.set(suppliedOn, sumAmounts([billed.get(suppliedOn) ?? 0, taxableAmount]));
  }
  const isWhole = sumAmounts([...billed.values()]) === -credit.taxableAmount;
  const rules = new Set(same.map((part) => dueOn(part, options)));
  // Each service gets a share. Do not guess when the day of the service matters.
  if (!isWhole && billed.size > 1 && (rules.size > 1 || rules.has('supply'))) {
    return 'VAT_NOT_EXPLAINED';
  }
  const days = [...billed.keys()];
  const weights = [...billed.values()];
  const gross = sumAmounts([credit.taxableAmount, credit.taxAmount]);
  if (gross === 0 || sumAmounts(weights) === 0) return [credit];
  return splitPart(credit, allocateAmount(gross, weights)).map((part, index) => ({
    ...part,
    suppliedOn: days[index] ?? credit.suppliedOn,
  }));
}

/** What a credit note takes back, with negative amounts. */
function creditOf(
  note: StripeListedCreditNoteLike,
  invoice: StripeListedInvoiceLike,
  sale: VatSale | VatReturnIssueCode,
  invoiceLines: readonly StripeInvoiceLineLike[],
  context: PartContext,
): VatSale | VatReturnIssueCode {
  const date = dayOfNote(note);
  const lastDays = new Map(invoiceLines.map((line) => [line.id, lastDayOf(line)]));
  const suppliedOn = [...lastDays.values()].reduce(laterOf, issueDayOf(invoice));
  const billedAt = (rate: string | undefined) =>
    invoiceLines
      .flatMap((line) => line.taxes ?? [])
      .filter((tax) => tax.tax_rate_details?.tax_rate === rate)
      .sort((a, b) => Math.abs(b.taxable_amount ?? 0) - Math.abs(a.taxable_amount ?? 0))[0];
  const placed = (credit: VatSalePart, rate?: string) =>
    creditedServices(note, credit, rate, lastDays) ??
    (typeof sale === 'string' ? [credit] : sharedServices(sale, credit, context.options));
  const document = {
    id: note.id,
    livemode: invoice.livemode,
    currency: invoice.currency,
    total: -note.total,
    issuedOn: date,
    corrects: date,
  };
  const taxes = note.total_taxes ?? [];
  if (taxes.length > 0) {
    const amounts = taxes.map((tax) => ({
      tax: { ...tax, amount: -tax.amount },
      billed: billedAt(tax.tax_rate_details?.tax_rate),
      taxableAmount: -(tax.taxable_amount ?? 0),
      suppliedOn,
    }));
    const credit = saleOf(document, amounts, context);
    if (typeof credit === 'string' || typeof sale === 'string') return credit;
    const parts: VatSalePart[] = [];
    for (const [index, part] of credit.parts.entries()) {
      const services = placed(part, taxes[index]?.tax_rate_details?.tax_rate);
      if (typeof services === 'string') return services;
      parts.push(...services);
    }
    return { ...credit, parts };
  }
  // Without any VAT, a note is like its invoice, when that one has a single reason for it.
  const [first, ...others] = typeof sale === 'string' ? [] : sale.parts;
  const isAlike =
    first !== undefined &&
    first.treatment !== 'taxable' &&
    others.every(({ treatment }) => treatment === first.treatment);
  if (!isAlike) return 'VAT_NOT_EXPLAINED';
  const { id, livemode, issuedOn, corrects } = document;
  const parts = placed({ ...first, taxableAmount: -note.total, suppliedOn });
  if (typeof parts === 'string') return parts;
  return { id, livemode, currency: 'EUR', issuedOn, corrects, parts };
}

/** The same parts, for another total. */
function scale(parts: readonly VatSalePart[], amount: number): VatSalePart[] {
  const grossOf = (part: VatSalePart) => sumAmounts([part.taxableAmount, part.taxAmount]);
  const shares = allocateAmount(amount, parts.map(grossOf));
  return parts.map((part, index) => {
    const share = shares[index] ?? 0;
    const gross = grossOf(part);
    const taxAmount =
      gross === 0
        ? 0
        : Number(divideRoundHalfUp(BigInt(part.taxAmount) * BigInt(share), BigInt(gross)));
    return { ...part, taxAmount, taxableAmount: share - taxAmount };
  });
}

/** Whether an invoice was settled without a payment that says how. */
function unexplainedPayment(invoice: StripeInvoiceLike, money: readonly VatMoney[]): boolean {
  if (invoice.status !== 'paid' || invoice.total <= 0) return false;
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
 * What is never seen: disputes, and your purchases.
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
  if (start > end || !Number.isSafeInteger(lookbackDays) || lookbackDays < 0) {
    throw new BillingFRError('INVALID_ARGUMENT', 'The period or lookbackDays is not valid.', {
      remediation: 'Pass a start that is not after the end, and a whole number of days.',
    });
  }
  const isInPeriod = (date: CalendarDate | null) => date !== null && date >= start && date <= end;
  const records = await readRecords(stripe, { start, end }, lookbackDays, request);

  const entries: VatEntry[] = [];
  const dueEarlier: VatEntry[] = [];
  const issues: VatReturnIssue[] = records.withoutInvoice.map((documentId) => ({
    code: 'PAYMENT_WITHOUT_INVOICE',
    documentId,
  }));
  /** Adds what a document makes due. When it was voided later, takes it back on that day. */
  const add = (due: readonly VatEntry[], madeOn: CalendarDate, voidedOn: CalendarDate | null) => {
    for (const entry of due) {
      if (voidedOn === null || voidedOn > end) {
        if (isInPeriod(entry.date)) entries.push(entry);
        else if (entry.date < start && isInPeriod(madeOn)) dueEarlier.push(entry);
      } else if (voidedOn >= start && entry.date < start && entry.date <= voidedOn) {
        // Due in the period it was voided in, it was never declared. Made in that period, it may not
        // have been declared either: the seller has to look.
        if (isInPeriod(madeOn)) dueEarlier.push(entry);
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
  const dayOrNull = (seconds: number | null) =>
    seconds === null ? null : calendarDateFromUnixSeconds(seconds);

  for (const [id, invoice] of records.invoices) {
    const { finalized_at: finalizedAt, voided_at: voidedAt } = invoice.status_transitions;
    if (invoice.status === 'draft' || finalizedAt === null) continue;
    const context: PartContext = {
      rates: records.rates,
      address: invoice.customer_address,
      customerTaxExempt: invoice.customer_tax_exempt,
      options,
    };
    const issuedOn = issueDayOf(invoice);
    const madeOn = calendarDateFromUnixSeconds(finalizedAt);
    const voidedOn = dayOrNull(voidedAt);
    const amounts = matchTotals(amountsOf(records.lines.get(id) ?? []), invoice.total_taxes ?? []);
    const suppliedOn = amounts.map((item) => item.suppliedOn).reduce(laterOf, issuedOn);
    const { livemode, currency, total } = invoice;
    // A negative invoice credits the balance of the customer. It corrects itself, on its own date.
    const corrects = total < 0 ? { corrects: issuedOn } : {};
    const sale = saleOf({ id, livemode, currency, total, issuedOn, ...corrects }, amounts, context);
    const rules = new Set(
      typeof sale === 'string' ? [] : sale.parts.map((part) => dueOn(part, options)),
    );
    /** Whether money received does not have the same VAT, or the same rule, on every line. */
    const isMixed =
      typeof sale !== 'string' &&
      sale.parts.some((part, _, [first = part]) => {
        return !isSameVat(part, first) || dueOn(part, options) !== dueOn(first, options);
      });
    const notes = (records.notes.get(id) ?? []).map((note) => ({
      note,
      credit: creditOf(note, invoice, sale, records.lines.get(id) ?? [], context),
    }));
    // As it was at the end of the period, so that a later run gives the same totals.
    const isStanding = ({ voided_at: at }: StripeListedCreditNoteLike) =>
      at === null || calendarDateFromUnixSeconds(at) > end;
    const standing = notes.filter(({ note }) => isStanding(note));

    const received = records.payments.get(id) ?? [];
    const refunds = records.refunds.get(id) ?? [];
    const given = standing.flatMap(({ note, credit }): VatMoney[] =>
      note.out_of_band_amount
        ? [{ date: dayOfNote(note), amount: -note.out_of_band_amount, ...creditsOf(credit) }]
        : [],
    );
    for (const refund of refunds) {
      const issue = issueOfRefund(refund, { start, end });
      if (issue && rules.has('receipt')) issues.push({ code: issue, documentId: refund.id });
      if (!wasGiven(refund, end)) continue;
      let left = refund.amount;
      for (const { note, credit } of standing) {
        for (const link of note.refunds) {
          if (refundOf(link) !== refund.id) continue;
          left -= link.amount_refunded;
          given.push({ date: refund.date, amount: -link.amount_refunded, ...creditsOf(credit) });
        }
      }
      if (left <= 0) continue;
      given.push({ date: refund.date, amount: -left });
      if (isInPeriod(refund.date) && (rules.has('debit') || rules.has('supply'))) {
        issues.push({ code: 'REFUND_WITHOUT_CREDIT_NOTE', documentId: refund.id });
      }
    }

    const isConcerned = [
      issuedOn,
      madeOn,
      voidedOn,
      ...[...received, ...given].map(({ date }) => date),
      ...amounts.map((item) => item.suppliedOn),
    ].some(isInPeriod);
    let due: ReturnType<typeof entriesByPart> = [];
    if (typeof sale === 'string') {
      if (isConcerned) issues.push({ code: sale, documentId: id });
    } else if (
      (rules.has('receipt') || rules.has('supply')) &&
      unexplainedPayment(invoice, received)
    ) {
      if (isConcerned) issues.push({ code: 'PAYMENT_NOT_FOUND', documentId: id });
    } else {
      // What was credited before the payment was never paid.
      const unpaid = standing.flatMap(({ note, credit }) =>
        typeof credit === 'string' || note.pre_payment_amount === 0
          ? []
          : scale(credit.parts, -note.pre_payment_amount).filter(
              (part) => dueOn(part, options) === 'receipt',
            ),
      );
      const settledOn =
        invoice.status === 'paid' ? dayOrNull(invoice.status_transitions.paid_at) : null;
      due = entriesByPart(
        { ...sale, parts: [...sale.parts, ...unpaid], ...(settledOn && { settledOn }) },
        total < 0 ? [] : [...received, ...given],
        options,
      );
      add(
        due.flatMap((item) => item.entries),
        madeOn,
        voidedOn,
      );
    }

    const correctable = correctableEntries(due, options);
    const byDate = [...notes].sort((a, b) => a.note.created - b.note.created);
    for (const { note, credit } of byDate) {
      if (typeof credit === 'string') {
        // Where VAT is due on receipt, only the money given back counts.
        const matters = rules.size === 0 || rules.has('debit') || rules.has('supply');
        const isNew = [dayOfNote(note), dayOrNull(note.voided_at)].some(isInPeriod);
        const own = new Set(note.refunds.map(refundOf));
        // Later money is split over the whole invoice, also over what this note took off. So is the
        // refund it explains, which can come first.
        const isSplit =
          isMixed &&
          rules.has('receipt') &&
          isStanding(note) &&
          ([...received, ...given].some(
            ({ date }) => isInPeriod(date) && date >= dayOfNote(note),
          ) ||
            refunds.some((refund) => own.has(refund.id) && isInPeriod(refund.date)));
        if ((matters && isNew) || isSplit) issues.push({ code: credit, documentId: note.id });
        continue;
      }
      add(
        creditEntriesOf(
          credit,
          // A note that was voided leaves the invoice as it was.
          isStanding(note) ? correctable : correctable.map((item) => ({ ...item })),
          options.vatDueOn === 'debit' ? issuedOn : suppliedOn,
          options,
        ),
        calendarDateFromUnixSeconds(note.created),
        dayOrNull(note.voided_at),
      );
    }
  }
  return { ...totalVatReturn(entries, { start, end }), entries, issues, dueEarlier };
}

const creditsOf = (credit: VatSale | VatReturnIssueCode) =>
  typeof credit === 'string' ? {} : { credits: credit.parts };

/** Whether the money of a refund was given back at the end of a period, whatever happened later. */
function wasGiven({ status, failedOn }: InvoiceRefund, end: CalendarDate): boolean {
  return status === 'succeeded' || (failedOn !== null && failedOn > end);
}

function issueOfRefund(
  { status, date, failedOn }: InvoiceRefund,
  { start, end }: { readonly start: CalendarDate; readonly end: CalendarDate },
): VatReturnIssueCode | null {
  const isPending = status === 'pending' || status === 'requires_action';
  if (isPending && date >= start && date <= end) return 'REFUND_PENDING';
  const hasFailed = failedOn !== null && failedOn >= start && failedOn <= end;
  return hasFailed && date < start ? 'REFUND_FAILED' : null;
}
