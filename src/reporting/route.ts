import type { CalendarDate } from '../core/dates.ts';
import type { InvoiceScope } from '../invoicing/model.ts';
import type { DeterminedTaxDecision } from '../tax/decision.ts';
import type { LegalReference } from '../tax/rules/legal-references.ts';
import { territoryGroup } from '../tax/rules/rules.ts';
import { REPORTING_REFERENCES, type ReportingReferenceId } from './references.ts';
import {
  type CompanySize,
  REPORTING_RULES,
  REPORTING_RULES_VERSION,
  type ReportingOutcome,
  type ReportingReviewCode,
  SENDING_MANDATORY_FROM,
  type TransactionCategory,
} from './rules.ts';

/** Input of {@link routeSale}. */
export interface ReportingInput {
  /** Decision made when the sale was invoiced. It holds the territory, type and customer status. */
  readonly decision: DeterminedTaxDecision;
  readonly seller: {
    readonly companySize: CompanySize;
    /**
     * When the VAT on services is due: `receipt` by default in France, `debit` if you opted for it.
     */
    readonly vatDueOn: 'receipt' | 'debit';
  };
  /**
   * Answer of the French directory about the customer, from `lookupCompany`. Needed for businesses in
   * France, Guadeloupe, Martinique and Réunion.
   */
  readonly directory?: 'reachable' | 'no_platform' | 'absent' | null | undefined;
}

/**
 * How the payments of a sale are reported.
 *
 * - `invoice_status`: with the "payment received" status of the invoice.
 * - `daily_totals`: in daily totals, by VAT rate.
 * - `none`: they are not, because the VAT does not depend on them.
 */
export type PaymentReporting = 'invoice_status' | 'daily_totals' | 'none';

interface RouteBase {
  readonly rulesVersion: string;
  readonly message: string;
}

/** The texts say what to do. */
export interface DeterminedRoute extends RouteBase {
  readonly status: 'determined';
  readonly ruleId: string;
  /**
   * - `electronic_invoice`: send it to the customer through a platform.
   * - `invoice_data`: send the invoice to the platform, which informs the administration only. The
   *   customer gets its invoice as before.
   * - `daily_totals`: report amounts only.
   */
  readonly channel: 'electronic_invoice' | 'invoice_data' | 'daily_totals';
  /** What `mapStripeDocument` expects. */
  readonly scope: InvoiceScope;
  /** Only for `daily_totals`. */
  readonly category: TransactionCategory | null;
  readonly payments: PaymentReporting;
  /** Whether it was already mandatory for the seller on the date of the sale. */
  readonly mandatory: boolean;
  readonly mandatoryFrom: CalendarDate;
  readonly basis: 'official' | 'inferred';
  readonly legalReferences: readonly LegalReference[];
}

/** Result of {@link routeSale}. */
export type ReportingRoute =
  | DeterminedRoute
  | (RouteBase & {
      readonly status: 'missing_information';
      /** The type and the VAT status of the customer belong to the tax decision. */
      readonly missing: readonly ('customer.type' | 'customer.vatStatus' | 'directory')[];
    })
  | (RouteBase & {
      readonly status: 'manual_review';
      readonly reasonCode: ReportingReviewCode;
      readonly legalReferences: readonly LegalReference[];
    });

function scopeOf(outcome: Exclude<ReportingOutcome, { channel: 'manual_review' }>): InvoiceScope {
  if (outcome.channel === 'electronic_invoice') return 'B2B';
  if (outcome.channel === 'invoice_data') return 'B2BINT';
  return outcome.category === 'TNT1' ? 'B2CINT' : 'B2C';
}

const referencesOf = (ids: readonly ReportingReferenceId[]): LegalReference[] =>
  ids.map((id) => REPORTING_REFERENCES[id]);

