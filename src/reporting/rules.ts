import type { CalendarDate } from '../core/dates.ts';
import type { TerritoryGroup } from '../tax/rules/rules.ts';
import type { ReportingReferenceId } from './references.ts';

/** Version of the routing rules. It changes with any rule, date or reference. */
export const REPORTING_RULES_VERSION = '2026-12-29';

/**
 * Size of the seller, assessed per legal entity (art. 51 of law 2008-776).
 *
 * - `micro`: fewer than 10 people, and EUR 2M of turnover or balance sheet at most.
 * - `small`: fewer than 250 people, and EUR 50M of turnover or EUR 43M of balance sheet at most.
 * - `mid_size`: fewer than 5,000 people, and EUR 1.5B of turnover or EUR 2B of balance sheet at most.
 * - `large`: above.
 *
 * A member of a VAT group (assujetti unique) counts as `large`, whatever its size.
 */
export type CompanySize = 'micro' | 'small' | 'mid_size' | 'large';

/** First day each company must send electronic invoices and report the other sales. */
export const SENDING_MANDATORY_FROM: Readonly<Record<CompanySize, CalendarDate>> = {
  large: '2026-09-01',
  mid_size: '2026-09-01',
  small: '2027-09-01',
  micro: '2027-09-01',
};

/** Every company must be able to receive electronic invoices since that day. */
export const RECEIVING_MANDATORY_FROM: CalendarDate = '2026-09-01';

/**
 * Category of a sale reported by daily totals.
 *
 * - `TPS1`: services subject to French VAT.
 * - `TNT1`: sales not subject to VAT in France.
 */
export type TransactionCategory = 'TPS1' | 'TNT1';

/** What a rule says to do. */
export type ReportingOutcome =
  /** Send an electronic invoice. The platform informs the administration. */
  | { readonly channel: 'electronic_invoice' }
  /** Send the data of the invoice to the administration only (flow 10.1). */
  | { readonly channel: 'invoice_data' }
  /** Report the sale in daily totals, without any customer data (flow 10.3). */
  | { readonly channel: 'daily_totals'; readonly category: TransactionCategory }
  /** The texts do not settle the case. */
  | { readonly channel: 'manual_review'; readonly reasonCode: ReportingReviewCode };

/** Why a sale needs a human decision. */
export type ReportingReviewCode =
  'MONACO_BUSINESS' | 'EU_CONSUMER_TAXED_AT_DESTINATION' | 'PUBLIC_BODY' | 'TREATMENT_NOT_COVERED';

/** A routing rule. Rules are data: the engine only selects one. */
export interface ReportingRule {
  /** Stable identifier. Never reused. */
  readonly id: string;
  readonly when: {
    readonly territories: readonly TerritoryGroup[];
    readonly customer: 'taxable' | 'non_taxable';
    /** Whether the customer is listed in the French directory. Only asked where it matters. */
    readonly inDirectory?: boolean;
    /** Whether French VAT is charged. Only asked where it matters. */
    readonly frenchVat?: boolean;
  };
  readonly outcome: ReportingOutcome;
  /** `inferred` when no official text states the case, and the rule follows from others. */
  readonly basis: 'official' | 'inferred';
  readonly message: string;
  readonly legalReferences: readonly ReportingReferenceId[];
}

const WITH_FRENCH_VAT = ['metropolitan_france', 'overseas_with_vat'] as const;
const FRENCH_EXPORT = ['overseas_without_vat', 'overseas_autonomous'] as const;

