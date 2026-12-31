import { type CalendarDate, calendarDateFromUnixSeconds, toCalendarDate } from '../core/dates.ts';
import { formatDecimal, parseDecimal, pow10 } from '../core/decimal.ts';
import {
  type MinorUnits,
  sumAmounts,
  taxInInclusiveAmount,
  taxOnExclusiveAmount,
} from '../core/money.ts';
import { TAX_TREATMENT_METADATA_KEY } from '../stripe/tax-rates.ts';
import type { StripeTaxRateLike } from '../stripe/types.ts';
import type { DeterminedTaxDecision, TaxTreatment } from '../tax/decision.ts';
import { isValidSiren, parseVatNumber } from '../tax/validation/identifiers.ts';
import { hasErrors, type InvoiceIssue, invoiceIssue } from './issues.ts';
import type {
  ElectronicInvoice,
  InvoiceLine,
  InvoiceNote,
  InvoiceParty,
  InvoiceReference,
  InvoiceScope,
  LineVat,
  PaymentMeans,
  ServicePeriod,
  VatBreakdown,
  VatCategory,
} from './model.ts';
import {
  isProrationCredit,
  type StripeCreditNoteDocument,
  type StripeCreditNoteLineLike,
  type StripeInvoiceDocument,
  type StripeInvoiceLike,
  type StripeInvoiceLineLike,
  type StripeTaxAmountLike,
} from './stripe-documents.ts';
import { validateInvoice } from './validate.ts';

/** Your company, as it must appear on every invoice. */
export interface InvoiceSeller extends InvoiceParty {
  readonly siren: string;
  readonly vatNumber: string;
  /** `debit` if you opted to pay VAT when you invoice, `receipt` otherwise. */
  readonly vatDueOn: 'receipt' | 'debit';
  /** Sentences French law requires between businesses. Take them from your terms of sale. */
  readonly terms: {
    /** Late payment penalties: their rate, and when they start. */
    readonly latePayment: string;
    /** Discount for early payment, or the statement that there is none. */
    readonly earlyPayment: string;
    /** Flat fee for recovery costs. Defaults to the statutory EUR 40. */
    readonly recoveryFee?: string;
  };
  /** Legal form, share capital and trade register, such as `SAS au capital de 1 000 EUR`. */
  readonly legalInformation?: string;
}

/** What Stripe does not know about a document. */
export interface InvoiceMappingOptions {
  readonly seller: InvoiceSeller;
  /** How the French reform treats the document. */
  readonly scope: InvoiceScope;
  /**
   * Tax decision for this customer. It gives the reason when no VAT is charged, and the document is
   * refused if Stripe charged another rate. Without it, the reason is read from the tax rates made
   * by this library, or from Stripe Tax.
   */
  readonly taxDecision?: DeterminedTaxDecision;
  /** Completes or replaces what Stripe knows about the customer, such as its SIREN. */
  readonly buyer?: Partial<InvoiceParty>;
  readonly paymentMeans?: PaymentMeans;
  readonly paymentTerms?: string;
  /**
   * Invoices corrected by a negative Stripe invoice, which becomes a credit note. For a real credit
   * note, Stripe knows the invoice.
   */
  readonly precedingInvoices?: readonly InvoiceReference[];
}

/** Result of a mapping. */
export type InvoiceMappingResult =
  | {
      readonly status: 'valid';
      readonly invoice: ElectronicInvoice;
      /** Warnings only. */
      readonly issues: readonly InvoiceIssue[];
    }
  | {
      readonly status: 'invalid';
      /** What could be mapped, to show it or to correct it. `null` when too much is missing. */
      readonly invoice: ElectronicInvoice | null;
      readonly issues: readonly InvoiceIssue[];
    };

const RECOVERY_FEE =
  'Indemnité forfaitaire pour frais de recouvrement en cas de retard de paiement : 40 €.';

const NOT_TAXED: Readonly<
  Record<Exclude<TaxTreatment, 'taxable'>, { category: VatCategory; code: string | null }>
