import type { CalendarDate, DateInput } from '../core/dates.ts';
import type {
  ClassificationBasis,
  CustomerType,
  CustomerVatStatus,
} from './classifications/customer.ts';
import type { LegalReference } from './rules/legal-references.ts';
import type { TaxAddress, Territory } from './territories/territories.ts';
import type {
  VatNumberUnavailableReason,
  VatNumberValidation,
} from './validation/vat-number-validator.ts';

/**
 * Nature of the service.
 *
 * - `saas`: an electronically supplied service, automated and with minimal human intervention:
 *   subscriptions, hosting, downloads.
 * - `professional_service`: work done by people, such as consulting, onboarding or development. Only
 *   covered when the customer is a taxable person, or is in European France or Monaco.
 *
 * Both are taxed at the standard rate. Goods, training events, e-books and other services with their
 * own place or rate are not covered.
 */
export type ServiceType = 'saas' | 'professional_service';

/** Where sales of electronic services to consumers of other member states are taxed. */
export type EuConsumerSales =
  /**
   * In France. Only for a seller established in France alone, whose sales to consumers of other
   * member states did not exceed EUR 10,000 this year or the year before, and who neither opted for
   * taxation at destination nor joined the One Stop Shop.
   */
  | { readonly taxedIn: 'france' }
  /** In the member state of the consumer. */
  | {
      readonly taxedIn: 'customer_country';
      /** How the VAT of the other member states is paid. */
      readonly collectedThrough: 'union_oss' | 'local_registration';
    };

/** What the decision needs to know about the seller. */
export interface SellerTaxProfile {
  /** Only sellers established in European France (the Hexagon and Corsica) are supported. */
  readonly country: 'FR';
  /** Only sellers that charge VAT are supported, not those under the small business exemption. */
  readonly vatStatus: 'taxable';
  /** Leave it out if you never sell to consumers of other member states. */
  readonly euConsumerSales?: EuConsumerSales;
  /**
   * What to do with a customer in another member state that says it is a business but has no valid
   * VAT number.
   *
   * - `ask` (default): the decision is `missing_information`.
   * - `charge_vat`: treat it as a consumer, which art. 18(2) of Regulation 282/2011 allows for
   *   electronic services.
   */
  readonly euBusinessWithoutVatNumber?: 'ask' | 'charge_vat';
  /**
   * What to do with a well-formed VAT number of another member state during an outage of the
   * validation service.
   *
   * - `ask` (default): the decision is `missing_information`.
   * - `reverse_charge`: accept the number as if it were confirmed. Art. 18(1) of Regulation
   *   282/2011 only protects a seller who obtained the confirmation: if the number turns out to be
   *   wrong, you may owe the VAT. The decision has the notice `VAT_NUMBER_NOT_CONFIRMED`: check the
   *   number again later.
   *
   * The reasons `not_checked`, `request_refused` and `unexpected_response` are not outages: they
   * can last until somebody acts, so the decision stays `missing_information`.
   */
  readonly euVatNumberCheckUnavailable?: 'ask' | 'reverse_charge';
  /**
   * Rate for consumers of Guadeloupe, Martinique and Réunion until 31 December 2026. The tax
   * administration accepts the local rate (8.5%) but states the rate of the seller (20%) as the
   * principle. Defaults to `local`. Ignored from 1 January 2027, when the law only gives the local
   * rate.
   */
  readonly overseasConsumerRate?: 'local' | 'european_france';
}

/** An element that shows where a consumer is. */
export interface LocationEvidence {
  readonly type:
    | 'billing_address'
    | 'ip_address'
    | 'bank_details'
    | 'sim_card'
    | 'fixed_line'
    | 'other';
  /**
   * ISO 3166-1 alpha-2 country or territory the element points to. Services that locate an IP
   * address return `RE` or `NC` for the overseas territories, so `FR` means European France
   * there. In bank details it says nothing: every French territory has IBANs that start with `FR`.
   */
  readonly country: string;
}

