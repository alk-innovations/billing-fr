/**
 * Tax rates, customers and subscriptions in Stripe.
 *
 * @module stripe
 */

export type { Issue } from '../core/issues.ts';
export {
  StripeAdapter,
  type StripeAdapterClient,
  type StripeAdapterOptions,
  type StripeCustomersClient,
} from './adapter.ts';
export { assertOneTaxSystem, type TaxManagement, taxManagementOf } from './configuration.ts';
export { type CustomerTaxFacts, toTaxCustomer } from './customer.ts';
export {
  DraftInvoiceTax,
  type DraftInvoiceTaxClient,
  type DraftInvoiceTaxIssueCode,
  type DraftInvoiceTaxOptions,
  type DraftInvoiceTaxPlan,
  type PlanDraftInvoiceTaxOptions,
  type StripeDraftInvoiceLike,
  type StripeDraftInvoiceLineLike,
} from './draft-invoice-tax.ts';
export {
  type PlanSubscriptionTaxOptions,
  SubscriptionTax,
  type SubscriptionTaxClient,
  type SubscriptionTaxIssueCode,
  type SubscriptionTaxOptions,
  type SubscriptionTaxPlan,
  type SubscriptionTaxUpdateParams,
} from './subscription-tax.ts';
export {
  isTaxRateFor,
  StripeTaxRates,
  type StripeTaxRatesClient,
  type StripeTaxRatesOptions,
  TAX_RATE_METADATA_KEY,
  TAX_TREATMENT_METADATA_KEY,
  type TaxBehavior,
  type TaxRateDescription,
  type TaxRateLookup,
  type TaxRateParams,
} from './tax-rates.ts';
export type {
  StripeAddressLike,
  StripeCustomerLike,
  StripeRequestOptionsLike,
  StripeSubscriptionItemLike,
  StripeSubscriptionLike,
  StripeTaxIdLike,
  StripeTaxRateLike,
} from './types.ts';
export type {
  StripeListedChargeLike,
  StripeListedCreditNoteLike,
  StripeListedCreditNoteLineLike,
  StripeListedInvoiceLike,
  StripeListedPaymentLike,
  StripeListedRefundLike,
  StripeVatReturnClient,
} from './vat-records.ts';
export {
  loadStripeVatReturn,
  type StripeVatReturn,
  type StripeVatReturnOptions,
  type VatReturnIssue,
  type VatReturnIssueCode,
} from './vat-return.ts';