> = {
  reverse_charge: { category: 'AE', code: 'VATEX-EU-AE' },
  outside_scope: { category: 'G', code: 'VATEX-EU-G' },
  exempt: { category: 'E', code: null },
  zero_rated: { category: 'Z', code: null },
};

/** Reasons Stripe Tax gives that say why no VAT is due, and not only that none was collected. */
const TREATMENT_OF_REASON: Readonly<Record<string, TaxTreatment>> = {
  reverse_charge: 'reverse_charge',
  zero_rated: 'zero_rated',
};

interface TaxContext {
  readonly rates: ReadonlyMap<string, StripeTaxRateLike>;
  readonly decision: DeterminedTaxDecision | undefined;
  readonly customerTaxExempt: string | null | undefined;
  /** Taxes of the sale of today that Stripe did not apply, by {@link taxKey}. */
  readonly waived: ReadonlySet<string>;
}

const taxKey = (tax: StripeTaxAmountLike) =>
  `${tax.tax_rate_details?.tax_rate}:${tax.taxability_reason}`;

const percentageOf = (rate: StripeTaxRateLike) => rate.effective_percentage ?? rate.percentage;

/** Rate Stripe charged, or `null` when it charged no VAT. @internal */
export function chargedRate(
  tax: StripeTaxAmountLike | undefined,
  rate: StripeTaxRateLike | undefined,
): string | null {
  const percentage = rate ? percentageOf(rate) : 0;
  // Stripe can keep the rate on the line without applying it, for a customer it does not tax. A tax
  // of a fraction of a cent also gives zero, but is charged.
  const taxOn = tax?.tax_behavior === 'inclusive' ? taxInInclusiveAmount : taxOnExclusiveAmount;
  const isWaived =
    tax?.taxability_reason === 'reverse_charge' ||
    (tax?.amount === 0 && taxOn(tax.taxable_amount ?? 0, percentage) !== 0);
  return percentage > 0 && !isWaived ? formatDecimal(parseDecimal(percentage)) : null;
}

/** Why Stripe charged no VAT, or `undefined` when nothing says so. @internal */
export function treatmentWithoutVat(
  tax: StripeTaxAmountLike | undefined,
  rate: StripeTaxRateLike | undefined,
  customerTaxExempt: string | null | undefined,
): Exclude<TaxTreatment, 'taxable'> | undefined {
  const treatment =
    rate?.metadata?.[TAX_TREATMENT_METADATA_KEY] ??
    TREATMENT_OF_REASON[tax?.taxability_reason ?? ''] ??
    (customerTaxExempt === 'reverse' ? 'reverse_charge' : undefined);
  return treatment && Object.hasOwn(NOT_TAXED, treatment)
    ? (treatment as keyof typeof NOT_TAXED)
    : undefined;
}

/** VAT of a Stripe tax amount, or `undefined` when nothing says why no VAT is charged. */
function vatOf(tax: StripeTaxAmountLike | undefined, context: TaxContext): LineVat | undefined {
  const rate = context.rates.get(tax?.tax_rate_details?.tax_rate ?? '');
  // A line of a cent does not tell if its rate was applied. A larger one of the document does.
  const isWaived = tax?.amount === 0 && context.waived.has(taxKey(tax));
  const charged = isWaived ? null : chargedRate(tax, rate);
  if (charged !== null) return { category: 'S', rate: charged };
  const treatment =
    context.decision?.treatment ?? treatmentWithoutVat(tax, rate, context.customerTaxExempt);
  return treatment && treatment !== 'taxable'
    ? { category: NOT_TAXED[treatment].category, rate: '0' }
    : undefined;
}

const vatKey = (vat: LineVat) => `${vat.category}:${vat.rate}`;

/** A Stripe line in the terms of an invoice, before its price is written. */
interface DraftLine {
  readonly source: StripeInvoiceLineLike | StripeCreditNoteLineLike;
  readonly vat: LineVat | undefined;
  readonly discount: MinorUnits;
  netAmount: MinorUnits;
}

