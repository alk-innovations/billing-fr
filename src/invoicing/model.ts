import type { CalendarDate } from '../core/dates.ts';
import type { MinorUnits } from '../core/money.ts';

/** A postal address. */
export interface PostalAddress {
  readonly line1?: string | null;
  readonly line2?: string | null;
  readonly postalCode?: string | null;
  readonly city?: string | null;
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
}

/** An address on the e-invoicing network. */
export interface ElectronicAddress {
  /** Scheme of the identifier. `0225` is the French directory. */
  readonly scheme: string;
  /** For `0225`: the SIREN, possibly followed by `_` and a suffix or a SIRET. */
  readonly value: string;
}

/** The seller or the buyer. */
export interface InvoiceParty {
  readonly name: string;
  readonly address: PostalAddress;
  /** Nine digits. */
  readonly siren?: string | null;
  /** Fourteen digits. */
  readonly siret?: string | null;
  readonly vatNumber?: string | null;
  /**
   * Registration number in New Caledonia (RIDET, scheme `0228`) or in French Polynesia (TAHITI
   * number, scheme `0229`).
   */
  readonly localIdentifier?: { readonly scheme: '0228' | '0229'; readonly value: string } | null;
  readonly electronicAddress?: ElectronicAddress | null;
}

/**
 * VAT category (UNCL 5305), limited to the ones this library produces.
 *
 * - `S`: taxed at the rate of the line.
 * - `Z`: taxed at 0%.
 * - `E`: exempt.
 * - `AE`: reverse charge.
 * - `G`: sale outside the EU VAT territory. AFNOR recommends it for services too.
 * - `O`: outside the scope of VAT.
 */
export type VatCategory = 'S' | 'Z' | 'E' | 'AE' | 'G' | 'O';

/** VAT of a line. */
export interface LineVat {
  readonly category: VatCategory;
  /** Percentage in decimal notation, such as `8.5`. `0` when no VAT is charged. */
  readonly rate: string;
}

/** First and last day of a service, as shown on the Stripe invoice. */
export interface ServicePeriod {
  readonly start: CalendarDate;
  readonly end: CalendarDate;
}

/** A line. Amounts exclude VAT. */
export interface InvoiceLine {
  /** Position, starting at 1. */
  readonly id: string;
  readonly name: string;
  /** Decimal notation. Negative for a credited line, such as the unused time of a plan. */
  readonly quantity: string;
  /** Price before discount for {@link InvoiceLine.priceBaseQuantity} units. Never negative. */
  readonly price: string;
  /**
   * Number of units the price is for. `1`, unless the unit price has too many decimals: 100.00 for
   * 3 units is written that way, instead of 33.333333.
   */
  readonly priceBaseQuantity: string;
  /** Discount on the line. */
  readonly discount: MinorUnits;
  /** Amount after discount. */
  readonly netAmount: MinorUnits;
  readonly vat: LineVat;
  readonly period: ServicePeriod | null;
  /** Identifier of the Stripe line. */
  readonly sourceId: string;
}

/** Total of the lines that share a VAT category and a rate. */
export interface VatBreakdown extends LineVat {
  readonly taxableAmount: MinorUnits;
  readonly taxAmount: MinorUnits;
  /** VATEX code, when no VAT is charged. */
  readonly exemptionCode: string | null;
  /** Reason in words, when no VAT is charged. */
  readonly exemptionReason: string | null;
}

/** Totals of a document. */
export interface InvoiceTotals {
  readonly excludingVat: MinorUnits;
  readonly vat: MinorUnits;
  readonly includingVat: MinorUnits;
  readonly paid: MinorUnits;
  readonly due: MinorUnits;
}

/** Reference to another invoice. */
export interface InvoiceReference {
  readonly number: string;
  readonly issueDate: CalendarDate;
}

/**
 * How the document must be handled in the French reform.
 *
 * - `B2B`: e-invoicing between businesses established in France.
 * - `B2BINT`: business in another country or territory. Reported, not e-invoiced.
 * - `B2C`: customer that is not a taxable person. Reported as daily totals.
 * - `B2CINT`: same, outside French VAT.
 */
export type InvoiceScope = 'B2B' | 'B2BINT' | 'B2C' | 'B2CINT';

/** How a document is paid. */
export interface PaymentMeans {
  /** UNTDID 4461 code: `48` bank card, `59` SEPA direct debit, `58` SEPA credit transfer. */
  readonly code: string;
  readonly label?: string;
  /** Account to pay to. Required by `30` and `58`. */
  readonly iban?: string;
}

/**
 * An invoice or a credit note, independent of any platform or file format. It follows the semantic
 * model of EN 16931 and holds what French law requires for services.
 */
export interface ElectronicInvoice {
  /** Amounts of a credit note are positive. */
  readonly kind: 'invoice' | 'credit_note';
  readonly number: string;
  readonly issueDate: CalendarDate;
  readonly dueDate: CalendarDate | null;
  readonly paymentTerms: string | null;
  /** French billing framework: `S1` services to pay, `S2` services already paid. */
  readonly framework: 'S1' | 'S2';
  readonly scope: InvoiceScope;
  /** Only EUR is supported. */
  readonly currency: string;
  /** `debit` when the seller opted to pay VAT when it invoices. */
  readonly vatDueOn: 'receipt' | 'debit';
  readonly seller: InvoiceParty;
  readonly buyer: InvoiceParty;
  /** Invoices a credit note corrects. */
  readonly precedingInvoices: readonly InvoiceReference[];
  readonly period: ServicePeriod | null;
  readonly notes: readonly InvoiceNote[];
  readonly lines: readonly InvoiceLine[];
  readonly vatBreakdown: readonly VatBreakdown[];
  readonly totals: InvoiceTotals;
  readonly paymentMeans: PaymentMeans | null;
  readonly source: InvoiceSource;
}

/** A note, with its subject. */
export interface InvoiceNote {
  /**
   * UNTDID 4451 code. French law makes three of them mandatory between businesses: `PMT` flat
   * recovery fee, `PMD` late payment penalties, `AAB` early payment discount.
   */
  readonly code: 'PMT' | 'PMD' | 'AAB' | 'REG' | 'ABL' | 'AAI' | 'BAR';
  readonly text: string;
}

/** Where a document comes from. */
export interface InvoiceSource {
  /** `in_...` or `cn_...` */
  readonly stripeId: string;
  readonly livemode: boolean;
  /** Connected account, or `null` for your own account. */
  readonly stripeAccount: string | null;
  /**
   * Instant Stripe finalized the document, in ISO 8601. It cannot have been sent earlier. The issue
   * date does not tell, since you can choose it.
   */
  readonly finalizedAt: string;
}