/** Where each sale of services goes. */
export const REPORTING_RULES: readonly ReportingRule[] = [
  {
    id: 'fr-business',
    when: { territories: WITH_FRENCH_VAT, customer: 'taxable', inDirectory: true },
    outcome: { channel: 'electronic_invoice' },
    basis: 'official',
    message:
      'Sale between businesses established in France, Guadeloupe, Martinique and Réunion included. The size or the VAT exemption of the customer changes nothing.',
    legalReferences: ['cgi-289-bis', 'bofip-overseas'],
  },
  {
    id: 'fr-business-not-in-directory',
    when: { territories: WITH_FRENCH_VAT, customer: 'taxable', inDirectory: false },
    outcome: { channel: 'daily_totals', category: 'TPS1' },
    basis: 'official',
    message:
      'A business missing from the directory is reported as if it were not a taxable person.',
    legalReferences: ['bofip-not-in-directory', 'dgfip-specifications'],
  },
  {
    id: 'fr-non-taxable',
    when: { territories: WITH_FRENCH_VAT, customer: 'non_taxable' },
    outcome: { channel: 'daily_totals', category: 'TPS1' },
    basis: 'official',
    message: 'Sale to a consumer, or to an association that is not a taxable person.',
    legalReferences: ['cgi-290', 'bofip-daily-totals'],
  },
  {
    id: 'mc-business',
    when: { territories: ['monaco'], customer: 'taxable' },
    outcome: { channel: 'manual_review', reasonCode: 'MONACO_BUSINESS' },
    basis: 'official',
    message:
      'Sales to businesses in Monaco must be reported, but no text says how to identify the customer, nor what to do when it is in the French directory. Ask your platform.',
    legalReferences: ['cgi-290', 'bofip-monaco'],
  },
  {
    id: 'mc-non-taxable',
    when: { territories: ['monaco'], customer: 'non_taxable' },
    outcome: { channel: 'daily_totals', category: 'TPS1' },
    basis: 'official',
    message: 'Sale to a consumer of Monaco, with French VAT.',
    legalReferences: ['cgi-290', 'bofip-monaco'],
  },
  {
    id: 'overseas-export-business',
    when: { territories: FRENCH_EXPORT, customer: 'taxable' },
    outcome: { channel: 'invoice_data' },
    basis: 'inferred',
    message:
      'French Guiana, Mayotte and the overseas collectivities are export territory. The tax administration says so for sales in general, and the AFNOR use cases for services.',
    legalReferences: ['cgi-290', 'bofip-overseas'],
  },
  {
    id: 'overseas-export-non-taxable',
    when: { territories: FRENCH_EXPORT, customer: 'non_taxable' },
    outcome: { channel: 'daily_totals', category: 'TNT1' },
    basis: 'inferred',
    message: 'Sale to a consumer of a French territory where VAT does not apply.',
    legalReferences: ['cgi-290', 'bofip-overseas'],
  },
  {
    id: 'foreign-business',
    when: { territories: ['eu', 'outside_eu'], customer: 'taxable' },
    outcome: { channel: 'invoice_data' },
    basis: 'official',
    message: 'Service to a business established abroad, not located in France.',
    legalReferences: ['cgi-290', 'bofip-foreign-business'],
  },
  {
    id: 'eu-consumer-taxed-in-france',
    when: { territories: ['eu'], customer: 'non_taxable', frenchVat: true },
    outcome: { channel: 'daily_totals', category: 'TPS1' },
    basis: 'official',
    message: 'Sale to a consumer of another member state, taxed in France under the threshold.',
    legalReferences: ['cgi-290', 'bofip-eu-consumer'],
  },
  {
    id: 'eu-consumer-taxed-at-destination',
    when: { territories: ['eu'], customer: 'non_taxable', frenchVat: false },
    outcome: { channel: 'manual_review', reasonCode: 'EU_CONSUMER_TAXED_AT_DESTINATION' },
    basis: 'official',
    message:
      'Neither the law nor the tax administration says whether services taxed in another member state are reported. The cautious option is a TNT1 total without VAT. Ask your accountant.',
    legalReferences: ['cgi-290', 'bofip-daily-totals'],
  },
  {
    id: 'non-eu-consumer',
    when: { territories: ['outside_eu'], customer: 'non_taxable' },
    outcome: { channel: 'daily_totals', category: 'TNT1' },
    basis: 'official',
    message: 'Service to a consumer outside the European Union.',
    legalReferences: ['cgi-290', 'bofip-daily-totals'],
  },
];