function draftLine(
  source: StripeInvoiceLineLike | StripeCreditNoteLineLike,
  sign: 1 | -1,
  context: TaxContext,
): DraftLine {
  const taxes = source.taxes ?? [];
  // The decision and the other lines are about the sale of today, not the one that is given back.
  const vat = vatOf(
    taxes[0],
    isProrationCredit(source) ? { ...context, decision: undefined, waived: new Set() } : context,
  );
  const discounts = sumAmounts((source.discount_amounts ?? []).map(({ amount }) => amount));
  const inclusiveTax = sumAmounts(
    taxes.filter((tax) => tax.tax_behavior === 'inclusive').map((tax) => tax.amount),
  );
  const net = sumAmounts([source.amount, -discounts, -inclusiveTax]);
  // Discounts on a price that contains the VAT contain it too.
  const discountVat =
    vat && taxes.some((tax) => tax.tax_behavior === 'inclusive')
      ? taxInInclusiveAmount(discounts, vat.rate)
      : 0;
  return {
    source,
    vat,
    discount: sumAmounts([discounts, -discountVat]) * sign,
    netAmount: net * sign,
  };
}

/** Writes an amount as a price and a quantity, without rounding anything. */
function priceOf(amount: MinorUnits, units: bigint, scale: number) {
  // amount / 100 / (units / 10^scale), with 6 decimals at most.
  const numerator = BigInt(amount) * pow10(scale + 4);
  if (numerator % units === 0n) {
    return { price: formatDecimal({ units: numerator / units, scale: 6 }, 2), base: '1' };
  }
  return {
    price: formatDecimal({ units: BigInt(amount), scale: 2 }, 2),
    base: formatDecimal({ units, scale }),
  };
}

function finishLine(draft: DraftLine, index: number, vat: LineVat): InvoiceLine {
  const { source, netAmount } = draft;
  // A discount only makes sense on a line that is charged. Elsewhere it is part of the price.
  const discount = netAmount >= 0 && draft.discount > 0 ? draft.discount : 0;
  const gross = netAmount + discount;
  const decimal = 'quantity_decimal' in source ? source.quantity_decimal : null;
  const quantity = parseDecimal(decimal ?? source.quantity ?? 1);
  const trimmed = parseDecimal(formatDecimal(quantity));
  // French platforms accept four decimals. A quantity they cannot hold, or of zero, becomes one.
  const usable = trimmed.units > 0n && trimmed.scale <= 4 ? trimmed : { units: 1n, scale: 0 };
  const { price, base } = priceOf(Math.abs(gross), usable.units, usable.scale);
  return {
    id: String(index + 1),
    name: source.description ?? '',
    quantity: formatDecimal(gross < 0 ? { ...usable, units: -usable.units } : usable),
    price,
    priceBaseQuantity: base,
    discount,
    netAmount,
    vat,
    period: 'period' in source ? periodOf(source.period) : null,
    sourceId: source.id,
  };
}

const periodOf = ({ start, end }: { start: number; end: number }): ServicePeriod => ({
  start: calendarDateFromUnixSeconds(start),
  end: calendarDateFromUnixSeconds(end),
});

function enclosingPeriod(lines: readonly InvoiceLine[]): ServicePeriod | null {
  const periods = lines.flatMap(({ period }) => period ?? []);
  const start = periods.map((period) => period.start).sort()[0];
  const end = periods
    .map((period) => period.end)
    .sort()
    .at(-1);
  return start && end ? { start, end } : null;
}

/** Issue dates are the ones Stripe prints, in French time. */
function issueDateOf(invoice: StripeInvoiceLike): CalendarDate | null {
  const seconds = invoice.effective_at ?? invoice.status_transitions.finalized_at;
  return seconds === null ? null : calendarDateFromUnixSeconds(seconds);
}

