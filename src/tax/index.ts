/**
 * VAT decisions, VAT numbers and territories. Works alone, without Stripe.
 *
 * @module tax
 */

export type { CalendarDate, DateInput } from '../core/dates.ts';
export {
  type ClassificationBasis,
  type CustomerClassification,
  type CustomerFacts,
  type CustomerType,
  type CustomerVatStatus,
  classifyCustomer,
} from './classifications/customer.ts';
export type {
  DeterminedReasonCode,
  DeterminedTaxDecision,
  EuConsumerSales,
  InvoiceMention,
  LocationEvidence,
  ManualReviewDecision,
  ManualReviewReasonCode,
  MissingField,
  MissingInformationDecision,
  MissingReasonCode,
  SellerTaxProfile,
  ServiceType,
  TaxCustomer,
  TaxDecision,
  TaxEvidence,
  TaxInput,
  TaxNotice,
  TaxNoticeCode,
  TaxTreatment,
  UnsupportedDecision,
  UnsupportedReasonCode,
} from './decision.ts';
export { type PriceAmounts, priceAmounts, type TaxBehavior } from './price-amounts.ts';
export { resolveVat } from './resolve.ts';
export { TaxResolver, type TaxResolverInput, type TaxResolverOptions } from './resolver.ts';
export {
  LEGAL_REFERENCES,
  type LegalReference,
  type LegalReferenceId,
} from './rules/legal-references.ts';
export { EU_STANDARD_RATES, euStandardRate } from './rules/rates.ts';
export {
  type RuleMention,
  TAX_RULES,
  TAX_RULES_VERSION,
  type TaxRule,
  type TerritoryGroup,
  territoryGroup,
} from './rules/rules.ts';
export {
  EU_SPECIAL_TERRITORIES,
  type EuMemberStateCode,
  type EuSpecialTerritoryCode,
  FRENCH_TERRITORIES,
  type FrenchTerritoryCode,
  OTHER_EU_MEMBER_STATES,
  resolveTerritory,
  type TaxAddress,
  type Territory,
  type TerritoryResolution,
} from './territories/territories.ts';
export {
  EU_CONSUMER_THRESHOLD,
  type EuConsumerTurnover,
  exceedsEuConsumerThreshold,
} from './threshold.ts';
export {
  frenchVatNumberFromSiren,
  isValidSiren,
  isValidSiret,
  type ParsedVatNumber,
  parseVatNumber,
} from './validation/identifiers.ts';
export type {
  VatNumberUnavailableReason,
  VatNumberValidation,
  VatNumberValidator,
} from './validation/vat-number-validator.ts';
export { type ViesOptions, ViesVatNumberValidator } from './validation/vies.ts';