/** What the decision needs to know about the customer. */
export interface TaxCustomer {
  /**
   * For a business, the address of the establishment that uses the service. For a consumer, the
   * address of residence.
   */
  readonly address: TaxAddress;
  readonly type?: CustomerType | null | undefined;
  readonly vatStatus?: CustomerVatStatus | null | undefined;
  /** Only useful in other member states. */
  readonly vatNumber?: string | null | undefined;
  /**
   * Answer of a validation service about {@link TaxCustomer.vatNumber}. Ignored when it is about
   * another number, for example the one the customer had before.
   */
  readonly vatNumberValidation?: VatNumberValidation | undefined;
  /** Elements collected about the location of a consumer, besides the address. */
  readonly locationEvidence?: readonly LocationEvidence[] | undefined;
}

/** Input of `resolveVat`. */
export interface TaxInput {
  readonly seller: SellerTaxProfile;
  readonly customer: TaxCustomer;
  readonly serviceType: ServiceType;
  /** Date the VAT is due on. It selects the rules and the rates. */
  readonly transactionDate: DateInput;
}

/**
 * How a sale is taxed. The rules for French sellers only produce the first three; the other two
 * describe invoices taxed by someone else, such as Stripe Tax.
 */
export type TaxTreatment = 'taxable' | 'reverse_charge' | 'outside_scope' | 'exempt' | 'zero_rated';

/** A sentence for the invoice. */
export interface InvoiceMention {
  readonly text: string;
  /**
   * - `required`: prescribed by law or by the tax administration.
   * - `recommended`: published by the tax administration, without a text that requires it.
   * - `suggested`: a statement of the rule. No official wording was found.
   */
  readonly basis: 'required' | 'recommended' | 'suggested';
  readonly source: LegalReference;
}

/** Something to do or to know besides the rate. */
export interface TaxNotice {
  readonly code: TaxNoticeCode;
  readonly message: string;
}

/** Code of a {@link TaxNotice}. */
export type TaxNoticeCode =
  | 'BOTH_VAT_NUMBERS_ON_INVOICE'
  | 'EU_SERVICES_DECLARATION'
  | 'VAT_RETURN_THROUGH_OSS'
  | 'VAT_RETURN_IN_CUSTOMER_COUNTRY'
  | 'KEEP_LOCATION_EVIDENCE'
  | 'FOREIGN_TAX_MAY_APPLY'
  | 'RATE_CHOSEN_BY_SELLER'
  | 'CUSTOMER_STATUS_UNKNOWN'
  | 'BUSINESS_TREATED_AS_CONSUMER'
  | 'VAT_NUMBER_NOT_CONFIRMED';

/** A fact the decision rests on. It never holds a name or a full address. */
export type TaxEvidence =
  | { readonly type: 'customer_address'; readonly territory: string }
  | {
      readonly type: 'customer_status';
      readonly status: 'taxable' | 'non_taxable' | 'unknown';
      readonly basis: ClassificationBasis | null;
    }
  | {
      readonly type: 'vat_number_validation';
      readonly status: 'valid' | 'invalid';
      readonly source: string;
      /** `null` when the source does not say when it checked, as Stripe. */
      readonly checkedAt: string | null;
      readonly consultationNumber: string | null;
    }
  | {
      /** The number could not be checked. Only for a customer of another member state. */
      readonly type: 'vat_number_validation';
      readonly status: 'unavailable';
      readonly source: string;
      readonly checkedAt: string | null;
      readonly consultationNumber: null;
      readonly reason: VatNumberUnavailableReason;
    }
  | {
      readonly type: 'location_evidence';
      readonly evidence: LocationEvidence['type'];
      readonly country: string;
    };

interface DecisionBase {
  readonly transactionDate: CalendarDate;
  /** Version of the rule set that decided. */
  readonly rulesVersion: string;
  /** `null` when the address does not allow a conclusion. */
  readonly customerTerritory: Territory | null;
  /** Facts used, to be kept with the invoice. */
  readonly evidence: readonly TaxEvidence[];
}