function buyerOf(invoice: StripeInvoiceLike, overrides: Partial<InvoiceParty> = {}): InvoiceParty {
  const address = invoice.customer_address;
  const taxId = (type: string) =>
    invoice.customer_tax_ids?.find((item) => item.type === type)?.value?.replace(/\s/g, '') || null;
  const rawVatNumber = taxId('eu_vat');
  const vatNumber = parseVatNumber(rawVatNumber ?? '');
  const siret = taxId('fr_siret');
  // A French VAT number ends with the SIREN, except for companies of Monaco, which have none.
  const fromVatNumber =
    vatNumber?.prefix === 'FR' &&
    isValidSiren(vatNumber.number.slice(2)) &&
    address?.country !== 'MC'
      ? vatNumber.number.slice(2)
      : null;
  return {
    name: invoice.customer_name ?? '',
    address: {
      line1: address?.line1 ?? null,
      line2: address?.line2 ?? null,
      postalCode: address?.postal_code ?? null,
      city: address?.city ?? null,
      country: address?.country ?? '',
    },
    siren: taxId('fr_siren') ?? siret?.slice(0, 9) ?? fromVatNumber,
    siret,
    // A malformed number is kept, so that the validation reports it.
    vatNumber: vatNumber?.normalized ?? rawVatNumber,
    electronicAddress: null,
    // `undefined` means that the caller knows nothing more. `null` clears a field.
    ...Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined)),
  };
}

function notesOf(seller: InvoiceSeller, scope: InvoiceScope): InvoiceNote[] {
  const { terms, legalInformation } = seller;
  return [
    ...(legalInformation ? [{ code: 'REG', text: legalInformation } as const] : []),
    // Only prescribed between businesses: art. L441-9 and D441-5 of the commercial code.
    ...(scope === 'B2B' || scope === 'B2BINT'
      ? ([
          { code: 'PMT', text: terms.recoveryFee ?? RECOVERY_FEE },
          { code: 'PMD', text: terms.latePayment },
          { code: 'AAB', text: terms.earlyPayment },
        ] as const)
      : []),
    { code: 'BAR', text: scope },
  ];
}

/** The fields an invoice and a credit note read differently. */
interface DocumentFacts {
  readonly kind: ElectronicInvoice['kind'];
  readonly sign: 1 | -1;
  readonly number: string;
  readonly issueDate: CalendarDate | null;
  readonly total: MinorUnits;
  readonly taxes: readonly StripeTaxAmountLike[];
  readonly precedingInvoices: readonly InvoiceReference[];
  readonly settlement: (total: MinorUnits, issueDate: CalendarDate) => Settlement;
  readonly stripeId: string;
  readonly finalizedAt: number;
  readonly livemode: boolean;
  readonly currency: string;
  readonly hasShipping: boolean;
}

interface Settlement {
  readonly paid: MinorUnits;
  readonly dueDate: CalendarDate;
}

function invoiceFacts(
  { invoice }: StripeInvoiceDocument,
  options: InvoiceMappingOptions,
  issues: InvoiceIssue[],
): DocumentFacts {
  if (invoice.status === 'void') issues.push(invoiceIssue('VOIDED', 'status'));
  // A draft can already have a number and a date, when you choose them yourself.
  else if (
    !invoice.id ||
    !invoice.number ||
    invoice.status === 'draft' ||
    invoice.status_transitions.finalized_at === null
  ) {
    issues.push(invoiceIssue('NOT_FINALIZED', 'status'));
  }
  const isCredit = invoice.total < 0;
  return {
    // A negative Stripe invoice, such as a downgrade in the middle of a period, credits the buyer.
    kind: isCredit ? 'credit_note' : 'invoice',
    sign: isCredit ? -1 : 1,
    number: invoice.number ?? '',
    issueDate: issueDateOf(invoice),
    total: Math.abs(invoice.total),
    taxes: invoice.total_taxes ?? [],
    precedingInvoices: isCredit ? (options.precedingInvoices ?? []) : [],
    settlement: (total, issueDate) => {
      if (isCredit) return { paid: 0, dueDate: issueDate };
      const paid = paidAmount(invoice);
      const { paid_at: paidAt } = invoice.status_transitions;
      return paid === total && paidAt !== null
        ? { paid, dueDate: calendarDateFromUnixSeconds(paidAt) }
        : {
            paid,
            // Without a due date, Stripe charges the customer as soon as the invoice is issued.
            dueDate:
              invoice.due_date === null ? issueDate : calendarDateFromUnixSeconds(invoice.due_date),
          };
    },
    stripeId: invoice.id ?? '',
    finalizedAt: invoice.status_transitions.finalized_at ?? 0,
    livemode: invoice.livemode,
    currency: invoice.currency,
    hasShipping: Boolean(invoice.shipping_cost?.amount_total),
  };
}