/**
 * Says what the reform requires for a sale: an electronic invoice, a report to the administration,
 * and what to do with its payments. Pure and synchronous.
 *
 * It answers for sales only. Services you buy from suppliers established abroad must be reported
 * too, and are not covered.
 *
 * @example
 * ```ts
 * if (decision.status === 'determined') {
 *   const route = routeSale({
 *     decision,
 *     seller: { companySize: 'small', vatDueOn: 'receipt' },
 *     directory: 'reachable',
 *   });
 *   if (route.status === 'determined') console.log(route.channel, route.mandatoryFrom);
 * }
 * ```
 */
export function routeSale({ decision, seller, directory }: ReportingInput): ReportingRoute {
  const rulesVersion = REPORTING_RULES_VERSION;
  const review = (
    reasonCode: ReportingReviewCode,
    message: string,
    references: readonly ReportingReferenceId[],
  ): ReportingRoute => ({
    status: 'manual_review',
    rulesVersion,
    reasonCode,
    message,
    legalReferences: referencesOf(references),
  });

  if (decision.treatment === 'exempt' || decision.treatment === 'zero_rated') {
    return review(
      'TREATMENT_NOT_COVERED',
      'Some exempt sales are not reported at all. It depends on the article that exempts them.',
      ['cgi-290'],
    );
  }
  const territory = territoryGroup(decision.customerTerritory);
  const isDomestic = territory === 'metropolitan_france' || territory === 'overseas_with_vat';
  if (isDomestic && decision.customerType === 'public_body') {
    return review(
      'PUBLIC_BODY',
      'Invoices to public bodies go through Chorus Pro, with rules of their own that this library does not cover.',
      ['dgfip-specifications'],
    );
  }
  const status = decision.customerStatus;
  const isTypeMissing = isDomestic && !decision.customerType;
  if (isTypeMissing || status === 'unknown') {
    return {
      status: 'missing_information',
      rulesVersion,
      missing: [
        ...(isTypeMissing ? (['customer.type'] as const) : []),
        ...(status === 'unknown' ? (['customer.vatStatus'] as const) : []),
      ],
      message:
        'Ask the customer for its legal form, and whether it is a taxable person, then decide again. The VAT is the same, not the report.',
    };
  }
  if (isDomestic && status === 'taxable' && !directory) {
    return {
      status: 'missing_information',
      rulesVersion,
      missing: ['directory'],
      message: 'Look the customer up in the French directory, with lookupCompany.',
    };
  }

  const facts = {
    inDirectory: directory !== 'absent',
    frenchVat: decision.jurisdiction === 'FR',
  };
  const rule = REPORTING_RULES.find(
    ({ when }) =>
      when.territories.includes(territory) &&
      when.customer === status &&
      (when.inDirectory ?? facts.inDirectory) === facts.inDirectory &&
      (when.frenchVat ?? facts.frenchVat) === facts.frenchVat,
  );
  if (!rule) throw new TypeError(`No reporting rule for ${territory}.`);
  const { outcome } = rule;
  if (outcome.channel === 'manual_review') {
    return review(outcome.reasonCode, rule.message, rule.legalReferences);
  }

  // Payments only matter when French VAT is due on receipt, and by the seller (CGI, art. 290 A).
  const isDueOnReceipt = decision.treatment === 'taxable' && seller.vatDueOn === 'receipt';
  const mandatoryFrom = SENDING_MANDATORY_FROM[seller.companySize];
  return {
    status: 'determined',
    rulesVersion,
    ruleId: rule.id,
    channel: outcome.channel,
    scope: scopeOf(outcome),
    category: outcome.channel === 'daily_totals' ? outcome.category : null,
    payments: !isDueOnReceipt
      ? 'none'
      : outcome.channel === 'daily_totals'
        ? 'daily_totals'
        : 'invoice_status',
    mandatory: decision.transactionDate >= mandatoryFrom,
    mandatoryFrom,
    basis: rule.basis,
    message: rule.message,
    legalReferences: referencesOf([
      ...rule.legalReferences,
      'bofip-calendar',
      ...(isDueOnReceipt ? (['cgi-290-a', 'bofip-payments'] as const) : []),
    ]),
  };
}