/** The treatment is known. */
export interface DeterminedTaxDecision extends DecisionBase {
  readonly status: 'determined';
  readonly treatment: TaxTreatment;
  /**
   * Rate as a percentage, such as `8.5`. `null` when no VAT is charged: that is not a 0% rate, and
   * `treatment` says why.
   */
  readonly rate: number | null;
  /** Territory whose VAT is charged, or `null` when none is. */
  readonly jurisdiction: string | null;
  /** Who owes the VAT. `null` when no VAT is due under the rules of this library. */
  readonly liableParty: 'seller' | 'customer' | null;
  readonly customerTerritory: Territory;
  /** As given in the input. E-invoicing needs it: public bodies have rules of their own. */
  readonly customerType: CustomerType | null;
  /** `unknown` when the treatment is the same for a taxable and a non-taxable customer. */
  readonly customerStatus: 'taxable' | 'non_taxable' | 'unknown';
  readonly reasonCode: DeterminedReasonCode;
  /** Identifier of the rule. See `TAX_RULES`. */
  readonly ruleId: string;
  /** Period the rule applies to. */
  readonly effectiveFrom: CalendarDate;
  readonly effectiveTo: CalendarDate | null;
  readonly invoiceMentions: readonly InvoiceMention[];
  readonly notices: readonly TaxNotice[];
  readonly legalReferences: readonly LegalReference[];
}

/** Reason of a determined decision. */
export type DeterminedReasonCode =
  | 'DOMESTIC_SALE'
  | 'MONACO_TREATED_AS_FRANCE'
  | 'OVERSEAS_RATE'
  | 'VAT_NOT_APPLICABLE_IN_TERRITORY'
  | 'EU_REVERSE_CHARGE'
  | 'EU_CONSUMER_TAXED_IN_FRANCE'
  | 'EU_CONSUMER_TAXED_AT_DESTINATION'
  | 'OUTSIDE_EU';

/** Field of the input that would allow a decision. */
export type MissingField =
  | 'customer.address.country'
  | 'customer.address.postalCode'
  | 'customer.address'
  | 'customer.type'
  | 'customer.vatStatus'
  | 'customer.vatNumber'
  | 'customer.vatNumberValidation'
  | 'seller.euConsumerSales';

/** Reason of a decision that needs more information. */
export type MissingReasonCode =
  | 'ADDRESS_INCOMPLETE'
  | 'ADDRESS_INVALID'
  | 'ADDRESS_CONTRADICTORY'
  | 'CUSTOMER_STATUS_UNKNOWN'
  | 'CUSTOMER_STATUS_CONTRADICTORY'
  | 'VAT_NUMBER_REQUIRED'
  | 'VAT_NUMBER_INVALID'
  | 'VAT_NUMBER_NOT_VALIDATED'
  | 'VAT_NUMBER_VALIDATION_UNAVAILABLE'
  | 'EU_CONSUMER_SALES_NOT_CONFIGURED';

/** Correct or complete the input, then decide again. */
export interface MissingInformationDecision extends DecisionBase {
  readonly status: 'missing_information';
  readonly reasonCode: MissingReasonCode;
  readonly missing: readonly MissingField[];
  readonly message: string;
}

/** Reason of a decision left to a human. */
export type ManualReviewReasonCode =
  'VAT_NUMBER_FROM_ANOTHER_COUNTRY' | 'LOCATION_EVIDENCE_CONTRADICTORY' | 'REGIONAL_RATE_POSSIBLE';

/** The facts are complete, but someone has to decide. */
export interface ManualReviewDecision extends DecisionBase {
  readonly status: 'manual_review';
  readonly reasonCode: ManualReviewReasonCode;
  readonly message: string;
}

/** Reason of an unsupported case. */
export type UnsupportedReasonCode =
  | 'SELLER_NOT_SUPPORTED'
  | 'SERVICE_NOT_SUPPORTED'
  | 'SERVICE_NOT_SUPPORTED_FOR_CUSTOMER'
  | 'DATE_NOT_SUPPORTED';

/** The library has no rule for this case. */
export interface UnsupportedDecision extends DecisionBase {
  readonly status: 'unsupported';
  readonly reasonCode: UnsupportedReasonCode;
  readonly message: string;
}

/** Result of `resolveVat`. Only `determined` carries a rate. */
export type TaxDecision =
  DeterminedTaxDecision | MissingInformationDecision | ManualReviewDecision | UnsupportedDecision;