/** What is already settled, by a payment or by the credit balance of the customer. */
function paidAmount(invoice: StripeInvoiceLike): MinorUnits {
  // A debt carried over from or to another invoice is not a payment of this one.
  const carriedOver =
    Math.max(0, invoice.ending_balance ?? 0) - Math.max(0, invoice.starting_balance);
  const paid = sumAmounts([
    invoice.total,
    -invoice.amount_remaining,
    // Credit notes issued before the payment are documents of their own.
    -invoice.pre_payment_credit_notes_amount,
    -carriedOver,
  ]);
  return Math.min(Math.max(0, paid), invoice.total);
}

function creditNoteFacts(
  { creditNote, invoice }: StripeCreditNoteDocument,
  issues: InvoiceIssue[],
): DocumentFacts {
  if (creditNote.status === 'void') issues.push(invoiceIssue('VOIDED', 'status'));
  const invoiceDate = issueDateOf(invoice);
  return {
    kind: 'credit_note',
    sign: 1,
    number: creditNote.number,
    issueDate: calendarDateFromUnixSeconds(creditNote.effective_at ?? creditNote.created),
    total: creditNote.total,
    taxes: creditNote.total_taxes ?? [],
    precedingInvoices:
      invoice.number && invoiceDate ? [{ number: invoice.number, issueDate: invoiceDate }] : [],
    settlement: (_total, issueDate) => ({ paid: 0, dueDate: issueDate }),
    stripeId: creditNote.id,
    finalizedAt: creditNote.created,
    livemode: creditNote.livemode,
    currency: creditNote.currency,
    hasShipping: Boolean(creditNote.shipping_cost?.amount_total),
  };
}

/** Whether Stripe charged something else than what the decision says. */
function contradicts(vat: LineVat, decision: DeterminedTaxDecision): boolean {
  return decision.treatment === 'taxable'
    ? vat.category !== 'S' || Number(vat.rate) !== decision.rate
    : vat.category === 'S';
}

/**
 * Turns a Stripe invoice or credit note into an electronic invoice, and checks it. A pure function:
 * it reads nothing and sends nothing.
 *
 * Numbers, dates and amounts are the ones of Stripe. A line may be adjusted by one cent when Stripe
 * rounds VAT on the total rather than on each line: the totals never change, and a `ROUNDING_ADJUSTED`
 * warning tells which line.
 *
 * @example
 * ```ts
 * const document = await loadStripeInvoice(stripe, 'in_123');
 * const result = mapStripeDocument(document, { seller, scope: 'B2B', buyer: { electronicAddress } });
 * if (result.status === 'invalid') console.error(result.issues);
 * ```
 */
export function mapStripeDocument(
  document: StripeInvoiceDocument | StripeCreditNoteDocument,
  options: InvoiceMappingOptions,
): InvoiceMappingResult {
  const issues: InvoiceIssue[] = [];
  const facts =
    document.type === 'invoice'
      ? invoiceFacts(document, options, issues)
      : creditNoteFacts(document, issues);
  if (facts.currency.toUpperCase() !== 'EUR') {
    issues.push(invoiceIssue('CURRENCY_UNSUPPORTED', 'currency'));
  }
  if (facts.hasShipping) issues.push(invoiceIssue('SHIPPING_UNSUPPORTED', 'shipping'));

  const { taxDecision } = options;
  const rates = new Map(document.taxRates.map((rate) => [rate.id, rate]));
  const context: TaxContext = {
    rates,
    waived: waivedTaxes(document.lines, rates),
    decision: taxDecision,
    customerTaxExempt: document.invoice.customer_tax_exempt,
  };
  const drafts = document.lines.map((line) => draftLine(line, facts.sign, context));
  document.lines.forEach((line, index) => {
    if ((line.taxes?.length ?? 0) > 1) {
      issues.push(invoiceIssue('MULTIPLE_TAXES_ON_LINE', `lines[${index}].taxes`));
    }
    if (line.pretax_credit_amounts?.some(({ type }) => type === 'credit_balance_transaction')) {
      issues.push(invoiceIssue('BILLING_CREDITS_UNSUPPORTED', `lines[${index}]`));
    }
  });
  if (drafts.every((draft) => draft.netAmount === 0) && facts.total === 0) {
    issues.push(invoiceIssue('NOTHING_INVOICED', 'lines'));
  }

  // Stripe puts no tax on a free line. It takes the VAT of the largest one, which changes no total.
  const largest = drafts.reduce<DraftLine | undefined>(
    (best, draft) =>
      draft.vat && Math.abs(draft.netAmount) > Math.abs(best?.netAmount ?? 0) ? draft : best,
    undefined,
  );
  const vats = drafts.map((draft, index) => {
    const isFree = draft.netAmount === 0 && !draft.source.taxes?.length;
    const vat = isFree ? (largest?.vat ?? draft.vat) : draft.vat;
    const isDecided = taxDecision && !isFree && !isProrationCredit(draft.source);
    if (isDecided && (!vat || contradicts(vat, taxDecision))) {
      // Without a VAT here, the decision asks for one: any other decision says why there is none.
      issues.push(invoiceIssue('VAT_DIFFERS_FROM_DECISION', `lines[${index}].vat`));
    } else if (!vat) {
      issues.push(invoiceIssue('VAT_TREATMENT_UNKNOWN', `lines[${index}].vat`));
    }
    return vat;
  });
  const { issueDate } = facts;
  if (issueDate === null || hasErrors(issues)) return { status: 'invalid', invoice: null, issues };

  const groups = groupByVat(drafts, vats as LineVat[]);
  const taxByKey = taxTotals(facts, context, drafts);
  const vatBreakdown = [...groups.values()].map(({ vat, lines }): VatBreakdown => {
    const stripeTax = taxByKey.get(vatKey(vat));
    adjustRounding(lines, drafts, stripeTax?.taxableAmount ?? null, issues);
    const reason = vat.category === 'S' ? null : exemptionOf(vat.category, taxDecision);
    return {
      ...vat,
      taxableAmount: sumAmounts(lines.map((line) => line.netAmount)),
      taxAmount: stripeTax?.taxAmount ?? 0,
      exemptionCode: reason?.code ?? null,
      exemptionReason: reason?.text ?? null,
    };
  });
  const lines = drafts.map((draft, index) => finishLine(draft, index, vats[index] as LineVat));
  const excludingVat = sumAmounts(lines.map((line) => line.netAmount));
  const vat = sumAmounts(vatBreakdown.map((item) => item.taxAmount));
  const { paid, dueDate } = facts.settlement(facts.total, issueDate);
  if (excludingVat + vat !== facts.total) {
    issues.push(invoiceIssue('TOTAL_DIFFERS_FROM_STRIPE', 'totals.includingVat'));
  }

  const { vatDueOn, terms: _terms, legalInformation: _legal, ...seller } = options.seller;
  const invoice: ElectronicInvoice = {
    kind: facts.kind,
    number: facts.number,
    issueDate,
    dueDate,
    paymentTerms: options.paymentTerms ?? null,
    framework: paid === facts.total && facts.total > 0 ? 'S2' : 'S1',
    scope: options.scope,
    currency: 'EUR',
    vatDueOn,
    seller,
    buyer: buyerOf(document.invoice, options.buyer),
    precedingInvoices: facts.precedingInvoices.map((reference) => ({
      ...reference,
      issueDate: toCalendarDate(reference.issueDate),
    })),
    period: enclosingPeriod(lines),
    notes: notesOf(options.seller, options.scope),
    lines,
    vatBreakdown,
    totals: { excludingVat, vat, includingVat: facts.total, paid, due: facts.total - paid },
    paymentMeans: options.paymentMeans ?? null,
    source: {
      stripeId: facts.stripeId,
      livemode: facts.livemode,
      stripeAccount: document.stripeAccount,
      finalizedAt: new Date(facts.finalizedAt * 1000).toISOString(),
    },
  };
  const all = [...issues, ...validateInvoice(invoice)];
  return { status: hasErrors(all) ? 'invalid' : 'valid', invoice, issues: all };
}

interface VatGroup {
  readonly vat: LineVat;
  readonly lines: DraftLine[];
}

function groupByVat(drafts: readonly DraftLine[], vats: readonly LineVat[]): Map<string, VatGroup> {
  const groups = new Map<string, VatGroup>();
  drafts.forEach((draft, index) => {
    const vat = vats[index] as LineVat;
    const group = groups.get(vatKey(vat)) ?? { vat, lines: [] };
    group.lines.push(draft);
    groups.set(vatKey(vat), group);
  });
  return groups;
}

function waivedTaxes(
  lines: readonly (StripeInvoiceLineLike | StripeCreditNoteLineLike)[],
  rates: ReadonlyMap<string, StripeTaxRateLike>,
): Set<string> {
  return new Set(
    lines
      .filter((line) => !isProrationCredit(line))
      .flatMap((line) => line.taxes ?? [])
      .filter((tax) => {
        const rate = rates.get(tax.tax_rate_details?.tax_rate ?? '');
        return tax.amount === 0 && chargedRate(tax, rate) === null;
      })
      .map(taxKey),
  );
}

/** Tax amounts of the document by VAT rate. Several Stripe rates may have the same percentage. */
function taxTotals(facts: DocumentFacts, context: TaxContext, drafts: readonly DraftLine[]) {
  const charged = new Map<string, LineVat>();
  for (const { source, vat } of drafts) {
    const tax = source.taxes?.[0];
    if (tax && vat?.category === 'S') charged.set(taxKey(tax), vat);
  }
  const totals = new Map<string, { taxAmount: MinorUnits; taxableAmount: MinorUnits | null }>();
  for (const tax of facts.taxes) {
    // The VAT of small lines can round to nothing on each one, and so on their sum. The lines then
    // say if the rate was applied.
    const vat = (tax.amount === 0 && charged.get(taxKey(tax))) || vatOf(tax, context);
    if (!vat) continue;
    const before = totals.get(vatKey(vat)) ?? { taxAmount: 0, taxableAmount: 0 };
    totals.set(vatKey(vat), {
      taxAmount: before.taxAmount + tax.amount * facts.sign,
      taxableAmount:
        before.taxableAmount === null || tax.taxable_amount === null
          ? null
          : before.taxableAmount + tax.taxable_amount * facts.sign,
    });
  }
  return totals;
}

/** Puts a rounding difference of a few cents on the largest line, so that lines and totals agree. */
function adjustRounding(
  lines: readonly DraftLine[],
  all: readonly DraftLine[],
  expected: MinorUnits | null,
  issues: InvoiceIssue[],
): void {
  if (expected === null) return;
  const difference = expected - sumAmounts(lines.map((line) => line.netAmount));
  // A larger difference is not a matter of rounding. The check of the totals reports it.
  if (difference === 0 || Math.abs(difference) > lines.length) return;
  const largest = lines.reduce((a, b) => (Math.abs(b.netAmount) > Math.abs(a.netAmount) ? b : a));
  largest.netAmount += difference;
  issues.push(invoiceIssue('ROUNDING_ADJUSTED', `lines[${all.indexOf(largest)}].netAmount`));
}

function exemptionOf(category: VatCategory, decision: DeterminedTaxDecision | undefined) {
  const entry = Object.entries(NOT_TAXED).find(([, item]) => item.category === category);
  const isAbout = decision && decision.treatment === entry?.[0];
  const mention = isAbout && decision.invoiceMentions.find(({ text }) => text !== '')?.text;
  return {
    code: entry?.[1].code ?? null,
    text: mention || (category === 'AE' ? 'Autoliquidation' : null),
  };
}
